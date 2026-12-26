'use strict';

const Appointment = require('../models/Appointment');
const Barber = require('../models/Barber');
const Shop = require('../models/Shop');
const { config } = require('../config');
const { APPOINTMENT_STATUS, PAYMENT_STATUS, NOTIFICATION_TYPE } = require('../constants/enums');
const { dayRange, dayKeyOfTehran } = require('../helpers/dayRange');
const {
  normalizeWorkingHours,
  tehranWeekdayKey,
  parseClockMinutes,
  formatClockMinutes,
  dateTimeFromTehran,
} = require('../helpers/schedule');
const { assertTransition } = require('../helpers/appointmentFlow');
const { recalculateDayEstimates } = require('../helpers/estimates');
const { summarizeBarberQueue } = require('../helpers/queueStatus');
const { AppError } = require('../helpers/AppError');
const { logger } = require('../helpers/logger');
const v = require('../helpers/validate');
const lockService = require('./lock');
const { serializeAppointment } = require('./appointmentMutation');
const notificationService = require('./notification');

function closingEndForDay(shop, dayKey) {
  if (!shop) return { closingTime: null, shopCloseEnd: null };
  const holidays = Array.isArray(shop.holidays) ? shop.holidays : [];
  if (holidays.some((h) => h && h.date === dayKey)) {
    return { closingTime: null, shopCloseEnd: null };
  }
  const weekday = tehranWeekdayKey(dayKey);
  const workingHours = normalizeWorkingHours(shop.workingHours);
  const dayConfig = workingHours.find((d) => d.day === weekday);
  if (!dayConfig || !dayConfig.isOpen || !Array.isArray(dayConfig.intervals) || dayConfig.intervals.length === 0) {
    return { closingTime: null, shopCloseEnd: null };
  }

  let maxEndMin = null;
  for (const iv of dayConfig.intervals) {
    try {
      const endMin = parseClockMinutes(iv.end, { allow24: true });
      if (maxEndMin === null || endMin > maxEndMin) maxEndMin = endMin;
    } catch {
      // ignore malformed interval
    }
  }
  if (maxEndMin === null) return { closingTime: null, shopCloseEnd: null };

  return {
    closingTime: formatClockMinutes(maxEndMin),
    shopCloseEnd: dateTimeFromTehran(dayKey, maxEndMin),
  };
}

async function recalculateBarberDay(barberId, dayKey, { now = new Date(), shop: preloadedShop = null, shopId = null } = {}) {
  let shop = preloadedShop;
  let barber = null;
  if (!shop && shopId) {
    shop = await Shop.findOne({ _id: shopId });
  }
  if (!shop) {
    try {
      barber = await Barber.findOne({ _id: barberId });
      if (barber?.shopId) {
        shop = await Shop.findOne({ _id: barber.shopId });
      }
    } catch {
      // barber lookup optional if shop not resolved
    }
  }

  const { closingTime, shopCloseEnd } = closingEndForDay(shop, dayKey);
  const { from, to } = dayRange(dayKey);
  const appointments = await Appointment.find({
    barberId,
    start: { $gte: from, $lt: to },
  });

  const { updates, delayNotifications, overtimeAppointments } = recalculateDayEstimates({
    appointments,
    now,
    shopCloseEnd,
    notifyThresholdMinutes: config.delayNotifyThresholdMinutes,
  });

  for (const u of updates) {
    if (!u.changed) continue;
    const appt = u.appointment;
    appt.estimatedStart = u.estimatedStart;
    appt.estimatedEnd = u.estimatedEnd;
    if (u.shouldNotifyDelay) {
      appt.notifiedStart = u.notifiedStart;
    }
    if (typeof appt.save === 'function') {
      await appt.save();
    } else if (typeof Appointment.updateOne === 'function') {
      await Appointment.updateOne(
        { _id: u.appointmentId },
        {
          $set: {
            estimatedStart: u.estimatedStart,
            estimatedEnd: u.estimatedEnd,
            ...(u.shouldNotifyDelay && { notifiedStart: u.notifiedStart }),
          },
        },
      );
    }
  }

  for (const n of delayNotifications) {
    logger.info(
      {
        appointmentId: n.appointmentId,
        customerId: n.customerId,
        newEstimatedStart: n.newEstimatedStart,
        delayMinutes: n.delayMinutes,
      },
      'delay notification queued',
    );
    if (n.customerId) {
      const clock = notificationService.formatTehranClock(n.newEstimatedStart);
      await notificationService.notifySafe(n.customerId, {
        type: NOTIFICATION_TYPE.APPOINTMENT_DELAYED,
        title: 'تغییر زمان تخمینی نوبت',
        message: `به دلیل تاخیر صف، زمان تخمینی شروع نوبت شما به ساعت ${clock} تغییر یافت (${n.delayMinutes} دقیقه تاخیر).`,
        appointmentId: n.appointmentId,
        shopId: shop?._id ?? barber?.shopId ?? shopId ?? null,
        meta: {
          newEstimatedStart: n.newEstimatedStart,
          delayMinutes: n.delayMinutes,
        },
        sendSms: true,
      });
    }
  }

  if (overtimeAppointments.length > 0) {
    logger.warn(
      {
        shopId: shop?._id ?? barber?.shopId ?? null,
        barberId,
        dayKey,
        count: overtimeAppointments.length,
      },
      'overtime warning: queue exceeds closing hours',
    );
  }

  return {
    updates,
    delayNotifications,
    overtimeAppointments,
    closingTime,
    shopCloseEnd,
  };
}

