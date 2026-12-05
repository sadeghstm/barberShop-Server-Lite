'use strict';

const crypto = require('node:crypto');
const Appointment = require('../models/Appointment');
const Barber = require('../models/Barber');
const Shop = require('../models/Shop');
const Service = require('../models/Service');
const BarberService = require('../models/BarberService');
const User = require('../models/User');
const { config } = require('../config');
const {
  APPOINTMENT_STATUS,
  ACTIVE_APPOINTMENT_STATUSES,
  PAYMENT_STATUS,
  APPOINTMENT_SOURCE,
} = require('../constants/enums');
const { dayRange, dayKeyOfTehran } = require('../helpers/dayRange');
const { AppError } = require('../helpers/AppError');
const lockService = require('./lock');
const userService = require('./user');

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const MAX_DAYS_AHEAD = 60;
const COMPLETE_EARLY_GRACE_MS = 15 * MINUTE;

const ceilToFiveMinutes = (date) => {
  const step = 5 * MINUTE;
  return new Date(Math.ceil(date.getTime() / step) * step);
};

async function getOrThrow(id) {
  const appointment = await Appointment.findById(id);
  if (!appointment) throw AppError.notFound('نوبت یافت نشد');
  return appointment;
}

function validateStart(start) {
  start.setUTCSeconds(0, 0);
  const now = Date.now();
  if (start.getTime() <= now) throw AppError.validation('زمان نوبت باید در آینده باشد');
  if (start.getTime() > now + MAX_DAYS_AHEAD * DAY) throw AppError.validation(`حداکثر ${MAX_DAYS_AHEAD} روز جلوتر می‌شود نوبت گرفت`);
  if (start.getTime() % (5 * MINUTE) !== 0) throw AppError.validation('ساعت نوبت باید مضرب ۵ دقیقه باشد');
}

async function resolveBookableOffer(barberId, serviceId) {
  const barber = await Barber.findOne({ _id: barberId, isActive: true });
  if (!barber) throw AppError.notFound('آرایشگر یافت نشد');

  if (barber.userId) {
    const barberUser = await User.findById(barber.userId);
    if (barberUser && !barberUser.isActive) throw AppError.notFound('آرایشگر فعال نیست');
  }

  const shop = await Shop.findOne({ _id: barber.shopId, isActive: true });
  if (!shop) throw AppError.notFound('آرایشگاه یافت نشد');

  const service = await Service.findOne({ _id: serviceId, isActive: true });
  if (!service) throw AppError.notFound('خدمت یافت نشد');

  const offer = await BarberService.findOne({ barberId, serviceId, isActive: true });
  if (!offer) throw AppError.notFound('این آرایشگر این خدمت را ارائه نمی‌دهد');

  return { barber, shop, service, offer };
}

async function create({ customerId, barberId, serviceId, start }) {
  validateStart(start);
  const { barber, offer } = await resolveBookableOffer(barberId, serviceId);

  if (barber.userId && String(barber.userId) === String(customerId)) {
    throw AppError.conflict('آرایشگر نمی‌تواند از خودش نوبت بگیرد', undefined, 'SELF_BOOKING');
  }

  const end = new Date(start.getTime() + offer.durationMinutes * MINUTE);
  const lockKey = `lock:barber:${barberId}:${dayKeyOfTehran(start)}`;

  return lockService.withLock(lockKey, async () => {
    const clash = await Appointment.exists({
      barberId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      start: { $lt: end },
      end: { $gt: start },
    });
    if (clash) throw AppError.conflict('این بازه زمانی قبلاً رزرو شده است', undefined, 'SLOT_TAKEN');

    const customerClash = await Appointment.exists({
      customerId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      start: { $lt: end },
      end: { $gt: start },
    });
    if (customerClash) throw AppError.conflict('شما در همین بازه زمانی نوبت فعال دیگری دارید', undefined, 'CUSTOMER_OVERLAP');

    const depositAmount = Math.round((offer.price * config.depositPercent) / 100);
    const requiresPayment = depositAmount > 0;

    return Appointment.create({
      shopId: barber.shopId,
      barberId,
      serviceId,
      customerId,
      source: APPOINTMENT_SOURCE.ONLINE,
      start,
      end,
      price: offer.price,
      durationMinutes: offer.durationMinutes,
      depositAmount,
      paymentStatus: requiresPayment ? PAYMENT_STATUS.UNPAID : PAYMENT_STATUS.PAID,
      paidAt: requiresPayment ? null : new Date(),
      status: requiresPayment ? APPOINTMENT_STATUS.PENDING_PAYMENT : APPOINTMENT_STATUS.BOOKED,
    });
  });
}

