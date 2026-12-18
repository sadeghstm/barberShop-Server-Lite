'use strict';

const Appointment = require('../models/Appointment');
const { config } = require('../config');
const {
  APPOINTMENT_STATUS,
  PAYMENT_STATUS,
  APPOINTMENT_SOURCE,
  CANCEL_REQUEST_STATUS,
  CANCELLATION_BY,
  REFUND_DESTINATION,
  WALLET_TX_TYPE,
  NOTIFICATION_TYPE,
} = require('../constants/enums');
const { ROLES } = require('../constants/roles');
const { isPlatformStaff } = require('../helpers/roles');
const { dayKeyOfTehran } = require('../helpers/dayRange');
const { AppError } = require('../helpers/AppError');
const { logger } = require('../helpers/logger');
const v = require('../helpers/validate');
const lockService = require('./lock');
const visitService = require('./visit');
const walletService = require('./wallet');
const notificationService = require('./notification');

const CUSTOMER_CANCELLABLE_STATUSES = new Set([
  APPOINTMENT_STATUS.HELD,
  APPOINTMENT_STATUS.PENDING_PAYMENT,
  APPOINTMENT_STATUS.CONFIRMED,
  APPOINTMENT_STATUS.BOOKED,
  APPOINTMENT_STATUS.ARRIVED,
]);

const SHOP_REQUEST_CANCELLABLE_STATUSES = new Set([
  APPOINTMENT_STATUS.CONFIRMED,
  APPOINTMENT_STATUS.BOOKED,
  APPOINTMENT_STATUS.ARRIVED,
]);

const EMERGENCY_CANCELLABLE_STATUSES = new Set([
  APPOINTMENT_STATUS.HELD,
  APPOINTMENT_STATUS.PENDING_PAYMENT,
  APPOINTMENT_STATUS.CONFIRMED,
  APPOINTMENT_STATUS.BOOKED,
  APPOINTMENT_STATUS.ARRIVED,
  APPOINTMENT_STATUS.IN_PROGRESS,
]);

const idOf = (ref) => ref?._id ?? ref ?? null;

function isAdminActor(actorRole) {
  if (Array.isArray(actorRole)) return isPlatformStaff(actorRole);
  return actorRole === ROLES.ADMIN || actorRole === ROLES.SUPER_ADMIN;
}

function evaluateCustomerCancel(appointment, now = new Date()) {
  const nowMs = new Date(now).getTime();
  const startMs = new Date(appointment.start).getTime();
  const msUntilStart = startMs - nowMs;
  const freeCancelHours = config.customerFreeCancelHours;

  const statusAllowed = CUSTOMER_CANCELLABLE_STATUSES.has(appointment.status);
  const allowed = statusAllowed && msUntilStart > 0;

  const isFreeWindow = msUntilStart > freeCancelHours * 3600 * 1000;
  const depositAmount = appointment.depositAmount || 0;
  const hasPaidDeposit = appointment.paymentStatus === PAYMENT_STATUS.PAID && depositAmount > 0;
  const willRefundDeposit = hasPaidDeposit && isFreeWindow;
  const refundAmount = willRefundDeposit ? depositAmount : 0;

  return {
    allowed,
    isFreeWindow,
    freeCancelHours,
    hasPaidDeposit,
    willRefundDeposit,
    refundAmount,
  };
}

async function withBarberDayLockAndRecalc(appointment, fn, { now = new Date() } = {}) {
  const barberId = idOf(appointment.barberId);
  const shopId = idOf(appointment.shopId);
  const dayKey = dayKeyOfTehran(new Date(appointment.start));
  const lockKey = `lock:barber:${barberId}:${dayKey}`;

  return lockService.withLock(lockKey, async () => {
    const result = await fn();
    if (barberId && appointment.start) {
      await visitService.recalculateBarberDay(barberId, dayKey, { now, shopId });
    }
    return result;
  });
}

async function persistAppointment(appointment, fields) {
  if (typeof appointment.save === 'function') {
    await appointment.save();
    return appointment;
  }
  if (typeof Appointment.updateOne === 'function') {
    await Appointment.updateOne({ _id: appointment._id }, { $set: fields });
  }
  return appointment;
}

