'use strict';

const v = require('../helpers/validate');
const { normalizeMobile } = require('../helpers/mobile');
const { dayRange } = require('../helpers/dayRange');
const { AppError } = require('../helpers/AppError');
const {
  APPOINTMENT_STATUS,
  APPOINTMENT_STATUSES,
  APPOINTMENT_SOURCE,
  PAYMENT_METHOD,
} = require('../constants/enums');
const { isPlatformStaff } = require('../helpers/roles');
const appointmentService = require('../services/appointment');
const visitService = require('../services/visit');
const cancellationService = require('../services/cancellation');
const Review = require('../models/Review');
const reviewService = require('../services/review');

function computeDelayMinutes(a) {
  if (!a.start) return 0;
  const est = new Date(a.estimatedStart || a.start).getTime();
  const base = new Date(a.start).getTime();
  return Math.max(0, Math.round((est - base) / 60000));
}

const formatCancelRequest = (cr) =>
  cr && cr.status
    ? {
        status: cr.status,
        reason: cr.reason ?? '',
        requestedBy: cr.requestedBy?._id ?? cr.requestedBy ?? null,
        requestedAt: cr.requestedAt ?? null,
        respondedBy: cr.respondedBy?._id ?? cr.respondedBy ?? null,
        respondedAt: cr.respondedAt ?? null,
      }
    : null;

const formatCancellation = (c) =>
  c && c.by
    ? {
        by: c.by,
        reason: c.reason ?? '',
        at: c.at ?? null,
        depositRefunded: Boolean(c.depositRefunded),
        refundAmount: c.refundAmount ?? 0,
        refundDestination: c.refundDestination ?? 'none',
      }
    : null;

const lifecycleFields = (a) => ({
  estimatedStart: a.estimatedStart ?? a.start,
  estimatedEnd: a.estimatedEnd ?? a.end,
  delayMinutes: computeDelayMinutes(a),
  notifiedStart: a.notifiedStart ?? null,
  heldUntil: a.heldUntil ?? null,
  arrivedAt: a.arrivedAt ?? null,
  startedAt: a.startedAt ?? null,
  finishedAt: a.finishedAt ?? null,
  noShowHold: Boolean(a.noShowHold),
  finalPrice: a.finalPrice ?? null,
  paidInPerson: a.paidInPerson ?? null,
  cancelRequest: formatCancelRequest(a.cancelRequest),
  cancellation: formatCancellation(a.cancellation),
});

const view = (a) => ({
  id: a._id,
  shopId: a.shopId,
  barberId: a.barberId,
  serviceId: a.serviceId,
  customerId: a.customerId,
  source: a.source,
  start: a.start,
  end: a.end,
  ...lifecycleFields(a),
  price: a.price,
  durationMinutes: a.durationMinutes,
  depositAmount: a.depositAmount ?? 0,
  paymentStatus: a.paymentStatus ?? 'unpaid',
  paymentMethod: a.paymentMethod ?? PAYMENT_METHOD.NONE,
  paymentRef: a.paymentRef ?? '',
  paidAt: a.paidAt ?? null,
  status: a.status,
});

const detailedView = (a) => ({
  id: a._id,
  shopId: a.shopId?._id,
  shopName: a.shopId?.name,
  shopCity: a.shopId?.city,
  barberId: a.barberId?._id,
  barberName: a.barberId?.displayName,
  serviceId: a.serviceId?._id,
  serviceTitle: a.serviceId?.title,
  source: a.source,
  start: a.start,
  end: a.end,
  ...lifecycleFields(a),
  price: a.price,
  durationMinutes: a.durationMinutes,
  depositAmount: a.depositAmount ?? 0,
  paymentStatus: a.paymentStatus ?? 'unpaid',
  paymentMethod: a.paymentMethod ?? PAYMENT_METHOD.NONE,
  paymentRef: a.paymentRef ?? '',
  status: a.status,
});

