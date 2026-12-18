'use strict';

const BarberService = require('../models/BarberService');
const Service = require('../models/Service');
const { AppError } = require('../helpers/AppError');
const v = require('../helpers/validate');
const blockers = require('./blockers');
const cancellationService = require('./cancellation');

async function list(barberId) {
  const rows = await BarberService.find({ barberId, isActive: true }).populate({
    path: 'serviceId',
    match: { isActive: true },
    select: 'title',
  });
  return rows.filter((row) => row.serviceId);
}

async function set(barber, serviceId, { price, durationMinutes }) {
  const service = await Service.findById(serviceId);
  if (!service || !service.isActive) throw AppError.notFound('خدمت یافت نشد');

  const doc = await BarberService.findOneAndUpdate(
    { barberId: barber._id, serviceId },
    { $set: { price, durationMinutes, isActive: true }, $setOnInsert: { shopId: barber.shopId } },
    { upsert: true, new: true, runValidators: true },
  );
  return doc.populate('serviceId', 'title');
}

async function remove(barberId, serviceId, { forceCancel = false, cancelReason, actorRole } = {}) {
  const existing = await BarberService.findOne({ barberId, serviceId });
  if (!existing) throw AppError.notFound('این خدمت برای آرایشگر ثبت نشده است');

  const conflicts = await blockers.findBarberServiceConflicts(barberId, serviceId);
  if (conflicts.length > 0 && !forceCancel) {
    throw AppError.conflict(
      'حذف این خدمت با نوبت‌های آینده تداخل دارد',
      blockers.formatBlockerDetails(conflicts),
      'HAS_UPCOMING_APPOINTMENTS',
    );
  }

  let bulkRes = { cancelledCount: 0, refundedCount: 0, totalRefundAmount: 0 };
  if (conflicts.length > 0 && forceCancel) {
    const reason = v.string(cancelReason, 'cancelReason', { min: 5, max: 300 });
    bulkRes = await cancellationService.bulkEmergencyCancel(conflicts, {
      actorRole,
      reason,
    });
  }

  const row = await BarberService.findOneAndUpdate({ barberId, serviceId }, { isActive: false }, { new: true });
  return {
    offer: row || existing,
    cancelledAppointments: bulkRes.cancelledCount,
    refundedCount: bulkRes.refundedCount,
    totalRefundAmount: bulkRes.totalRefundAmount,
  };
}

module.exports = { list, set, remove };
