'use strict';

const User = require('../models/User');
const Barber = require('../models/Barber');
const { ROLES } = require('../constants/roles');
const { escapeRegex } = require('../helpers/text');
const { AppError } = require('../helpers/AppError');
const v = require('../helpers/validate');
const blockers = require('./blockers');
const cancellationService = require('./cancellation');

const DUPLICATE_KEY = 11000;

async function findOrCreateByMobile(mobile) {
  const existing = await User.findOne({ mobile });
  if (existing) return { user: existing, isNew: false };

  try {
    return { user: await User.create({ mobile }), isNew: true };
  } catch (err) {
    if (err.code !== DUPLICATE_KEY) throw err;
    if (err.keyPattern && !err.keyPattern.mobile) throw err;
    const found = await User.findOne({ mobile });
    if (!found) throw err;
    return { user: found, isNew: false };
  }
}

async function getOrThrow(id) {
  const user = await User.findById(id);
  if (!user) throw AppError.notFound('کاربر یافت نشد');
  return user;
}

async function list({ search, page, limit }) {
  const filter = {};
  if (search && search.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), 'i');
    filter.$or = [{ mobile: rx }, { name: rx }];
  }
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    User.countDocuments(filter),
  ]);

  const userIds = users.map((u) => u._id);
  const activeBarbers = userIds.length
    ? await Barber.find({ userId: { $in: userIds }, isActive: true }).populate('shopId', 'name')
    : [];
  const barberByUser = new Map(activeBarbers.map((b) => [String(b.userId), b]));

  const items = users.map((u) => {
    const b = barberByUser.get(String(u._id));
    return {
      user: u,
      barber: b ? { id: b._id, shopId: b.shopId?._id ?? b.shopId, shopName: b.shopId?.name ?? '', isOwner: b.isOwner } : null,
    };
  });

  return { items, total, page, limit };
}

async function updateName(user, name) {
  user.name = name;
  return user.save();
}

async function setActive(user, isActive, { forceCancel = false, cancelReason, actorRole } = {}) {
  if (!isActive && user.isActive) {
    const activeBarber = await Barber.findOne({ userId: user._id, isActive: true });
    if (activeBarber?.isOwner) {
      throw AppError.conflict('این کاربر مالک یک آرایشگاه فعال است؛ ابتدا مالکیت را منتقل یا آرایشگاه را غیرفعال کنید');
    }
    if (activeBarber) {
      const conflicts = await blockers.findBarberConflicts(activeBarber._id);
      if (conflicts.length > 0 && !forceCancel) {
        throw AppError.conflict(
          `این آرایشگر ${conflicts.length} نوبت فعال آینده دارد. برای غیرفعال‌سازی همراه با لغو نوبت‌ها تایید ارسال کنید`,
          blockers.formatBlockerDetails(conflicts),
          'HAS_UPCOMING_APPOINTMENTS',
        );
      }
      if (conflicts.length > 0) {
        const reason =
          cancelReason !== undefined && String(cancelReason).trim() !== ''
            ? v.string(cancelReason, 'cancelReason', { min: 5, max: 300 })
            : 'غیرفعال‌سازی حساب کاربری آرایشگر';
        await cancellationService.bulkEmergencyCancel(conflicts, { actorRole, reason });
      }
      activeBarber.isActive = false;
      await activeBarber.save();
    }
  }
  user.isActive = isActive;
  return user.save();
}

async function setAdminRole(user, makeAdmin) {
  if (user.roles.includes(ROLES.SUPER_ADMIN)) {
    throw AppError.conflict('نقش سوپر ادمین از این مسیر قابل تغییر نیست');
  }
  const roles = new Set(user.roles);
  roles.add(ROLES.CUSTOMER);
  if (makeAdmin) roles.add(ROLES.ADMIN);
  else roles.delete(ROLES.ADMIN);
  user.roles = [...roles];
  return user.save();
}

module.exports = { findOrCreateByMobile, getOrThrow, list, updateName, setActive, setAdminRole };
