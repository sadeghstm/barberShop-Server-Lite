'use strict';

const v = require('../helpers/validate');
const { AppError } = require('../helpers/AppError');
const userService = require('../services/user');

const view = (u, barber) => ({
  id: u._id,
  mobile: u.mobile,
  name: u.name,
  walletBalance: u.walletBalance ?? 0,
  roles: u.roles,
  isActive: u.isActive,
  ...(barber !== undefined && { barber }),
});

exports.updateMe = async (req, res) => {
  const name = v.string(req.body?.name, 'name', { min: 2, max: 80 });
  const user = await userService.getOrThrow(req.auth.userId);
  const before = view(user);
  await userService.updateName(user, name);
  await req.audit({ action: 'user.update', entityType: 'users', entityId: user._id, before, after: view(user) });
  res.json({ user: view(user) });
};

exports.list = async (req, res) => {
  const page = v.integer(req.query.page, { fallback: 1 });
  const limit = v.integer(req.query.limit, { fallback: 20, max: 100 });
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const result = await userService.list({ search, page, limit });
  res.json({
    total: result.total,
    page: result.page,
    limit: result.limit,
    items: result.items.map(({ user, barber }) => view(user, barber)),
  });
};

exports.get = async (req, res) => {
  res.json({ user: view(await userService.getOrThrow(v.objectId(req.params.id, 'id'))) });
};

exports.deactivate = async (req, res) => {
  const id = v.objectId(req.params.id, 'id');
  if (id === String(req.auth.userId)) throw AppError.conflict('نمی‌توانید حساب خودتان را غیرفعال کنید');
  const user = await userService.getOrThrow(id);
  const before = view(user);
  const forceCancel = req.query.forceCancel === 'true' || req.body?.forceCancel === true;
  const cancelReason = req.body?.cancelReason ?? req.query.cancelReason;
  await userService.setActive(user, false, { forceCancel, cancelReason, actorRole: req.auth?.roles });
  await req.audit({ action: 'user.deactivate', entityType: 'users', entityId: user._id, before, after: view(user) });
  res.json({ user: view(user) });
};

exports.setActive = async (req, res) => {
  const id = v.objectId(req.params.id, 'id');
  const isActive = v.boolean(req.body?.isActive, 'isActive');
  if (!isActive && id === String(req.auth.userId)) throw AppError.conflict('نمی‌توانید حساب خودتان را غیرفعال کنید');
  const user = await userService.getOrThrow(id);
  const before = view(user);
  const forceCancel = req.body?.forceCancel === true;
  const cancelReason = req.body?.cancelReason ?? req.query.cancelReason;
  await userService.setActive(user, isActive, { forceCancel, cancelReason, actorRole: req.auth?.roles });
  await req.audit({
    action: isActive ? 'user.activate' : 'user.deactivate',
    entityType: 'users',
    entityId: user._id,
    before,
    after: view(user),
  });
  res.json({ user: view(user) });
};

exports.setRoles = async (req, res) => {
  const id = v.objectId(req.params.id, 'id');
  if (id === String(req.auth.userId)) throw AppError.conflict('نمی‌توانید نقش خودتان را تغییر دهید');
  const isAdmin = v.boolean(req.body?.isAdmin, 'isAdmin');
  const user = await userService.getOrThrow(id);
  const before = view(user);
  await userService.setAdminRole(user, isAdmin);
  await req.audit({
    action: isAdmin ? 'user.grantAdmin' : 'user.revokeAdmin',
    entityType: 'users',
    entityId: user._id,
    before,
    after: view(user),
  });
  res.json({ user: view(user) });
};
