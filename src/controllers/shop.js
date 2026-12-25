'use strict';

const v = require('../helpers/validate');
const { normalizeMobile } = require('../helpers/mobile');
const { isPlatformStaff } = require('../helpers/roles');
const { AppError } = require('../helpers/AppError');
const shopService = require('../services/shop');
const favoriteService = require('../services/favorite');

const {
  PRICE_VISIBILITIES,
  normalizeWorkingHours,
  validateWorkingHours,
  validateHolidays,
} = require('../helpers/schedule');

const view = (s, owner, isFavorite) => ({
  id: s._id,
  name: s.name,
  slug: s.slug,
  province: s.province ?? '',
  city: s.city ?? '',
  address: s.address ?? '',
  phone: s.phone ?? '',
  priceVisibility: PRICE_VISIBILITIES.includes(s.priceVisibility) ? s.priceVisibility : 'loggedInOnly',
  workingHours: normalizeWorkingHours(s.workingHours),
  holidays: Array.isArray(s.holidays) ? s.holidays.map((h) => ({ date: h.date, reason: h.reason ?? '' })) : [],
  ratingAverage: s.ratingAverage ?? 0,
  ratingCount: s.ratingCount ?? 0,
  isActive: s.isActive,
  ...(owner !== undefined && { owner }),
  ...(isFavorite !== undefined && { isFavorite }),
});

exports.list = async (req, res) => {
  const page = v.integer(req.query.page, { fallback: 1 });
  const limit = v.integer(req.query.limit, { fallback: 20, max: 100 });
  const province = typeof req.query.province === 'string' ? req.query.province : undefined;
  const city = typeof req.query.city === 'string' ? req.query.city : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const serviceId = req.query.serviceId ? v.objectId(req.query.serviceId, 'serviceId') : undefined;
  const sort = req.query.sort ? v.oneOf(req.query.sort, 'sort', ['newest', 'rating', 'name']) : 'newest';

  let minRating;
  if (req.query.minRating !== undefined && req.query.minRating !== '') {
    const parsed = Number(req.query.minRating);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 5) {
      throw AppError.validation('minRating باید عددی بین ۰ تا ۵ باشد');
    }
    minRating = parsed;
  }

  const staff = Boolean(req.auth && isPlatformStaff(req.auth.roles));
  const includeInactive = staff && req.query.includeInactive === 'true';

  const result = await shopService.list({
    province,
    city,
    search,
    serviceId,
    minRating,
    sort,
    includeInactive,
    page,
    limit,
  });

  const favIds = req.auth ? await favoriteService.getFavoriteShopIds(req.auth.userId) : null;
  res.json({
    total: result.total,
    page: result.page,
    limit: result.limit,
    items: result.items.map(({ shop, owner }) =>
      view(shop, staff ? owner : undefined, favIds ? favIds.has(String(shop._id)) : undefined),
    ),
  });
};

exports.get = async (req, res) => {
  const shop = await shopService.getOrThrow(v.objectId(req.params.shopId, 'shopId'));
  const staff = Boolean(req.auth && isPlatformStaff(req.auth.roles));
  if (!shop.isActive && !staff) throw AppError.notFound('آرایشگاه یافت نشد');
  const [{ owner }] = await shopService.attachOwners([shop]);
  const favIds = req.auth ? await favoriteService.getFavoriteShopIds(req.auth.userId) : null;
  res.json({
    shop: view(shop, staff ? owner : undefined, favIds ? favIds.has(String(shop._id)) : undefined),
  });
};

exports.create = async (req, res) => {
  const b = req.body ?? {};
  const ownerMobile = normalizeMobile(b.ownerMobile);
  if (!ownerMobile) throw AppError.validation('موبایل مالک معتبر نیست');

  const { shop, barber } = await shopService.create({
    name: v.string(b.name, 'name', { min: 2, max: 100 }),
    slug: v.slug(b.slug, 'slug'),
    province: v.string(b.province, 'province', { max: 60, min: 0, optional: true }) ?? '',
    city: v.string(b.city, 'city', { max: 60, min: 0, optional: true }) ?? '',
    address: v.string(b.address, 'address', { max: 300, min: 0, optional: true }) ?? '',
    phone: v.string(b.phone, 'phone', { max: 20, min: 0, optional: true }) ?? '',
    ownerMobile,
    ownerName: v.string(b.ownerName, 'ownerName', { min: 2, max: 80 }),
  });
  await req.audit({ action: 'shop.create', entityType: 'shops', entityId: shop._id, after: shop, meta: { ownerBarberId: barber._id } });
  res.status(201).json({
    shop: view(shop, { barberId: barber._id, userId: barber.userId, displayName: barber.displayName, mobile: ownerMobile, isActive: true }),
  });
};