const staffView = (a, queueNumber) => ({
  id: a._id,
  queueNumber,
  source: a.source,
  customerId: a.customerId?._id ?? null,
  customerName: a.customerId?.name || a.walkInName || '',
  customerMobile: a.customerId?.mobile || a.walkInMobile || '',
  barberId: a.barberId?._id ?? a.barberId,
  barberName: a.barberId?.displayName,
  serviceId: a.serviceId?._id ?? a.serviceId,
  serviceTitle: a.serviceId?.title,
  start: a.start,
  end: a.end,
  ...lifecycleFields(a),
  price: a.price,
  durationMinutes: a.durationMinutes,
  depositAmount: a.depositAmount ?? 0,
  paymentStatus: a.paymentStatus ?? 'unpaid',
  paymentMethod: a.paymentMethod ?? PAYMENT_METHOD.NONE,
  paymentRef: a.paymentRef ?? '',
  status: a.status,
});

exports.create = async (req, res) => {
  const b = req.body ?? {};
  const appointment = await appointmentService.create({
    customerId: req.auth.userId,
    barberId: v.objectId(b.barberId, 'barberId'),
    serviceId: v.objectId(b.serviceId, 'serviceId'),
    start: v.datetime(b.start, 'start'),
  });
  await req.audit({ action: 'appointment.create', entityType: 'appointments', entityId: appointment._id, after: appointment });
  res.status(201).json({ appointment: view(appointment) });
};

exports.listMine = async (req, res) => {
  const items = await appointmentService.listForCustomer(req.auth.userId);
  let reviewedIds = new Set();
  if (items.length > 0 && reviewService.isReviewStoreReady()) {
    const completedIds = items.filter((a) => a.status === APPOINTMENT_STATUS.COMPLETED).map((a) => a._id);
    if (completedIds.length > 0) {
      const reviews = await Review.find({ appointmentId: { $in: completedIds } });
      reviewedIds = new Set(reviews.map((r) => String(r.appointmentId)));
    }
  }
  res.json({
    items: items.map((a) => ({
      ...detailedView(a),
      hasReview: reviewedIds.has(String(a._id)),
    })),
  });
};

function canAccess(auth, appointment) {
  const isOwnerOfAppointment = appointment.customerId && String(appointment.customerId) === String(auth.userId);
  const isShopStaff = auth.shopId && String(auth.shopId) === String(appointment.shopId);
  return isOwnerOfAppointment || isShopStaff || isPlatformStaff(auth.roles);
}

exports.get = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  if (!canAccess(req.auth, appointment)) throw AppError.forbidden();
  res.json({ appointment: view(appointment) });
};

exports.pay = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  const isOwnerOfAppointment = appointment.customerId && String(appointment.customerId) === String(req.auth.userId);
  if (!isOwnerOfAppointment && !isPlatformStaff(req.auth.roles)) throw AppError.forbidden();

  const outcome = v.oneOf(req.body?.outcome ?? 'success', 'outcome', ['success', 'failure']);
  const method = v.oneOf(req.body?.method ?? PAYMENT_METHOD.GATEWAY, 'method', [
    PAYMENT_METHOD.GATEWAY,
    PAYMENT_METHOD.WALLET,
  ]);
  const before = view(appointment);
  await appointmentService.pay(appointment, { outcome, method });
  await req.audit({
    action: outcome === 'success' ? 'appointment.pay.success' : 'appointment.pay.failure',
    entityType: 'appointments',
    entityId: appointment._id,
    before,
    after: view(appointment),
    meta: { method },
  });
  res.json({ appointment: view(appointment) });
};

exports.release = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  if (!canAccess(req.auth, appointment)) throw AppError.forbidden();
  const before = view(appointment);
  await appointmentService.releaseHold(appointment);
  await req.audit({
    action: 'appointment.release',
    entityType: 'appointments',
    entityId: appointment._id,
    before,
    after: view(appointment),
  });
  res.json({ appointment: view(appointment) });
};