async function pay(appointment, { outcome = 'success' } = {}) {
  if (appointment.status !== APPOINTMENT_STATUS.PENDING_PAYMENT) {
    throw AppError.conflict('این نوبت در انتظار پرداخت نیست');
  }

  if (outcome === 'failure') {
    appointment.paymentStatus = PAYMENT_STATUS.FAILED;
    appointment.status = APPOINTMENT_STATUS.CANCELLED;
    await appointment.save();
    return appointment;
  }

  appointment.paymentStatus = PAYMENT_STATUS.PAID;
  appointment.paymentRef = `MOCK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  appointment.paidAt = new Date();
  appointment.status = APPOINTMENT_STATUS.BOOKED;
  await appointment.save();
  return appointment;
}

async function createWalkIn({ shopId, barberId, serviceId, customerName, customerMobile, dayKey }) {
  const { barber, offer } = await resolveBookableOffer(barberId, serviceId);
  if (String(barber.shopId) !== String(shopId)) {
    throw AppError.notFound('آرایشگر در این آرایشگاه یافت نشد');
  }

  const todayKey = dayKeyOfTehran(new Date());
  const targetDay = dayKey || todayKey;
  if (targetDay < todayKey) throw AppError.validation('نمی‌توان برای روزهای گذشته مشتری حضوری ثبت کرد');

  const { from, to } = dayRange(targetDay);
  const lockKey = `lock:barber:${barberId}:${targetDay}`;

  let customerId = null;
  if (customerMobile) {
    const { user } = await userService.findOrCreateByMobile(customerMobile);
    if (!user.name && customerName) await userService.updateName(user, customerName);
    customerId = user._id;
  }

  return lockService.withLock(lockKey, async () => {
    // Walk-in always appends to the end of this barber's queue for the day
    const activeToday = await Appointment.find({
      barberId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      start: { $gte: from, $lt: to },
    }).sort({ end: -1 }).limit(1);

    const latestEnd = activeToday[0]?.end ? new Date(activeToday[0].end) : null;
    const baseStart =
      targetDay === todayKey
        ? ceilToFiveMinutes(new Date())
        : new Date(from.getTime() + 9 * 60 * MINUTE);

    const start = latestEnd && latestEnd.getTime() > baseStart.getTime() ? latestEnd : baseStart;
    const end = new Date(start.getTime() + offer.durationMinutes * MINUTE);

    return Appointment.create({
      shopId: barber.shopId,
      barberId,
      serviceId,
      customerId,
      walkInName: customerName,
      walkInMobile: customerMobile || '',
      source: APPOINTMENT_SOURCE.WALK_IN,
      start,
      end,
      price: offer.price,
      durationMinutes: offer.durationMinutes,
      depositAmount: 0,
      paymentStatus: PAYMENT_STATUS.UNPAID,
      status: APPOINTMENT_STATUS.BOOKED,
    });
  });
}

async function reschedule(appointment, { start, serviceId, byCustomer }) {
  if (![APPOINTMENT_STATUS.PENDING_PAYMENT, APPOINTMENT_STATUS.BOOKED].includes(appointment.status)) {
    throw AppError.conflict('فقط نوبت‌های رزروشده یا در انتظار پرداخت قابل ویرایش هستند');
  }
  if (byCustomer && appointment.start.getTime() <= Date.now()) {
    throw AppError.conflict('زمان این نوبت گذشته است و قابل جابه‌جایی نیست');
  }

  const nextStart = start ?? appointment.start;
  if (start) validateStart(nextStart);

  let nextServiceId = appointment.serviceId;
  let nextPrice = appointment.price;
  let nextDuration = appointment.durationMinutes || Math.max(5, Math.round((appointment.end - appointment.start) / MINUTE));

  if (serviceId && String(serviceId) !== String(appointment.serviceId)) {
    const { offer } = await resolveBookableOffer(appointment.barberId, serviceId);
    nextServiceId = serviceId;
    nextPrice = offer.price;
    nextDuration = offer.durationMinutes;
  }

  const nextEnd = new Date(nextStart.getTime() + nextDuration * MINUTE);
  const lockKey = `lock:barber:${appointment.barberId}:${dayKeyOfTehran(nextStart)}`;

  return lockService.withLock(lockKey, async () => {
    const clash = await Appointment.exists({
      _id: { $ne: appointment._id },
      barberId: appointment.barberId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      start: { $lt: nextEnd },
      end: { $gt: nextStart },
    });
    if (clash) throw AppError.conflict('این بازه زمانی قبلاً رزرو شده است', undefined, 'SLOT_TAKEN');

    if (appointment.customerId) {
      const customerClash = await Appointment.exists({
        _id: { $ne: appointment._id },
        customerId: appointment.customerId,
        status: { $in: ACTIVE_APPOINTMENT_STATUSES },
        start: { $lt: nextEnd },
        end: { $gt: nextStart },
      });
      if (customerClash) throw AppError.conflict('مشتری در همین بازه زمانی نوبت فعال دیگری دارد', undefined, 'CUSTOMER_OVERLAP');
    }

    appointment.start = nextStart;
    appointment.end = nextEnd;
    appointment.serviceId = nextServiceId;
    appointment.price = nextPrice;
    appointment.durationMinutes = nextDuration;
    if (appointment.status === APPOINTMENT_STATUS.PENDING_PAYMENT) {
      appointment.depositAmount = Math.round((nextPrice * config.depositPercent) / 100);
    }
    return appointment.save();
  });
}

function assignQueueNumbers(appointments) {
  const counters = new Map();
  const sorted = [...appointments].sort((a, b) => new Date(a.start) - new Date(b.start));
  const map = new Map();
  for (const a of sorted) {
    if (a.status === APPOINTMENT_STATUS.CANCELLED) {
      map.set(String(a._id), null);
      continue;
    }
    const bId = String(a.barberId?._id ?? a.barberId);
    const key = `${bId}:${dayKeyOfTehran(a.start)}`;
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    map.set(String(a._id), next);
  }
  return map;
}

async function listForCustomer(customerId) {
  return Appointment.find({ customerId })
    .sort({ start: -1 })
    .populate('shopId', 'name city province')
    .populate('barberId', 'displayName')
    .populate('serviceId', 'title');
}

async function listForShop(shopId, { from, to, barberId, status, page, limit } = {}) {
  const filter = { shopId };
  if (from || to) {
    filter.start = {};
    if (from) filter.start.$gte = from;
    if (to) filter.start.$lt = to;
  }
  if (barberId) filter.barberId = barberId;
  if (status) filter.status = status;

  const isDaily = Boolean(from && to && !page);
  const sort = isDaily ? { start: 1 } : { start: -1 };

  let query = Appointment.find(filter)
    .sort(sort)
    .populate('customerId', 'name mobile')
    .populate('barberId', 'displayName')
    .populate('serviceId', 'title');

  let total;
  if (!isDaily) {
    const p = page || 1;
    const l = limit || 25;
    total = await Appointment.countDocuments(filter);
    query = query.skip((p - 1) * l).limit(l);
  }

  const items = await query;
  const queueNumbers = assignQueueNumbers(items);
  return { items, queueNumbers, total: total ?? items.length };
}

const ALLOWED_TRANSITIONS = Object.freeze({
  [APPOINTMENT_STATUS.PENDING_PAYMENT]: [APPOINTMENT_STATUS.CANCELLED],
  [APPOINTMENT_STATUS.BOOKED]: [APPOINTMENT_STATUS.IN_PROGRESS, APPOINTMENT_STATUS.COMPLETED, APPOINTMENT_STATUS.CANCELLED],
  [APPOINTMENT_STATUS.IN_PROGRESS]: [APPOINTMENT_STATUS.COMPLETED, APPOINTMENT_STATUS.CANCELLED],
  [APPOINTMENT_STATUS.COMPLETED]: [],
  [APPOINTMENT_STATUS.CANCELLED]: [],
});

async function changeStatus(appointment, status) {
  const allowed = ALLOWED_TRANSITIONS[appointment.status] ?? [];
  if (!allowed.includes(status)) {
    throw AppError.conflict('این نوبت دیگر قابل تغییر به این وضعیت نیست');
  }

  if (
    status === APPOINTMENT_STATUS.COMPLETED &&
    appointment.status === APPOINTMENT_STATUS.BOOKED &&
    appointment.start.getTime() > Date.now() + COMPLETE_EARLY_GRACE_MS
  ) {
    throw AppError.conflict('نوبتی که هنوز زمانش نرسیده را نمی‌توان مستقیماً انجام‌شده ثبت کرد؛ ابتدا خدمت را شروع کنید');
  }

  if (status === APPOINTMENT_STATUS.CANCELLED && appointment.paymentStatus === PAYMENT_STATUS.PAID) {
    appointment.paymentStatus = PAYMENT_STATUS.REFUNDED;
  }

  appointment.status = status;
  return appointment.save();
}

async function cancel(appointment, { byCustomer }) {
  if (byCustomer && appointment.start.getTime() <= Date.now()) {
    throw AppError.conflict('زمان این نوبت گذشته است و قابل لغو نیست');
  }
  return changeStatus(appointment, APPOINTMENT_STATUS.CANCELLED);
}

module.exports = {
  getOrThrow,
  create,
  pay,
  createWalkIn,
  reschedule,
  listForCustomer,
  listForShop,
  changeStatus,
  cancel,
};