exports.update = async (req, res) => {
  const b = req.body ?? {};
  const shop = await shopService.getOrThrow(v.objectId(req.params.shopId, 'shopId'));
  const before = view(shop);
  const changes = {};
  if (b.name !== undefined) changes.name = v.string(b.name, 'name', { min: 2, max: 100 });
  if (b.province !== undefined) changes.province = v.string(b.province, 'province', { min: 0, max: 60 });
  if (b.city !== undefined) changes.city = v.string(b.city, 'city', { min: 0, max: 60 });
  if (b.address !== undefined) changes.address = v.string(b.address, 'address', { min: 0, max: 300 });
  if (b.phone !== undefined) changes.phone = v.string(b.phone, 'phone', { min: 0, max: 20 });
  if (b.workingHours !== undefined) changes.workingHours = validateWorkingHours(b.workingHours);
  if (b.holidays !== undefined) changes.holidays = validateHolidays(b.holidays);
  if (b.priceVisibility !== undefined) {
    changes.priceVisibility = v.oneOf(b.priceVisibility, 'priceVisibility', PRICE_VISIBILITIES);
  }
  const forceCancel = b.forceCancel === true || req.query.forceCancel === 'true';
  const cancelReason = b.cancelReason ?? req.query.cancelReason;

  const { cancelledAppointments, refundedCount, totalRefundAmount } = await shopService.update(shop, changes, {
    forceCancel,
    cancelReason,
    actorRole: req.auth?.roles,
  });

  if (forceCancel && cancelledAppointments > 0) {
    await req.audit({
      action: 'shop.scheduleForceCancel',
      entityType: 'shops',
      entityId: shop._id,
      before,
      after: view(shop),
      meta: { cancelReason, cancelledAppointments, refundedCount, totalRefundAmount },
    });
  } else {
    await req.audit({ action: 'shop.update', entityType: 'shops', entityId: shop._id, before, after: view(shop) });
  }
  res.json({
    shop: view(shop),
    ...(cancelledAppointments > 0 && { cancelledAppointments, refundedCount, totalRefundAmount }),
  });
};

exports.remove = async (req, res) => {
  const shop = await shopService.getOrThrow(v.objectId(req.params.shopId, 'shopId'));
  const before = view(shop);
  const forceCancel = req.query.forceCancel === 'true' || req.body?.forceCancel === true;
  const cancelReason = req.body?.cancelReason ?? req.query.cancelReason;
  const { cancelledAppointments } = await shopService.deactivate(shop, {
    forceCancel,
    cancelReason,
    actorRole: req.auth?.roles,
  });
  await req.audit({
    action: 'shop.deactivate',
    entityType: 'shops',
    entityId: shop._id,
    before,
    after: view(shop),
    meta: { forceCancel, cancelReason, cancelledAppointments },
  });
  res.json({ shop: view(shop), cancelledAppointments });
};

exports.activate = async (req, res) => {
  const shop = await shopService.getOrThrow(v.objectId(req.params.shopId, 'shopId'));
  const before = view(shop);
  await shopService.activate(shop);
  await req.audit({ action: 'shop.activate', entityType: 'shops', entityId: shop._id, before, after: view(shop) });
  res.json({ shop: view(shop) });
};

exports.transferOwner = async (req, res) => {
  const shop = await shopService.getOrThrow(v.objectId(req.params.shopId, 'shopId'));
  const ownerMobile = normalizeMobile(req.body?.ownerMobile);
  if (!ownerMobile) throw AppError.validation('موبایل مالک جدید معتبر نیست');
  const ownerName = v.string(req.body?.ownerName, 'ownerName', { min: 2, max: 80 });

  const barber = await shopService.transferOwner(shop, { ownerMobile, ownerName });
  await req.audit({
    action: 'shop.transferOwner',
    entityType: 'shops',
    entityId: shop._id,
    after: { ownerBarberId: barber._id, ownerMobile, ownerName },
  });
  res.json({
    owner: { barberId: barber._id, userId: barber.userId, displayName: barber.displayName, mobile: ownerMobile, isActive: barber.isActive },
  });
};