async function issueDepositRefund(appointment, { refundAmount, refundTo = REFUND_DESTINATION.WALLET, reason = '' }) {
  if (!refundAmount || refundAmount <= 0) return REFUND_DESTINATION.NONE;
  const customerId = idOf(appointment.customerId);
  if (refundTo === REFUND_DESTINATION.WALLET && customerId && walletService.isWalletStoreReady()) {
    await walletService.credit(customerId, {
      amount: refundAmount,
      type: WALLET_TX_TYPE.DEPOSIT_REFUND,
      appointmentId: appointment._id,
      description: reason ? `بازگشت بیعانه: ${reason}` : 'بازگشت بیعانه نوبت لغوشده',
    });
    return REFUND_DESTINATION.WALLET;
  }
  return REFUND_DESTINATION.GATEWAY;
}

async function cancelByCustomer(appointment, { reason = '', refundTo = REFUND_DESTINATION.WALLET, now = new Date() } = {}) {
  const cleanReason =
    reason !== undefined && reason !== null && String(reason).trim() !== ''
      ? v.string(reason, 'reason', { min: 0, max: 300 })
      : '';

  const evaluation = evaluateCustomerCancel(appointment, now);
  if (!evaluation.allowed) {
    if ([APPOINTMENT_STATUS.CANCELLED, APPOINTMENT_STATUS.EXPIRED].includes(appointment.status)) {
      throw AppError.conflict('این نوبت قبلاً لغو یا منقضی شده است', undefined, 'APPOINTMENT_ALREADY_CLOSED');
    }
    if ([APPOINTMENT_STATUS.IN_PROGRESS, APPOINTMENT_STATUS.COMPLETED].includes(appointment.status)) {
      throw AppError.conflict('پس از شروع سرویس، لغو نوبت توسط مشتری امکان‌پذیر نیست', undefined, 'CANNOT_CANCEL_STARTED');
    }
    if (appointment.status === APPOINTMENT_STATUS.NO_SHOW) {
      throw AppError.conflict('این نوبت به‌عنوان عدم حضور ثبت شده و قابل لغو نیست', undefined, 'APPOINTMENT_NO_SHOW');
    }
    throw AppError.conflict('پس از زمان شروع نوبت، لغو توسط مشتری ممکن نیست', undefined, 'CANNOT_CANCEL_PAST');
  }

  return withBarberDayLockAndRecalc(
    appointment,
    async () => {
      const at = new Date(now);
      appointment.status = APPOINTMENT_STATUS.CANCELLED;
      appointment.noShowHold = false;
      appointment.heldUntil = null;

      let refundDestination = REFUND_DESTINATION.NONE;
      if (evaluation.willRefundDeposit) {
        appointment.paymentStatus = PAYMENT_STATUS.REFUNDED;
        refundDestination = await issueDepositRefund(appointment, {
          refundAmount: evaluation.refundAmount,
          refundTo,
          reason: cleanReason,
        });
      }

      appointment.cancellation = {
        by: CANCELLATION_BY.CUSTOMER,
        reason: cleanReason,
        at,
        depositRefunded: evaluation.willRefundDeposit,
        refundAmount: evaluation.refundAmount,
        refundDestination,
      };

      if (appointment.cancelRequest?.status === CANCEL_REQUEST_STATUS.PENDING) {
        appointment.cancelRequest.status = CANCEL_REQUEST_STATUS.ACCEPTED;
        appointment.cancelRequest.respondedBy = idOf(appointment.customerId);
        appointment.cancelRequest.respondedAt = at;
      }

      await persistAppointment(appointment, {
        status: appointment.status,
        noShowHold: appointment.noShowHold,
        heldUntil: appointment.heldUntil,
        paymentStatus: appointment.paymentStatus,
        cancellation: appointment.cancellation,
        cancelRequest: appointment.cancelRequest,
      });

      return {
        appointment,
        depositRefunded: evaluation.willRefundDeposit,
        refundAmount: evaluation.refundAmount,
        refundDestination,
      };
    },
    { now },
  );
}