exports.update = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  if (!canAccess(req.auth, appointment)) throw AppError.forbidden();

  const b = req.body ?? {};
  const start = b.start !== undefined ? v.datetime(b.start, 'start') : undefined;
  const serviceId = b.serviceId !== undefined ? v.objectId(b.serviceId, 'serviceId') : undefined;
  if (!start && !serviceId) throw AppError.validation('زمان یا خدمت جدید را وارد کنید');

  const before = view(appointment);
  const byCustomer = appointment.customerId && String(appointment.customerId) === String(req.auth.userId);
  await appointmentService.reschedule(appointment, { start, serviceId, byCustomer });
  await req.audit({ action: 'appointment.update', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};

exports.cancelPreview = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  const isOwnerOfAppointment = appointment.customerId && String(appointment.customerId) === String(req.auth.userId);
  if (!isOwnerOfAppointment) throw AppError.forbidden('فقط صاحب نوبت به پیش‌نمایش لغو دسترسی دارد');
  res.json(cancellationService.evaluateCustomerCancel(appointment));
};

exports.cancel = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  if (!canAccess(req.auth, appointment)) throw AppError.forbidden();

  const before = view(appointment);
  const byCustomer = Boolean(appointment.customerId && String(appointment.customerId) === String(req.auth.userId));

  if (byCustomer) {
    const reason = req.body?.reason ?? '';
    const { depositRefunded, refundAmount, refundDestination } = await cancellationService.cancelByCustomer(appointment, {
      reason,
    });
    await req.audit({
      action: 'appointment.cancel',
      entityType: 'appointments',
      entityId: appointment._id,
      before,
      after: view(appointment),
      meta: { byCustomer: true, reason, depositRefunded, refundAmount, refundDestination },
    });
    res.json({ appointment: view(appointment), depositRefunded, refundAmount, refundDestination });
    return;
  }

  // Staff / admin cannot unilaterally cancel an online customer appointment
  if (appointment.source !== APPOINTMENT_SOURCE.WALK_IN && appointment.customerId) {
    throw AppError.conflict(
      'آرایشگاه برای لغو عادی باید درخواست لغو بفرستد یا از لغو اضطراری استفاده کند',
      undefined,
      'USE_CANCEL_REQUEST',
    );
  }

  await appointmentService.cancel(appointment, { byCustomer: false });
  await req.audit({
    action: 'appointment.cancel',
    entityType: 'appointments',
    entityId: appointment._id,
    before,
    after: view(appointment),
    meta: { byCustomer: false },
  });
  res.json({ appointment: view(appointment) });
};

exports.respondCancelRequest = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  const isOwnerOfAppointment = appointment.customerId && String(appointment.customerId) === String(req.auth.userId);
  if (!isOwnerOfAppointment) throw AppError.forbidden('فقط صاحب نوبت می‌تواند به درخواست لغو پاسخ دهد');

  const decision = v.oneOf(req.body?.decision, 'decision', ['accept', 'reject']);
  const before = view(appointment);
  const result = await cancellationService.respondCancelRequest(appointment, {
    actorUserId: req.auth.userId,
    decision,
  });

  await req.audit({
    action: 'appointment.cancelRequest.respond',
    entityType: 'appointments',
    entityId: appointment._id,
    before,
    after: view(appointment),
    meta: {
      decision,
      cancelled: result.cancelled,
      depositRefunded: result.depositRefunded ?? false,
      refundAmount: result.refundAmount ?? 0,
      refundDestination: result.refundDestination ?? 'none',
    },
  });

  res.json({
    appointment: view(appointment),
    cancelled: result.cancelled,
    ...(result.cancelled && {
      depositRefunded: result.depositRefunded,
      refundAmount: result.refundAmount,
      refundDestination: result.refundDestination,
    }),
  });
};

