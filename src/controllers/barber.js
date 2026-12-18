'use strict';

const v = require('../helpers/validate');
const { normalizeMobile } = require('../helpers/mobile');
const { isPlatformStaff } = require('../helpers/roles');
const { AppError } = require('../helpers/AppError');
const shopService = require('../services/shop');
const barberService = require('../services/barber');

const view = (b, includePrivate = false) => ({
  id: b._id,
  displayName: b.displayName,
  isOwner: b.isOwner,
  isActive: b.isActive,
  ratingAverage: b.ratingAverage ?? 0,
  ratingCount: b.ratingCount ?? 0,
  ...(includePrivate && b.userId?.mobile && { mobile: b.userId.mobile }),
  ...(includePrivate && { userId: b.userId?._id ?? b.userId }),
});

const shopIdOf = (req) => v.objectId(req.params.shopId, 'shopId');

const isShopManager = (req, shopId) =>
  Boolean(req.auth && (isPlatformStaff(req.auth.roles) || (req.auth.shopId && String(req.auth.shopId) === shopId)));

exports.list = async (req, res) => {
  const shopId = shopIdOf(req);
  const manager = isShopManager(req, shopId);
  if (manager) await shopService.getOrThrow(shopId);
  else await shopService.getActiveOrThrow(shopId);

  const includeInactive = manager && req.query.includeInactive === 'true';
  const barbers = await barberService.listByShop(shopId, { includeInactive });
  const visible = manager ? barbers : barbers.filter((b) => b.userId?.isActive !== false);
  res.json({ items: visible.map((b) => view(b, manager)) });
};

exports.create = async (req, res) => {
  const shopId = shopIdOf(req);
  await shopService.getActiveOrThrow(shopId);
  const mobile = normalizeMobile(req.body?.mobile);
  if (!mobile) throw AppError.validation('موبایل معتبر نیست');
  const displayName = v.string(req.body?.displayName, 'displayName', { min: 2, max: 80 });

  const barber = await barberService.add(shopId, { mobile, displayName });
  await req.audit({ action: 'barber.create', entityType: 'barbers', entityId: barber._id, after: barber });
  res.status(201).json({ barber: view(barber, true) });
};

exports.update = async (req, res) => {
  const shopId = shopIdOf(req);
  await shopService.getActiveOrThrow(shopId);
  const barber = await barberService.getInShopOrThrow(shopId, v.objectId(req.params.barberId, 'barberId'));
  const before = view(barber);
  const displayName = v.string(req.body?.displayName, 'displayName', { min: 2, max: 80 });
  await barberService.update(barber, { displayName });
  await req.audit({ action: 'barber.update', entityType: 'barbers', entityId: barber._id, before, after: view(barber) });
  res.json({ barber: view(barber, true) });
};

exports.remove = async (req, res) => {
  const shopId = shopIdOf(req);
  await shopService.getOrThrow(shopId);
  const barber = await barberService.getInShopOrThrow(shopId, v.objectId(req.params.barberId, 'barberId'));
  const before = view(barber);
  const forceCancel = req.query.forceCancel === 'true' || req.body?.forceCancel === true;
  const cancelReason = req.body?.cancelReason ?? req.query.cancelReason;
  const { cancelledAppointments } = await barberService.deactivate(barber, {
    forceCancel,
    cancelReason,
    actorRole: req.auth?.roles,
  });
  await req.audit({
    action: 'barber.deactivate',
    entityType: 'barbers',
    entityId: barber._id,
    before,
    after: view(barber),
    meta: { forceCancel, cancelReason, cancelledAppointments },
  });
  res.json({ barber: view(barber, true), cancelledAppointments });
};

exports.activate = async (req, res) => {
  const shopId = shopIdOf(req);
  await shopService.getActiveOrThrow(shopId);
  const barber = await barberService.getInShopOrThrow(shopId, v.objectId(req.params.barberId, 'barberId'));
  const before = view(barber);
  await barberService.activate(barber);
  await req.audit({ action: 'barber.activate', entityType: 'barbers', entityId: barber._id, before, after: view(barber) });
  res.json({ barber: view(barber, true) });
};
