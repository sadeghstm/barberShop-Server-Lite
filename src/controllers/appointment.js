'use strict';

const v = require('../helpers/validate');
const { normalizeMobile } = require('../helpers/mobile');
const { dayRange } = require('../helpers/dayRange');
const { AppError } = require('../helpers/AppError');
const { APPOINTMENT_STATUS, APPOINTMENT_STATUSES } = require('../constants/enums');
const { isPlatformStaff } = require('../helpers/roles');
const appointmentService = require('../services/appointment');

const view = (a) => ({
  id: a._id,
  shopId: a.shopId,
  barberId: a.barberId,
  serviceId: a.serviceId,
  customerId: a.customerId,
  source: a.source,
  start: a.start,
  end: a.end,
  price: a.price,
  durationMinutes: a.durationMinutes,
  depositAmount: a.depositAmount ?? 0,
  paymentStatus: a.paymentStatus ?? 'unpaid',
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
  price: a.price,
  durationMinutes: a.durationMinutes,
  depositAmount: a.depositAmount ?? 0,
  paymentStatus: a.paymentStatus ?? 'unpaid',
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
  price: a.price,
  durationMinutes: a.durationMinutes,
  depositAmount: a.depositAmount ?? 0,
  paymentStatus: a.paymentStatus ?? 'unpaid',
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
  res.json({ items: items.map(detailedView) });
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
  const before = view(appointment);
  await appointmentService.pay(appointment, { outcome });
  await req.audit({
    action: outcome === 'success' ? 'appointment.pay.success' : 'appointment.pay.failure',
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

exports.cancel = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  if (!canAccess(req.auth, appointment)) throw AppError.forbidden();
  const before = view(appointment);
  const byCustomer = appointment.customerId && String(appointment.customerId) === String(req.auth.userId);
  await appointmentService.cancel(appointment, { byCustomer });
  await req.audit({ action: 'appointment.cancel', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};

exports.listForShop = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const range = req.query.date ? dayRange(v.dayKey(req.query.date, 'date')) : {};
  const barberId = req.query.barberId ? v.objectId(req.query.barberId, 'barberId') : undefined;
  const status = req.query.status ? v.oneOf(req.query.status, 'status', APPOINTMENT_STATUSES) : undefined;
  const page = req.query.page ? v.integer(req.query.page, { fallback: 1 }) : undefined;
  const limit = req.query.limit ? v.integer(req.query.limit, { fallback: 25, max: 100 }) : undefined;

  const { items, queueNumbers, total } = await appointmentService.listForShop(shopId, {
    ...range,
    barberId,
    status,
    page,
    limit,
  });
  res.json({
    total,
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

exports.changeStatus = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const status = v.oneOf(req.body?.status, 'status', [
    APPOINTMENT_STATUS.IN_PROGRESS,
    APPOINTMENT_STATUS.COMPLETED,
    APPOINTMENT_STATUS.CANCELLED,
  ]);
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  if (String(appointment.shopId) !== shopId) throw AppError.notFound('نوبت یافت نشد');
  const before = view(appointment);
  await appointmentService.changeStatus(appointment, status);
  await req.audit({ action: 'appointment.status', entityType: 'appointments', entityId: appointment._id, before, after: view(appointment) });
  res.json({ appointment: view(appointment) });
};
