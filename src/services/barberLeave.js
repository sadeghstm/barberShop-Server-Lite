'use strict';

const BarberLeave = require('../models/BarberLeave');
const { isMongoReady } = require('../db/mongo');
const { dayKeyOfTehran } = require('../helpers/dayRange');
const { normalizeLeaveInput } = require('../helpers/barberLeave');
const { AppError } = require('../helpers/AppError');
const v = require('../helpers/validate');
const blockers = require('./blockers');
const cancellationService = require('./cancellation');
const { withBarberSchedule } = require('./appointmentMutation');

function isBarberLeaveStoreReady() {
  if (isMongoReady()) return true;
  return typeof BarberLeave.find === 'function' && !BarberLeave.schema;
}

async function listForBarber(barberId, { from, to } = {}) {
  if (!isBarberLeaveStoreReady()) return [];
  const filter = { barberId };
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }
  return BarberLeave.find(filter).sort({ date: 1, startTime: 1 });
}

async function listForBarberOnDate(barberId, dayKey) {
  if (!isBarberLeaveStoreReady()) return [];
  return BarberLeave.find({ barberId, date: dayKey });
}

async function getInBarberOrThrow(shopId, barberId, leaveId) {
  const leave = await BarberLeave.findOne({ _id: leaveId, shopId, barberId });
  if (!leave) throw AppError.notFound('مرخصی یافت نشد');
  return leave;
}

async function create(
  { shopId, barberId, createdBy },
  input,
  { forceCancel = false, cancelReason, actorRole, now = new Date() } = {},
) {
  const data = normalizeLeaveInput(input);

  const todayKey = dayKeyOfTehran(now);
  if (data.date < todayKey) {
    throw AppError.validation('نمی‌توان برای تاریخ گذشته مرخصی ثبت کرد', [
      { field: 'date', message: 'تاریخ مرخصی باید امروز یا آینده باشد' },
    ]);
  }

  const conflicts = await blockers.findBarberLeaveConflicts(barberId, data, { now });
  if (conflicts.length > 0 && !forceCancel) {
    throw AppError.conflict(
      `این مرخصی با ${conflicts.length} نوبت فعال آینده تداخل دارد. برای ثبت همراه با لغو یکجا تایید ارسال کنید`,
      blockers.formatBlockerDetails(conflicts),
      'HAS_UPCOMING_APPOINTMENTS',
    );
  }

  let bulkCancelResult = { cancelledCount: 0, refundedCount: 0, totalRefundAmount: 0 };
  if (conflicts.length > 0 && forceCancel) {
    const reason =
      cancelReason !== undefined && String(cancelReason).trim() !== ''
        ? v.string(cancelReason, 'cancelReason', { min: 5, max: 300 })
        : data.reason && data.reason.length >= 5
          ? data.reason
          : 'ثبت مرخصی آرایشگر';
    bulkCancelResult = await cancellationService.bulkEmergencyCancel(conflicts, {
      actorRole,
      reason,
      now,
    });
  }

  const leave = await BarberLeave.create({
    shopId,
    barberId,
    ...data,
    createdBy: createdBy ?? null,
  });

  return {
    leave,
    cancelledAppointments: bulkCancelResult.cancelledCount,
    refundedCount: bulkCancelResult.refundedCount,
    totalRefundAmount: bulkCancelResult.totalRefundAmount,
  };
}

async function remove(leave) {
  await BarberLeave.deleteOne({ _id: leave._id });
  return leave;
}

module.exports = {
  isBarberLeaveStoreReady,
  listForBarber,
  listForBarberOnDate,
  getInBarberOrThrow,
  create: (actor, input, options) => withBarberSchedule(actor.barberId, () => create(actor, input, options)),
  remove: (leave) => withBarberSchedule(leave.barberId, () => remove(leave)),
};