exports.requestCancel = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const reason = v.string(req.body?.reason, 'reason', { min: 3, max: 300 });
  const before = view(appointment);
  const { immediate } = await cancellationService.requestCancelByShop(appointment, {
    actorUserId: req.auth.userId,
    reason,
  });
  await req.audit({
    action: 'appointment.cancelRequest.create',
    entityType: 'appointments',
    entityId: appointment._id,
    before,
    after: view(appointment),
    meta: { reason, immediate },
  });
  res.json({ appointment: view(appointment), immediate });
};

exports.withdrawCancelRequest = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const before = view(appointment);
  await cancellationService.withdrawCancelRequest(appointment);
  await req.audit({
    action: 'appointment.cancelRequest.withdraw',
    entityType: 'appointments',
    entityId: appointment._id,
    before,
    after: view(appointment),
  });
  res.json({ appointment: view(appointment) });
};

exports.emergencyCancel = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const reason = v.string(req.body?.reason, 'reason', { min: 5, max: 300 });
  const before = view(appointment);
  const { depositRefunded, refundAmount, refundDestination } = await cancellationService.emergencyCancel(appointment, {
    actorRole: req.auth.roles,
    reason,
  });
  await req.audit({
    action: 'appointment.emergencyCancel',
    entityType: 'appointments',
    entityId: appointment._id,
    before,
    after: view(appointment),
    meta: { reason, depositRefunded, refundAmount, refundDestination },
  });
  res.json({ appointment: view(appointment), depositRefunded, refundAmount, refundDestination });
};

exports.listForShop = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const range = req.query.date ? dayRange(v.dayKey(req.query.date, 'date')) : {};
  const barberId = req.query.barberId ? v.objectId(req.query.barberId, 'barberId') : undefined;
  const status = req.query.status ? v.oneOf(req.query.status, 'status', APPOINTMENT_STATUSES) : undefined;
  const page = req.query.page ? v.integer(req.query.page, { fallback: 1 }) : undefined;
  const limit = req.query.limit ? v.integer(req.query.limit, { fallback: 25, max: 100 }) : undefined;

  const { items, queueNumbers, total, closingTime, overtimeWarning } = await appointmentService.listForShop(shopId, {
    ...range,
    barberId,
    status,
    page,
    limit,
  });
  res.json({
    total,
    closingTime: closingTime ?? null,
    overtimeWarning: Boolean(overtimeWarning),
    items: items.map((a) => staffView(a, queueNumbers.get(String(a._id)) ?? null)),
  });
};

exports.createWalkIn = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const b = req.body ?? {};
  const barberId = v.objectId(b.barberId || (req.auth.barberId ? String(req.auth.barberId) : ''), 'barberId');
  const serviceId = v.objectId(b.serviceId, 'serviceId');
  const customerName = v.string(b.customerName, 'customerName', { min: 2, max: 80 });

  let customerMobile = '';
  if (b.customerMobile !== undefined && String(b.customerMobile).trim() !== '') {
    customerMobile = normalizeMobile(b.customerMobile);
    if (!customerMobile) throw AppError.validation('شماره موبایل مشتری معتبر نیست');
  }
  const dayKey = b.date ? v.dayKey(b.date, 'date') : undefined;

  const appointment = await appointmentService.createWalkIn({
    shopId,
    barberId,
    serviceId,
    customerName,
    customerMobile,
    dayKey,
  });
  await req.audit({ action: 'appointment.walkIn', entityType: 'appointments', entityId: appointment._id, after: appointment });
  res.status(201).json({ appointment: view(appointment) });
};

async function loadShopAppointment(req) {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  if (String(appointment.shopId) !== shopId) throw AppError.notFound('نوبت یافت نشد');
  return appointment;
}

