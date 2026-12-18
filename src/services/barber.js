'use strict';

const Barber = require('../models/Barber');
const { AppError } = require('../helpers/AppError');
const v = require('../helpers/validate');
const userService = require('./user');
const blockers = require('./blockers');
const cancellationService = require('./cancellation');

async function getInShopOrThrow(shopId, barberId) {
  const barber = await Barber.findOne({ _id: barberId, shopId });
  if (!barber) throw AppError.notFound('آرایشگر یافت نشد');
  return barber;
}

async function listByShop(shopId, { includeInactive = false } = {}) {
  const filter = includeInactive ? { shopId } : { shopId, isActive: true };
  return Barber.find(filter).sort({ isOwner: -1, isActive: -1, createdAt: 1 }).populate('userId', 'mobile name isActive');
}

async function add(shopId, { mobile, displayName }) {
  const { user } = await userService.findOrCreateByMobile(mobile);
  if (!user.isActive) throw AppError.conflict('حساب کاربری این فرد غیرفعال است');
  if (!user.name) await userService.updateName(user, displayName);

  if (await Barber.exists({ userId: user._id, isActive: true })) {
    throw AppError.conflict('این کاربر هم‌اکنون آرایشگر یک آرایشگاه است');
  }

  const existingInShop = await Barber.findOne({ userId: user._id, shopId });
  if (existingInShop) {
    existingInShop.isActive = true;
    existingInShop.displayName = displayName;
    await existingInShop.save();
    return existingInShop.populate('userId', 'mobile name');
  }

  const created = await Barber.create({ userId: user._id, shopId, displayName });
  return created.populate('userId', 'mobile name');
}

async function update(barber, changes) {
  Object.assign(barber, changes);
  return barber.save();
}

async function deactivate(barber, { forceCancel = false, cancelReason, actorRole } = {}) {
  if (barber.isOwner) throw AppError.conflict('مالک آرایشگاه را نمی‌شود حذف کرد؛ ابتدا مالکیت را منتقل کنید');
  if (!barber.isActive) return { barber, cancelledAppointments: 0 };

  const conflicts = await blockers.findBarberConflicts(barber._id);
  if (conflicts.length > 0 && !forceCancel) {
    throw AppError.conflict(
      `این آرایشگر ${conflicts.length} نوبت فعال آینده دارد. برای حذف همراه با لغو نوبت‌ها، تایید لغو یکجا را ارسال کنید`,
      blockers.formatBlockerDetails(conflicts),
      'HAS_UPCOMING_APPOINTMENTS',
    );
  }

  let cancelledAppointments = 0;
  if (conflicts.length > 0) {
    const reason =
      cancelReason !== undefined && String(cancelReason).trim() !== ''
        ? v.string(cancelReason, 'cancelReason', { min: 5, max: 300 })
        : 'حذف آرایشگر از آرایشگاه';
    const bulkRes = await cancellationService.bulkEmergencyCancel(conflicts, {
      actorRole,
      reason,
    });
    cancelledAppointments = bulkRes.cancelledCount;
  }

  barber.isActive = false;
  await barber.save();
  return { barber, cancelledAppointments };
}

async function activate(barber) {
  if (barber.isActive) return barber;
  if (await Barber.exists({ userId: barber.userId, isActive: true })) {
    throw AppError.conflict('این کاربر هم‌اکنون در آرایشگاه دیگری فعال است');
  }
  barber.isActive = true;
  return barber.save();
}

module.exports = { getInShopOrThrow, listByShop, add, update, deactivate, activate };