async function requestCancelByShop(appointment, { actorUserId, reason, now = new Date() } = {}) {
  if (!SHOP_REQUEST_CANCELLABLE_STATUSES.has(appointment.status)) {
    throw AppError.conflict(
      'ثبت درخواست لغو فقط برای نوبت‌های تاییدشده یا در انتظار امکان‌پذیر است',
      { status: appointment.status },
      'INVALID_STATUS_TRANSITION',
    );
  }

  const cleanReason = v.string(reason, 'reason', { min: 3, max: 300 });
  const at = new Date(now);

  // Walk-ins without a linked customer account cannot respond to a cancel request
  if (appointment.source === APPOINTMENT_SOURCE.WALK_IN || !appointment.customerId) {
    return withBarberDayLockAndRecalc(
      appointment,
      async () => {
        appointment.status = APPOINTMENT_STATUS.CANCELLED;
        appointment.noShowHold = false;
        appointment.heldUntil = null;
        appointment.cancellation = {
          by: CANCELLATION_BY.SHOP_EMERGENCY,
          reason: cleanReason,
          at,
          depositRefunded: false,
          refundAmount: 0,
        };
        await persistAppointment(appointment, {
          status: appointment.status,
          noShowHold: appointment.noShowHold,
          heldUntil: appointment.heldUntil,
          cancellation: appointment.cancellation,
        });
        return { appointment, immediate: true };
      },
      { now },
    );
  }

  if (appointment.cancelRequest?.status === CANCEL_REQUEST_STATUS.PENDING) {
    throw AppError.conflict(
      'برای این نوبت قبلاً درخواست لغو ثبت شده و در انتظار تایید مشتری است',
      undefined,
      'CANCEL_REQUEST_PENDING',
    );
  }

  appointment.cancelRequest = {
    status: CANCEL_REQUEST_STATUS.PENDING,
    reason: cleanReason,
    requestedBy: actorUserId ?? null,
    requestedAt: at,
    respondedBy: null,
    respondedAt: null,
  };

  await persistAppointment(appointment, { cancelRequest: appointment.cancelRequest });

  const customerId = idOf(appointment.customerId);
  logger.info(
    {
      appointmentId: appointment._id,
      customerId,
      reason: cleanReason,
    },
    'cancel request notification queued',
  );
  await notificationService.notifySafe(customerId, {
    type: NOTIFICATION_TYPE.CANCEL_REQUEST_RECEIVED,
    title: 'درخواست لغو از سوی آرایشگاه',
    message: `آرایشگاه درخواست لغو نوبت شما را ثبت کرده است (علت: ${cleanReason}). در صورت تایید، بیعانه شما بازگردانده می‌شود.`,
    appointmentId: appointment._id,
    shopId: idOf(appointment.shopId),
    meta: { reason: cleanReason },
    sendSms: true,
  });

  return { appointment, immediate: false };
}

async function withdrawCancelRequest(appointment, { now = new Date() } = {}) {
  if (appointment.cancelRequest?.status !== CANCEL_REQUEST_STATUS.PENDING) {
    throw AppError.conflict(
      'درخواست لغو فعالی برای پس گرفتن وجود ندارد',
      undefined,
      'NO_PENDING_CANCEL_REQUEST',
    );
  }

  appointment.cancelRequest.status = CANCEL_REQUEST_STATUS.WITHDRAWN;
  appointment.cancelRequest.respondedAt = new Date(now);

  await persistAppointment(appointment, { cancelRequest: appointment.cancelRequest });
  return appointment;
}