exports.arrive = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const before = view(appointment);
  await visitService.markArrived(appointment);
  await req.audit({ action: 'appointment.arrive', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};

exports.startVisit = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const before = view(appointment);
  await visitService.startVisit(appointment);
  await req.audit({ action: 'appointment.start', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};

exports.finishVisit = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const before = view(appointment);
  await visitService.finishVisit(appointment, {
    finalPrice: req.body?.finalPrice,
    paidInPerson: req.body?.paidInPerson,
  });
  await req.audit({ action: 'appointment.finish', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};

exports.toggleNoShowHold = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const hold = v.boolean(req.body?.hold, 'hold');
  const before = view(appointment);
  await visitService.toggleNoShowHold(appointment, hold);
  await req.audit({
    action: 'appointment.noShowHold',
    entityType: 'appointments',
    entityId: appointment._id,
    before,
    after: view(appointment),
    meta: { hold },
  });
  res.json({ appointment: view(appointment) });
};

exports.markNoShow = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const before = view(appointment);
  await visitService.markNoShow(appointment);
  await req.audit({ action: 'appointment.noShow', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};

exports.revertNoShow = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const before = view(appointment);
  await visitService.revertNoShow(appointment);
  await req.audit({ action: 'appointment.revertNoShow', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};

exports.changeStatus = async (req, res) => {
  const appointment = await loadShopAppointment(req);
  const status = v.oneOf(req.body?.status, 'status', [
    APPOINTMENT_STATUS.ARRIVED,
    APPOINTMENT_STATUS.IN_PROGRESS,
    APPOINTMENT_STATUS.COMPLETED,
    APPOINTMENT_STATUS.CANCELLED,
    APPOINTMENT_STATUS.NO_SHOW,
  ]);
  const before = view(appointment);

  if (status === APPOINTMENT_STATUS.ARRIVED) {
    await visitService.markArrived(appointment);
  } else if (status === APPOINTMENT_STATUS.IN_PROGRESS) {
    await visitService.startVisit(appointment);
  } else if (status === APPOINTMENT_STATUS.COMPLETED) {
    await visitService.finishVisit(appointment, {
      finalPrice: req.body?.finalPrice,
      paidInPerson: req.body?.paidInPerson,
    });
  } else if (status === APPOINTMENT_STATUS.NO_SHOW) {
    await visitService.markNoShow(appointment);
  } else {
    if (appointment.source !== APPOINTMENT_SOURCE.WALK_IN && appointment.customerId) {
      throw AppError.conflict(
        'آرایشگاه برای لغو عادی باید درخواست لغو بفرستد یا از لغو اضطراری استفاده کند',
        undefined, 'USE_CANCEL_REQUEST',
      );
    }
    await appointmentService.changeStatus(appointment, status);
  }

  await req.audit({ action: 'appointment.status', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};

exports.availableSlots = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const barberId = v.objectId(req.params.barberId, 'barberId');
  const serviceId = v.objectId(req.query.serviceId, 'serviceId');
  const date = v.dayKey(req.query.date, 'date');
  const excludeAppointmentId =
    req.query.excludeAppointmentId !== undefined && req.query.excludeAppointmentId !== ''
      ? v.objectId(req.query.excludeAppointmentId, 'excludeAppointmentId')
      : undefined;

  if (excludeAppointmentId) {
    if (!req.auth) throw AppError.unauthorized();
    const excluded = await appointmentService.getOrThrow(excludeAppointmentId);
    if (String(excluded.shopId) !== shopId || String(excluded.barberId) !== barberId || !canAccess(req.auth, excluded)) {
      throw AppError.forbidden();
    }
  }

  const result = await appointmentService.getAvailableSlots({
    shopId,
    barberId,
    serviceId,
    date,
    excludeAppointmentId,
  });
  res.json(result);
};

exports.queueStatus = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const barberId = v.objectId(req.params.barberId, 'barberId');
  const status = await visitService.getBarberQueueStatus({ shopId, barberId });
  res.json(status);
};
