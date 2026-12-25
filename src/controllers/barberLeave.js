'use strict';

const v = require('../helpers/validate');
const { isPlatformStaff } = require('../helpers/roles');
const { AppError } = require('../helpers/AppError');
const shopService = require('../services/shop');
const barberService = require('../services/barber');
const barberLeaveService = require('../services/barberLeave');

const view = (l, includePrivate = false) => ({
  id: l._id,
  shopId: l.shopId,
  barberId: l.barberId,
  date: l.date,
  isFullDay: Boolean(l.isFullDay),
  startTime: l.startTime ?? null,
  endTime: l.endTime ?? null,
  ...(includePrivate && { reason: l.reason ?? '', createdBy: l.createdBy ?? null }),
  createdAt: l.createdAt,
});

function canManageBarberLeaves(auth, shopId, barber) {
  if (!auth) return false;
  if (isPlatformStaff(auth.roles)) return true;
  if (auth.shopId && String(auth.shopId) === String(shopId)) {
    if (auth.roles.includes('shopOwner')) return true;
    if (auth.barberId && String(auth.barberId) === String(barber._id)) return true;
  }
  return false;
}

exports.list = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const barberId = v.objectId(req.params.barberId, 'barberId');
  await shopService.getActiveOrThrow(shopId);
  const barber = await barberService.getInShopOrThrow(shopId, barberId);

  const from = req.query.from ? v.dayKey(req.query.from, 'from') : undefined;
  const to = req.query.to ? v.dayKey(req.query.to, 'to') : undefined;
  if (from && to && from > to) {
    throw AppError.validation('تاریخ شروع نمی‌تواند بعد از تاریخ پایان باشد');
  }

  const canSeePrivate = canManageBarberLeaves(req.auth, shopId, barber);
  const items = await barberLeaveService.listForBarber(barber._id, { from, to });
  res.json({ items: items.map((l) => view(l, canSeePrivate)) });
};

exports.create = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const barberId = v.objectId(req.params.barberId, 'barberId');
  await shopService.getActiveOrThrow(shopId);
  const barber = await barberService.getInShopOrThrow(shopId, barberId);

  if (!canManageBarberLeaves(req.auth, shopId, barber)) {
    throw AppError.forbidden('شما فقط می‌توانید مرخصی‌های خودتان را ثبت کنید');
  }

  const b = req.body ?? {};
  const forceCancel = b.forceCancel === true || req.query.forceCancel === 'true';
  const cancelReason = b.cancelReason ?? req.query.cancelReason;

  const { leave, cancelledAppointments, refundedCount, totalRefundAmount } = await barberLeaveService.create(
    { shopId, barberId: barber._id, createdBy: req.auth.userId },
    {
      date: b.date,
      isFullDay: b.isFullDay === undefined ? true : v.boolean(b.isFullDay, 'isFullDay'),
      startTime: b.startTime,
      endTime: b.endTime,
      reason: b.reason,
    },
    { forceCancel, cancelReason, actorRole: req.auth.roles },
  );

  await req.audit({
    action: 'barberLeave.create',
    entityType: 'barberLeaves',
    entityId: leave._id,
    after: view(leave, true),
    meta: { forceCancel, cancelReason, cancelledAppointments, refundedCount, totalRefundAmount },
  });

  res.status(201).json({
    leave: view(leave, true),
    cancelledAppointments,
    ...(cancelledAppointments > 0 && { refundedCount, totalRefundAmount }),
  });
};

exports.remove = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const barberId = v.objectId(req.params.barberId, 'barberId');
  const leaveId = v.objectId(req.params.leaveId, 'leaveId');
  await shopService.getOrThrow(shopId);
  const barber = await barberService.getInShopOrThrow(shopId, barberId);

  if (!canManageBarberLeaves(req.auth, shopId, barber)) {
    throw AppError.forbidden('شما فقط می‌توانید مرخصی‌های خودتان را حذف کنید');
  }

  const leave = await barberLeaveService.getInBarberOrThrow(shopId, barber._id, leaveId);
  const before = view(leave, true);
  await barberLeaveService.remove(leave);

  await req.audit({
    action: 'barberLeave.delete',
    entityType: 'barberLeaves',
    entityId: leave._id,
    before,
  });

  res.json({ deleted: true, id: leave._id });
};