async function respondCancelRequest(appointment, { actorUserId, decision, refundTo = REFUND_DESTINATION.WALLET, now = new Date() } = {}) {
  const validDecision = v.oneOf(decision, 'decision', ['accept', 'reject']);

  if (appointment.cancelRequest?.status !== CANCEL_REQUEST_STATUS.PENDING) {
    throw AppError.conflict(
      'درخواست لغو در انتظار تایید برای این نوبت وجود ندارد',
      undefined,
      'NO_PENDING_CANCEL_REQUEST',
    );
  }

  if (!SHOP_REQUEST_CANCELLABLE_STATUSES.has(appointment.status)) {
    throw AppError.conflict(
      'وضعیت فعلی نوبت اجازه پاسخ به درخواست لغو را نمی‌دهد',
      { status: appointment.status },
      'INVALID_STATUS_TRANSITION',
    );
  }

  const at = new Date(now);

  if (validDecision === 'reject') {
    appointment.cancelRequest.status = CANCEL_REQUEST_STATUS.REJECTED;
    appointment.cancelRequest.respondedBy = actorUserId ?? null;
    appointment.cancelRequest.respondedAt = at;
    await persistAppointment(appointment, { cancelRequest: appointment.cancelRequest });

    const reqTargetUserId = idOf(appointment.cancelRequest.requestedBy);
    if (reqTargetUserId) {
      await notificationService.notifySafe(reqTargetUserId, {
        type: NOTIFICATION_TYPE.CANCEL_REQUEST_RESPONDED,
        title: 'پاسخ مشتری به درخواست لغو',
        message: 'مشتری درخواست لغو نوبت را رد کرد و نوبت همچنان فعال است.',
        appointmentId: appointment._id,
        shopId: idOf(appointment.shopId),
        meta: { decision: 'reject' },
      });
    }

    return { appointment, cancelled: false };
  }

  return withBarberDayLockAndRecalc(
    appointment,
    async () => {
      appointment.cancelRequest.status = CANCEL_REQUEST_STATUS.ACCEPTED;
      appointment.cancelRequest.respondedBy = actorUserId ?? null;
      appointment.cancelRequest.respondedAt = at;

      const depositAmount = appointment.depositAmount || 0;
      const depositRefunded = appointment.paymentStatus === PAYMENT_STATUS.PAID && depositAmount > 0;
      const refundAmount = depositRefunded ? depositAmount : 0;

      let refundDestination = REFUND_DESTINATION.NONE;
      if (depositRefunded) {
        appointment.paymentStatus = PAYMENT_STATUS.REFUNDED;
        refundDestination = await issueDepositRefund(appointment, {
          refundAmount,
          refundTo,
          reason: appointment.cancelRequest.reason || '',
        });
      }

      appointment.status = APPOINTMENT_STATUS.CANCELLED;
      appointment.noShowHold = false;
      appointment.heldUntil = null;
      appointment.cancellation = {
        by: CANCELLATION_BY.SHOP_REQUEST,
        reason: appointment.cancelRequest.reason || '',
        at,
        depositRefunded,
        refundAmount,
        refundDestination,
      };

      await persistAppointment(appointment, {
        status: appointment.status,
        noShowHold: appointment.noShowHold,
        heldUntil: appointment.heldUntil,
        paymentStatus: appointment.paymentStatus,
        cancelRequest: appointment.cancelRequest,
        cancellation: appointment.cancellation,
      });

      const reqTargetUserId = idOf(appointment.cancelRequest.requestedBy);
      if (reqTargetUserId) {
        await notificationService.notifySafe(reqTargetUserId, {
          type: NOTIFICATION_TYPE.CANCEL_REQUEST_RESPONDED,
          title: 'تایید درخواست لغو توسط مشتری',
          message: 'مشتری درخواست لغو نوبت را پذیرفت و نوبت لغو شد.',
          appointmentId: appointment._id,
          shopId: idOf(appointment.shopId),
          meta: { decision: 'accept' },
        });
      }

      return { appointment, cancelled: true, depositRefunded, refundAmount, refundDestination };
    },
    { now },
  );
}

async function emergencyCancel(appointment, { actorRole, reason, refundTo = REFUND_DESTINATION.WALLET, now = new Date() } = {}) {
  if (!EMERGENCY_CANCELLABLE_STATUSES.has(appointment.status)) {
    throw AppError.conflict(
      'این نوبت قابل لغو اضطراری نیست',
      { status: appointment.status },
      'INVALID_STATUS_TRANSITION',
    );
  }

  const cleanReason = v.string(reason, 'reason', { min: 5, max: 300 });
  const by = isAdminActor(actorRole) ? CANCELLATION_BY.ADMIN : CANCELLATION_BY.SHOP_EMERGENCY;

  return withBarberDayLockAndRecalc(
    appointment,
    async () => {
      const at = new Date(now);
      const depositAmount = appointment.depositAmount || 0;
      const depositRefunded = appointment.paymentStatus === PAYMENT_STATUS.PAID && depositAmount > 0;
      const refundAmount = depositRefunded ? depositAmount : 0;

      let refundDestination = REFUND_DESTINATION.NONE;
      if (depositRefunded) {
        appointment.paymentStatus = PAYMENT_STATUS.REFUNDED;
        refundDestination = await issueDepositRefund(appointment, {
          refundAmount,
          refundTo,
          reason: cleanReason,
        });
      }

      appointment.status = APPOINTMENT_STATUS.CANCELLED;
      appointment.noShowHold = false;
      appointment.heldUntil = null;
      appointment.cancellation = {
        by,
        reason: cleanReason,
        at,
        depositRefunded,
        refundAmount,
        refundDestination,
      };

      if (appointment.cancelRequest?.status === CANCEL_REQUEST_STATUS.PENDING) {
        appointment.cancelRequest.status = CANCEL_REQUEST_STATUS.ACCEPTED;
        appointment.cancelRequest.respondedAt = at;
      }

      await persistAppointment(appointment, {
        status: appointment.status,
        noShowHold: appointment.noShowHold,
        heldUntil: appointment.heldUntil,
        paymentStatus: appointment.paymentStatus,
        cancelRequest: appointment.cancelRequest,
        cancellation: appointment.cancellation,
      });

      const customerId = idOf(appointment.customerId);
      logger.warn(
        {
          appointmentId: appointment._id,
          customerId,
          reason: cleanReason,
        },
        'emergency cancellation notification queued',
      );
      await notificationService.notifySafe(customerId, {
        type: NOTIFICATION_TYPE.APPOINTMENT_EMERGENCY_CANCELLED,
        title: 'لغو اضطراری نوبت',
        message: depositRefunded
          ? `نوبت شما به علت اضطراری لغو شد (${cleanReason}) و مبلغ ${refundAmount} تومان به کیف پول شما بازگشت داده شد.`
          : `نوبت شما به علت اضطراری لغو شد (${cleanReason}).`,
        appointmentId: appointment._id,
        shopId: idOf(appointment.shopId),
        meta: { reason: cleanReason, depositRefunded, refundAmount, refundDestination },
        sendSms: true,
      });

      return { appointment, depositRefunded, refundAmount, refundDestination };
    },
    { now },
  );
}