function syncUpdatedEstimate(appointment, recalcResult) {
  const match = recalcResult?.updates?.find((u) => String(u.appointmentId) === String(appointment._id));
  if (match) {
    appointment.estimatedStart = match.estimatedStart;
    appointment.estimatedEnd = match.estimatedEnd;
    if (match.shouldNotifyDelay) appointment.notifiedStart = match.notifiedStart;
  }
}

async function withBarberDayLock(appointment, fn, { now = new Date() } = {}) {
  const dayKey = dayKeyOfTehran(appointment.start);
  const lockKey = `lock:barber:${appointment.barberId}:${dayKey}`;
  return lockService.withLock(lockKey, async () => {
    const result = await fn(dayKey);
    const recalc = await recalculateBarberDay(appointment.barberId, dayKey, {
      now,
      shopId: appointment.shopId,
    });
    syncUpdatedEstimate(appointment, recalc);
    return result;
  });
}

async function markArrived(appointment, { now = new Date() } = {}) {
  if (![APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED].includes(appointment.status)) {
    throw AppError.conflict(
      'فقط نوبت‌های تاییدشده قابل ثبت حضور هستند',
      { from: appointment.status, to: APPOINTMENT_STATUS.ARRIVED },
      'INVALID_STATUS_TRANSITION',
    );
  }

  return withBarberDayLock(
    appointment,
    async () => {
      appointment.status = APPOINTMENT_STATUS.ARRIVED;
      appointment.arrivedAt = new Date(now);
      appointment.noShowHold = false;
      await appointment.save();
      return appointment;
    },
    { now },
  );
}

async function startVisit(appointment, { now = new Date() } = {}) {
  if (
    ![APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED, APPOINTMENT_STATUS.ARRIVED].includes(
      appointment.status,
    )
  ) {
    assertTransition(appointment.status, APPOINTMENT_STATUS.IN_PROGRESS);
  }

  return withBarberDayLock(
    appointment,
    async () => {
      const busy = await Appointment.exists({
        _id: { $ne: appointment._id },
        barberId: appointment.barberId,
        status: APPOINTMENT_STATUS.IN_PROGRESS,
      });
      if (busy) {
        throw AppError.conflict(
          'این آرایشگر هم‌اکنون خدمت دیگری در حال انجام دارد؛ ابتدا آن را به پایان برسانید',
          undefined,
          'BARBER_BUSY',
        );
      }

      const nowDate = new Date(now);
      if (!appointment.arrivedAt) {
        appointment.arrivedAt = nowDate;
      }
      appointment.status = APPOINTMENT_STATUS.IN_PROGRESS;
      appointment.startedAt = nowDate;
      appointment.noShowHold = false;
      await appointment.save();
      return appointment;
    },
    { now },
  );
}

async function finishVisit(appointment, { finalPrice, paidInPerson, now = new Date() } = {}) {
  assertTransition(appointment.status, APPOINTMENT_STATUS.COMPLETED);

  const resolvedFinalPrice =
    finalPrice !== undefined && finalPrice !== null
      ? v.int(finalPrice, 'finalPrice', { min: 0 })
      : appointment.price;

  const depositPaid =
    appointment.paymentStatus === PAYMENT_STATUS.PAID ? appointment.depositAmount || 0 : 0;

  const resolvedPaidInPerson =
    paidInPerson !== undefined && paidInPerson !== null
      ? v.int(paidInPerson, 'paidInPerson', { min: 0 })
      : Math.max(0, resolvedFinalPrice - depositPaid);

  return withBarberDayLock(
    appointment,
    async () => {
      appointment.status = APPOINTMENT_STATUS.COMPLETED;
      appointment.finishedAt = new Date(now);
      appointment.finalPrice = resolvedFinalPrice;
      appointment.paidInPerson = resolvedPaidInPerson;
      await appointment.save();
      return appointment;
    },
    { now },
  );
}

