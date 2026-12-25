'use strict';

const Shop = require('../models/Shop');
const Barber = require('../models/Barber');
const BarberService = require('../models/BarberService');
const { normalizePersian, escapeRegex } = require('../helpers/text');
const { AppError } = require('../helpers/AppError');
const v = require('../helpers/validate');
const userService = require('./user');
const blockers = require('./blockers');
const cancellationService = require('./cancellation');

const DUPLICATE_KEY = 11000;

async function getOrThrow(shopId) {
  const shop = await Shop.findById(shopId);
  if (!shop) throw AppError.notFound('آرایشگاه یافت نشد');
  return shop;
}

async function getActiveOrThrow(shopId) {
  const shop = await getOrThrow(shopId);
  if (!shop.isActive) throw AppError.notFound('آرایشگاه یافت نشد');
  return shop;
}

async function attachOwners(shops) {
  if (!shops.length) return [];
  const ids = shops.map((s) => s._id);
  const owners = await Barber.find({ shopId: { $in: ids }, isOwner: true })
    .sort({ isActive: -1, updatedAt: -1 })
    .populate('userId', 'mobile name');
  const byShop = new Map();
  for (const b of owners) {
    const key = String(b.shopId);
    if (!byShop.has(key)) {
      byShop.set(key, {
        barberId: b._id,
        userId: b.userId?._id ?? b.userId,
        displayName: b.displayName,
        mobile: b.userId?.mobile ?? '',
        isActive: b.isActive,
      });
    }
  }
  return shops.map((s) => ({ shop: s, owner: byShop.get(String(s._id)) ?? null }));
}

async function create({ name, slug, province = '', city = '', address = '', phone = '', ownerMobile, ownerName }) {
  const { user: owner } = await userService.findOrCreateByMobile(ownerMobile);
  if (!owner.isActive) throw AppError.conflict('حساب کاربری این مالک غیرفعال است');
  if (await Barber.exists({ userId: owner._id, isActive: true })) {
    throw AppError.conflict('این کاربر هم‌اکنون در یک آرایشگاه آرایشگر یا مالک است');
  }
  if (!owner.name) await userService.updateName(owner, ownerName);

  const normalizedProvince = normalizePersian(province);
  const normalizedCity = normalizePersian(city);

  let shop;
  try {
    shop = await Shop.create({ name, slug, province: normalizedProvince, city: normalizedCity, address, phone });
  } catch (err) {
    if (err.code === DUPLICATE_KEY) throw AppError.conflict('این نشانه (slug) قبلاً استفاده شده است');
    throw err;
  }

  try {
    const barber = await Barber.create({ userId: owner._id, shopId: shop._id, isOwner: true, displayName: ownerName });
    return { shop, barber };
  } catch (err) {
    await Shop.deleteOne({ _id: shop._id });
    throw err;
  }
}

const SHOP_SORTS = Object.freeze({
  newest: { createdAt: -1 },
  rating: { ratingAverage: -1, ratingCount: -1 },
  name: { name: 1 },
});

async function list({
  province,
  city,
  search,
  serviceId,
  minRating,
  sort = 'newest',
  includeInactive = false,
  page = 1,
  limit = 20,
}) {
  const filter = {};
  if (!includeInactive) filter.isActive = true;
  const normProvince = normalizePersian(province);
  const normCity = normalizePersian(city);
  if (normProvince) filter.province = normProvince;
  if (normCity) filter.city = normCity;

  if (search && search.trim()) {
    const clean = normalizePersian(search.trim());
    const rx = new RegExp(escapeRegex(clean), 'i');
    filter.$or = [{ name: rx }, { address: rx }, { slug: rx }];
  }

  if (minRating !== undefined && minRating !== null && !Number.isNaN(Number(minRating))) {
    filter.ratingAverage = { $gte: Number(minRating) };
  }

  if (serviceId) {
    const offers = await BarberService.find({ serviceId, isActive: true }).select('shopId');
    const shopIds = [...new Set(offers.map((o) => String(o.shopId?._id ?? o.shopId)).filter(Boolean))];
    if (shopIds.length === 0) {
      return { items: [], total: 0, page, limit };
    }
    filter._id = { $in: shopIds };
  }

  const sortSpec = SHOP_SORTS[sort] || SHOP_SORTS.newest;

  const [items, total] = await Promise.all([
    Shop.find(filter).sort(sortSpec).skip((page - 1) * limit).limit(limit),
    Shop.countDocuments(filter),
  ]);
  const withOwners = await attachOwners(items);
  return { items: withOwners, total, page, limit };
}