async function bulkEmergencyCancel(appointments, { actorRole, reason, refundTo = REFUND_DESTINATION.WALLET, now = new Date() } = {}) {
  const cleanReason = v.string(reason, 'reason', { min: 5, max: 300 });
  const by = isAdminActor(actorRole) ? CANCELLATION_BY.ADMIN : CANCELLATION_BY.SHOP_EMERGENCY;
  const at = new Date(now);

  let cancelledCount = 0;
  let refundedCount = 0;
  let totalRefundAmount = 0;
  const impacted = new Map();

  for (const appt of appointments) {
    if (!appt || !EMERGENCY_CANCELLABLE_STATUSES.has(appt.status)) continue;

    const depositAmount = appt.depositAmount || 0;
    const depositRefunded = appt.paymentStatus === PAYMENT_STATUS.PAID && depositAmount > 0;
    const refundAmount = depositRefunded ? depositAmount : 0;

    let refundDestination = REFUND_DESTINATION.NONE;
    if (depositRefunded) {
      appt.paymentStatus = PAYMENT_STATUS.REFUNDED;
      refundDestination = await issueDepositRefund(appt, {
        refundAmount,
        refundTo,
        reason: cleanReason,
      });
      refundedCount += 1;
      totalRefundAmount += refundAmount;
    }

    appt.status = APPOINTMENT_STATUS.CANCELLED;
    appt.noShowHold = false;
    appt.heldUntil = null;
    appt.cancellation = {
      by,
      reason: cleanReason,
      at,
      depositRefunded,
      refundAmount,
      refundDestination,
    };

    if (appt.cancelRequest?.status === CANCEL_REQUEST_STATUS.PENDING) {
      appt.cancelRequest.status = CANCEL_REQUEST_STATUS.ACCEPTED;
      appt.cancelRequest.respondedAt = at;
    }

    await persistAppointment(appt, {
      status: appt.status,
      noShowHold: appt.noShowHold,
      heldUntil: appt.heldUntil,
      paymentStatus: appt.paymentStatus,
      cancelRequest: appt.cancelRequest,
      cancellation: appt.cancellation,
    });

    cancelledCount += 1;

    const customerId = idOf(appt.customerId);
    logger.warn(
      {
        appointmentId: appt._id,
        customerId,
        reason: cleanReason,
      },
      'emergency cancellation notification queued',
    );
    await notificationService.notifySafe(customerId, {
      type: NOTIFICATION_TYPE.APPOINTMENT_EMERGENCY_CANCELLED,
      title: 'لغو اضطراری نوبت',
      message: depositRefunded
        ? `نوبت شما به علت اضطراری لغو شد (${cleanReason}) و مبلغ ${refundAmount} تومان به کیف پول شما بازگشت داده شد.`
        : `نوبت شما به علت اضطراری لغو شد (${cleanReason}).`,
      appointmentId: appt._id,
      shopId: idOf(appt.shopId),
      meta: { reason: cleanReason, depositRefunded, refundAmount, refundDestination },
      sendSms: true,
    });

    const barberId = idOf(appt.barberId);
    const shopId = idOf(appt.shopId);
    if (barberId && appt.start) {
      const dayKey = dayKeyOfTehran(new Date(appt.start));
      impacted.set(`${barberId}:${dayKey}`, { barberId, dayKey, shopId });
    }
  }

  for (const item of impacted.values()) {
    const lockKey = `lock:barber:${item.barberId}:${item.dayKey}`;
    await lockService.withLock(lockKey, async () => {
      await visitService.recalculateBarberDay(item.barberId, item.dayKey, {
        now,
        shopId: item.shopId,
      });
    });
  }

  return { cancelledCount, refundedCount, totalRefundAmount };
}

module.exports = {
  evaluateCustomerCancel,
  cancelByCustomer,
  requestCancelByShop,
  withdrawCancelRequest,
  respondCancelRequest,
  emergencyCancel,
  bulkEmergencyCancel,
};
