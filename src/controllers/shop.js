'use strict';

const v = require('../helpers/validate');
const { normalizeMobile } = require('../helpers/mobile');
const { isPlatformStaff } = require('../helpers/roles');
const { AppError } = require('../helpers/AppError');
const shopService = require('../services/shop');

const view = (s, owner) => ({
  id: s._id,
  name: s.name,
  slug: s.slug,
  province: s.province ?? '',
  city: s.city ?? '',
  address: s.address ?? '',
  phone: s.phone ?? '',
  isActive: s.isActive,
  ...(owner !== undefined && { owner }),
});

exports.list = async (req, res) => {
  const page = v.integer(req.query.page, { fallback: 1 });
  const limit = v.integer(req.query.limit, { fallback: 20, max: 100 });
  const province = typeof req.query.province === 'string' ? req.query.province : undefined;
  const city = typeof req.query.city === 'string' ? req.query.city : undefined;
  const staff = Boolean(req.auth && isPlatformStaff(req.auth.roles));
  const includeInactive = staff && req.query.includeInactive === 'true';

  const result = await shopService.list({ province, city, includeInactive, page, limit });
  res.json({
    total: result.total,
    page: result.page,
    limit: result.limit,
    items: result.items.map(({ shop, owner }) => view(shop, staff ? owner : undefined)),
  });
};

exports.get = async (req, res) => {
  const shop = await shopService.getOrThrow(v.objectId(req.params.shopId, 'shopId'));
  const staff = Boolean(req.auth && isPlatformStaff(req.auth.roles));
  if (!shop.isActive && !staff) throw AppError.notFound('آرایشگاه یافت نشد');
  const [{ owner }] = await shopService.attachOwners([shop]);
  res.json({ shop: view(shop, staff ? owner : undefined) });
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
  await shopService.update(shop, changes);
  await req.audit({ action: 'shop.update', entityType: 'shops', entityId: shop._id, before, after: view(shop) });
  res.json({ shop: view(shop) });
};

exports.remove = async (req, res) => {
  const shop = await shopService.getOrThrow(v.objectId(req.params.shopId, 'shopId'));
  const before = view(shop);
  const forceCancel = req.query.forceCancel === 'true' || req.body?.forceCancel === true;
  const { cancelledAppointments } = await shopService.deactivate(shop, { forceCancel });
  await req.audit({
    action: 'shop.deactivate',
    entityType: 'shops',
    entityId: shop._id,
    before,
    after: view(shop),
    meta: { forceCancel, cancelledAppointments },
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