async function toggleNoShowHold(appointment, hold) {
  if (![APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED].includes(appointment.status)) {
    throw AppError.conflict(
      'نگه‌داشتن نوبت فقط برای نوبت‌های تاییدشده امکان‌پذیر است',
      { status: appointment.status },
      'INVALID_STATUS_TRANSITION',
    );
  }

  const nextHold = Boolean(hold);
  const dayKey = dayKeyOfTehran(appointment.start);
  const lockKey = `lock:barber:${appointment.barberId}:${dayKey}`;

  return lockService.withLock(lockKey, async () => {
    if (nextHold) {
      const { to } = dayRange(dayKey);
      const nextArrived = await Appointment.exists({
        _id: { $ne: appointment._id },
        barberId: appointment.barberId,
        status: { $in: [APPOINTMENT_STATUS.ARRIVED, APPOINTMENT_STATUS.IN_PROGRESS] },
        start: { $gt: appointment.start, $lt: to },
      });
      if (nextArrived) {
        throw AppError.conflict(
          'نفر بعدی رسیده است و امکان نگه داشتن این نوبت وجود ندارد',
          undefined,
          'NEXT_CUSTOMER_ARRIVED',
        );
      }
    }

    appointment.noShowHold = nextHold;
    await appointment.save();
    return appointment;
  });
}

async function markNoShow(appointment, { now = new Date() } = {}) {
  if (![APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED].includes(appointment.status)) {
    assertTransition(appointment.status, APPOINTMENT_STATUS.NO_SHOW);
  }

  const saved = await withBarberDayLock(
    appointment,
    async () => {
      appointment.status = APPOINTMENT_STATUS.NO_SHOW;
      appointment.noShowHold = false;
      await appointment.save();
      return appointment;
    },
    { now },
  );

  const customerId = appointment.customerId?._id ?? appointment.customerId;
  if (customerId) {
    await notificationService.notifySafe(customerId, {
      type: NOTIFICATION_TYPE.APPOINTMENT_NO_SHOW,
      title: 'ثبت عدم حضور در نوبت',
      message: 'نوبت شما به‌دلیل عدم حضور در زمان مقرر به وضعیت عدم حضور تغییر یافت.',
      appointmentId: appointment._id,
      shopId: appointment.shopId?._id ?? appointment.shopId ?? null,
    });
  }

  return saved;
}

async function revertNoShow(appointment, { now = new Date() } = {}) {
  if (appointment.status !== APPOINTMENT_STATUS.NO_SHOW) {
    throw AppError.conflict(
      'فقط نوبت‌های با وضعیت عدم حضور قابل بازگردانی هستند',
      { from: appointment.status, to: APPOINTMENT_STATUS.ARRIVED },
      'INVALID_STATUS_TRANSITION',
    );
  }

  const saved = await withBarberDayLock(
    appointment,
    async () => {
      appointment.status = APPOINTMENT_STATUS.ARRIVED;
      appointment.arrivedAt = new Date(now);
      appointment.noShowHold = false;
      await appointment.save();
      return appointment;
    },
    { now },
  );

  const customerId = appointment.customerId?._id ?? appointment.customerId;
  if (customerId) {
    await notificationService.notifySafe(customerId, {
      type: NOTIFICATION_TYPE.APPOINTMENT_NO_SHOW_REVERTED,
      title: 'بازگردانی نوبت به صف',
      message: 'وضعیت عدم حضور نوبت شما لغو شد و حضور شما در صف ثبت گردید.',
      appointmentId: appointment._id,
      shopId: appointment.shopId?._id ?? appointment.shopId ?? null,
    });
  }

  return saved;
}

async function getBarberQueueStatus({ shopId, barberId, now = new Date() }) {
  const shop = await Shop.findOne({ _id: shopId, isActive: true });
  if (!shop) throw AppError.notFound('آرایشگاه یافت نشد');

  const barber = await Barber.findOne({ _id: barberId, shopId, isActive: true });
  if (!barber) throw AppError.notFound('آرایشگر یافت نشد');

  const nowDate = new Date(now);
  const dayKey = dayKeyOfTehran(nowDate);
  const { from, to } = dayRange(dayKey);
  const { closingTime, shopCloseEnd } = closingEndForDay(shop, dayKey);

  const appointments = await Appointment.find({
    barberId,
    start: { $gte: from, $lt: to },
  });

  return summarizeBarberQueue({
    appointments,
    now: nowDate,
    shopCloseEnd,
    closingTime,
    date: dayKey,
  });
}

module.exports = {
  closingEndForDay,
  recalculateBarberDay,
  getBarberQueueStatus,
  markArrived: serializeAppointment(markArrived),
  startVisit: (appointment, options) => lockService.withLock(
    `lock:barber-active:${appointment.barberId}`, () => serializeAppointment(startVisit)(appointment, options),
  ),
  finishVisit: serializeAppointment(finishVisit),
  toggleNoShowHold: serializeAppointment(toggleNoShowHold),
  markNoShow: serializeAppointment(markNoShow),
  revertNoShow: serializeAppointment(revertNoShow),
};