async function update(shop, changes, { forceCancel = false, cancelReason, actorRole } = {}) {
  if (!shop.isActive) throw AppError.conflict('آرایشگاه غیرفعال قابل ویرایش نیست؛ ابتدا آن را فعال کنید');

  let bulkCancelResult = { cancelledCount: 0, refundedCount: 0, totalRefundAmount: 0 };
  if (changes.workingHours !== undefined || changes.holidays !== undefined) {
    const conflicts = await blockers.findScheduleConflicts(shop, {
      nextWorkingHours: changes.workingHours,
      nextHolidays: changes.holidays,
    });
    if (conflicts.length > 0 && !forceCancel) {
      throw AppError.conflict(
        'تغییر ساعت کاری یا تعطیلی با نوبت‌های آینده تداخل دارد',
        blockers.formatBlockerDetails(conflicts),
        'HAS_UPCOMING_APPOINTMENTS',
      );
    }
    if (conflicts.length > 0 && forceCancel) {
      const reason = v.string(cancelReason, 'cancelReason', { min: 5, max: 300 });
      bulkCancelResult = await cancellationService.bulkEmergencyCancel(conflicts, {
        actorRole,
        reason,
      });
    }
  }

  const next = { ...changes };
  if (next.province !== undefined) next.province = normalizePersian(next.province);
  if (next.city !== undefined) next.city = normalizePersian(next.city);
  Object.assign(shop, next);
  await shop.save();
  return {
    shop,
    cancelledAppointments: bulkCancelResult.cancelledCount,
    refundedCount: bulkCancelResult.refundedCount,
    totalRefundAmount: bulkCancelResult.totalRefundAmount,
  };
}

async function deactivate(shop, { forceCancel = false, cancelReason, actorRole } = {}) {
  if (!shop.isActive) return { shop, cancelledAppointments: 0 };

  const conflicts = await blockers.findShopConflicts(shop._id);
  if (conflicts.length > 0 && !forceCancel) {
    throw AppError.conflict(
      `این آرایشگاه ${conflicts.length} نوبت فعال آینده دارد. برای غیرفعال‌سازی همراه با لغو نوبت‌ها، تایید لغو یکجا را ارسال کنید`,
      blockers.formatBlockerDetails(conflicts),
      'HAS_UPCOMING_APPOINTMENTS',
    );
  }

  let cancelledAppointments = 0;
  if (conflicts.length > 0) {
    const reason =
      cancelReason !== undefined && String(cancelReason).trim() !== ''
        ? v.string(cancelReason, 'cancelReason', { min: 5, max: 300 })
        : 'غیرفعال‌سازی آرایشگاه';
    const bulkRes = await cancellationService.bulkEmergencyCancel(conflicts, {
      actorRole,
      reason,
    });
    cancelledAppointments = bulkRes.cancelledCount;
  }

  shop.isActive = false;
  await shop.save();
  await Barber.updateMany({ shopId: shop._id, isActive: true }, { $set: { isActive: false } });
  return { shop, cancelledAppointments };
}

async function activate(shop) {
  if (shop.isActive) return shop;
  const lastOwner = await Barber.findOne({ shopId: shop._id, isOwner: true }).sort({ updatedAt: -1 });
  if (lastOwner) {
    const busyElsewhere = await Barber.exists({ userId: lastOwner.userId, isActive: true, shopId: { $ne: shop._id } });
    if (busyElsewhere) {
      throw AppError.conflict('مالک قبلی این آرایشگاه اکنون عضو آرایشگاه دیگری است؛ ابتدا مالک جدید تعیین کنید');
    }
    lastOwner.isActive = true;
    await lastOwner.save();
  }
  shop.isActive = true;
  return shop.save();
}

async function transferOwner(shop, { ownerMobile, ownerName }) {
  if (!shop.isActive) throw AppError.conflict('ابتدا آرایشگاه را فعال کنید');
  const { user: nextUser } = await userService.findOrCreateByMobile(ownerMobile);
  if (!nextUser.isActive) throw AppError.conflict('حساب کاربری مالک جدید غیرفعال است');
  if (!nextUser.name) await userService.updateName(nextUser, ownerName);

  const elsewhere = await Barber.findOne({ userId: nextUser._id, isActive: true, shopId: { $ne: shop._id } });
  if (elsewhere) {
    throw AppError.conflict('این کاربر هم‌اکنون در آرایشگاه دیگری فعال است');
  }

  const currentOwner = await Barber.findOne({ shopId: shop._id, isOwner: true, isActive: true });
  if (currentOwner && String(currentOwner.userId) === String(nextUser._id)) {
    if (ownerName && currentOwner.displayName !== ownerName) {
      currentOwner.displayName = ownerName;
      await currentOwner.save();
    }
    return currentOwner;
  }

  if (currentOwner) {
    currentOwner.isOwner = false;
    await currentOwner.save();
  }

  let nextBarber = await Barber.findOne({ shopId: shop._id, userId: nextUser._id });
  if (nextBarber) {
    nextBarber.isOwner = true;
    nextBarber.isActive = true;
    nextBarber.displayName = ownerName;
    await nextBarber.save();
    return nextBarber;
  }

  return Barber.create({ userId: nextUser._id, shopId: shop._id, isOwner: true, isActive: true, displayName: ownerName });
}

module.exports = { getOrThrow, getActiveOrThrow, attachOwners, create, list, update, deactivate, activate, transferOwner };
