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
  LIVE_QUEUE_STATUSES,
  ACTIVE_APPOINTMENT_STATUSES,
  PAYMENT_STATUS,
  PAYMENT_METHOD,
  WALLET_TX_TYPE,
  APPOINTMENT_SOURCE,
  NOTIFICATION_TYPE,
} = require('../constants/enums');
const { dayRange, dayKeyOfTehran } = require('../helpers/dayRange');
const { isWithinWorkingSchedule, computeAvailableSlots } = require('../helpers/schedule');
const { leavesToBusyIntervals, findOverlappingLeave } = require('../helpers/barberLeave');
const {
  HOLD_STATUSES,
  assertTransition,
  activeOverlapFilter,
  isBlockingAppointment,
} = require('../helpers/appointmentFlow');
const { recalculateDayEstimates } = require('../helpers/estimates');
const { AppError } = require('../helpers/AppError');
const lockService = require('./lock');
const { serializeAppointment, withBarberSchedule } = require('./appointmentMutation');
const userService = require('./user');
const visitService = require('./visit');
const walletService = require('./wallet');
const notificationService = require('./notification');
const barberLeaveService = require('./barberLeave');

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const MAX_DAYS_AHEAD = 60;
const LEAD_TIME_MINUTES = 15;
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

function validateStart(start, { enforceLeadTime = true, now = Date.now() } = {}) {
  start.setUTCSeconds(0, 0);
  if (enforceLeadTime) {
    if (start.getTime() < now + LEAD_TIME_MINUTES * MINUTE) {
      throw AppError.validation('نوبت باید حداقل ۱۵ دقیقه بعد از زمان فعلی باشد', [
        { field: 'start', message: 'نوبت باید حداقل ۱۵ دقیقه بعد از زمان فعلی باشد' },
      ]);
    }
  } else if (start.getTime() <= now) {
    throw AppError.validation('زمان نوبت باید در آینده باشد', [
      { field: 'start', message: 'زمان نوبت باید در آینده باشد' },
    ]);
  }
  if (start.getTime() > now + MAX_DAYS_AHEAD * DAY) {
    throw AppError.validation(`حداکثر ${MAX_DAYS_AHEAD} روز جلوتر می‌شود نوبت گرفت`, [
      { field: 'start', message: `حداکثر ${MAX_DAYS_AHEAD} روز جلوتر می‌شود نوبت گرفت` },
    ]);
  }
  if (start.getTime() % (5 * MINUTE) !== 0) {
    throw AppError.validation('ساعت نوبت باید مضرب ۵ دقیقه باشد', [
      { field: 'start', message: 'ساعت نوبت باید مضرب ۵ دقیقه باشد' },
    ]);
  }
}

function assertWithinWorkingSchedule(shop, start, end) {
  const res = isWithinWorkingSchedule({ shop, start, end });
  if (!res.ok) {
    const err = AppError.validation(res.message, [
      { field: 'start', code: res.reasonCode, message: res.message },
    ]);
    err.reasonCode = res.reasonCode;
    throw err;
  }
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

async function getAvailableSlots({ shopId, barberId, serviceId, date, excludeAppointmentId, now = new Date() }) {
  const todayKey = dayKeyOfTehran(now);
  const maxDayKey = dayKeyOfTehran(new Date(new Date(now).getTime() + MAX_DAYS_AHEAD * DAY));
  if (date < todayKey) {
    throw AppError.validation('نمی‌توان برای روزهای گذشته نوبت دریافت کرد', [
      { field: 'date', message: 'تاریخ انتخاب‌شده در گذشته است' },
    ]);
  }
  if (date > maxDayKey) {
    throw AppError.validation(`حداکثر ${MAX_DAYS_AHEAD} روز جلوتر می‌شود نوبت گرفت`, [
      { field: 'date', message: `حداکثر ${MAX_DAYS_AHEAD} روز جلوتر قابل انتخاب است` },
    ]);
  }

  const { barber, shop, offer } = await resolveBookableOffer(barberId, serviceId);
  if (String(barber.shopId) !== String(shopId)) {
    throw AppError.notFound('آرایشگر در این آرایشگاه یافت نشد');
  }

  const { from, to } = dayRange(date);
  const filter = {
    barberId,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    start: { $lt: to },
    end: { $gt: from },
    ...activeOverlapFilter(now),
  };
  if (excludeAppointmentId) {
    filter._id = { $ne: excludeAppointmentId };
  }

  const [rawBusy, leaves] = await Promise.all([
    Appointment.find(filter),
    barberLeaveService.listForBarberOnDate(barberId, date),
  ]);
  const busyIntervals = [
    ...rawBusy.filter((a) => isBlockingAppointment(a, now)),
    ...leavesToBusyIntervals(leaves),
  ];

  const result = computeAvailableSlots({
    shop,
    dayKey: date,
    durationMinutes: offer.durationMinutes,
    busyIntervals,
    now,
    leadMinutes: LEAD_TIME_MINUTES,
    stepMinutes: 5,
  });

  const fullDayLeave = leaves.find((l) => l && l.isFullDay);
  if (fullDayLeave && !result.isClosed) {
    return {
      date,
      durationMinutes: offer.durationMinutes,
      isClosed: true,
      closedReason: 'آرایشگر در این تاریخ مرخصی است',
      slots: [],
    };
  }
  return result;
}

async function create({ customerId, barberId, serviceId, start, now = new Date() }) {
  const nowDate = new Date(now);
  validateStart(start, { enforceLeadTime: true, now: nowDate.getTime() });
  const { barber, shop, offer } = await resolveBookableOffer(barberId, serviceId);

  if (barber.userId && String(barber.userId) === String(customerId)) {
    throw AppError.conflict('آرایشگر نمی‌تواند از خودش نوبت بگیرد', undefined, 'SELF_BOOKING');
  }

  const end = new Date(start.getTime() + offer.durationMinutes * MINUTE);
  assertWithinWorkingSchedule(shop, start, end);

  const dayKey = dayKeyOfTehran(start);
  const leaves = await barberLeaveService.listForBarberOnDate(barberId, dayKey);
  const clashLeave = findOverlappingLeave({ leaves, start, end });
  if (clashLeave) {
    const msg = 'آرایشگر در این بازه زمانی مرخصی است';
    const err = AppError.validation(msg, [{ field: 'start', code: 'BARBER_ON_LEAVE', message: msg }]);
    err.reasonCode = 'BARBER_ON_LEAVE';
    throw err;
  }

  const lockKey = `lock:barber:${barberId}:${dayKey}`;

  return lockService.withLock(`lock:customer:${customerId}`, () => lockService.withLock(lockKey, async () => {
    const activeHold = await Appointment.exists({
      customerId,
      status: { $in: HOLD_STATUSES },
      heldUntil: { $gt: nowDate },
    });
    if (activeHold) {
      throw AppError.conflict(
        'شما یک نوبت در انتظار پرداخت دارید؛ ابتدا آن را تکمیل یا لغو کنید',
        undefined,
        'ACTIVE_HOLD_EXISTS',
      );
    }

    const clash = await Appointment.exists({
      barberId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      start: { $lt: end },
      end: { $gt: start },
      ...activeOverlapFilter(nowDate),
    });
    if (clash) throw AppError.conflict('این بازه زمانی قبلاً رزرو شده است', undefined, 'SLOT_TAKEN');

    const customerClash = await Appointment.exists({
      customerId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      start: { $lt: end },
      end: { $gt: start },
      ...activeOverlapFilter(nowDate),
    });
    if (customerClash) throw AppError.conflict('شما در همین بازه زمانی نوبت فعال دیگری دارید', undefined, 'CUSTOMER_OVERLAP');

    const depositAmount = Math.round((offer.price * config.depositPercent) / 100);
    const requiresPayment = depositAmount > 0;
    const heldUntil = requiresPayment ? new Date(nowDate.getTime() + config.holdTtlMinutes * MINUTE) : null;

    const created = await Appointment.create({
      shopId: barber.shopId,
      barberId,
      serviceId,
      customerId,
      source: APPOINTMENT_SOURCE.ONLINE,
      start,
      end,
      estimatedStart: start,
      estimatedEnd: end,
      notifiedStart: start,
      heldUntil,
      price: offer.price,
      durationMinutes: offer.durationMinutes,
      depositAmount,
      paymentStatus: requiresPayment ? PAYMENT_STATUS.UNPAID : PAYMENT_STATUS.PAID,
      paymentMethod: PAYMENT_METHOD.NONE,
      paidAt: requiresPayment ? null : nowDate,
      status: requiresPayment ? APPOINTMENT_STATUS.HELD : APPOINTMENT_STATUS.CONFIRMED,
    });

    if (typeof Appointment.find === 'function') {
      const recalc = await visitService.recalculateBarberDay(barberId, dayKey, { now: nowDate, shop });
      const match = recalc?.updates?.find((u) => String(u.appointmentId) === String(created._id));
      if (match) {
        created.estimatedStart = match.estimatedStart;
        created.estimatedEnd = match.estimatedEnd;
      }
    }

    return created;
  }));
}

async function pay(appointment, { outcome = 'success', method = PAYMENT_METHOD.GATEWAY, now = new Date() } = {}) {
  if (!HOLD_STATUSES.includes(appointment.status)) {
    throw AppError.conflict('این نوبت در انتظار پرداخت نیست');
  }

  const nowDate = new Date(now);
  if (appointment.heldUntil && new Date(appointment.heldUntil).getTime() <= nowDate.getTime()) {
    await releaseHold(appointment, { now: nowDate });
    throw AppError.conflict('مهلت ۱۰ دقیقه‌ای پرداخت این نوبت به پایان رسیده است', undefined, 'HOLD_EXPIRED');
  }

  if (method === PAYMENT_METHOD.WALLET) {
    if (outcome === 'failure') {
      throw AppError.validation('پرداخت با کیف پول حالت ناموفق آزمایشی ندارد');
    }
    const customerId = appointment.customerId?._id ?? appointment.customerId;
    if (!customerId) {
      throw AppError.conflict('پرداخت با کیف پول فقط برای کاربران ثبت‌نام‌شده ممکن است');
    }

    const depositAmount = appointment.depositAmount || 0;
    let walletDebitTx = null;
    if (depositAmount > 0) {
      const debitRes = await walletService.debit(customerId, {
        amount: depositAmount,
        type: WALLET_TX_TYPE.DEPOSIT_PAY,
        appointmentId: appointment._id,
        description: 'پرداخت بیعانه نوبت از کیف پول',
      });
      walletDebitTx = debitRes.transaction;
    }

    const updateFields = {
      status: APPOINTMENT_STATUS.CONFIRMED,
      paymentStatus: PAYMENT_STATUS.PAID,
      paymentMethod: PAYMENT_METHOD.WALLET,
      paymentRef: walletDebitTx?.ref || `WLT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      paidAt: nowDate,
      heldUntil: null,
    };

    if (typeof Appointment.findOneAndUpdate === 'function') {
      const updated = await Appointment.findOneAndUpdate(
        {
          _id: appointment._id,
          status: { $in: HOLD_STATUSES },
          $or: [{ heldUntil: null }, { heldUntil: { $gt: nowDate } }],
        },
        { $set: updateFields },
        { new: true },
      );
      if (!updated) {
        if (depositAmount > 0) {
          await walletService.credit(customerId, {
            amount: depositAmount,
            type: WALLET_TX_TYPE.DEPOSIT_REFUND,
            appointmentId: appointment._id,
            description: 'برگشت خودکار به‌دلیل انقضای هم‌زمان نگه‌داشت نوبت',
          });
        }
        appointment.status = APPOINTMENT_STATUS.EXPIRED;
        throw AppError.conflict('مهلت ۱۰ دقیقه‌ای پرداخت این نوبت به پایان رسیده است', undefined, 'HOLD_EXPIRED');
      }
      Object.assign(appointment, updateFields);
    } else {
      Object.assign(appointment, updateFields);
      await appointment.save();
    }

    if (typeof Appointment.find === 'function' && appointment.barberId && appointment.start) {
      await visitService.recalculateBarberDay(appointment.barberId, dayKeyOfTehran(appointment.start), { now: nowDate });
    }
    await notificationService.notifySafe(customerId, {
      type: NOTIFICATION_TYPE.APPOINTMENT_CONFIRMED,
      title: 'تایید قطعی نوبت',
      message: 'بیعانه نوبت شما از کیف پول پرداخت شد و نوبت تایید گردید.',
      appointmentId: appointment._id,
      shopId: appointment.shopId?._id ?? appointment.shopId ?? null,
      meta: { method: PAYMENT_METHOD.WALLET, depositAmount },
    });
    return appointment;
  }

  const paymentRef = outcome === 'failure' ? '' : `MOCK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const updateFields =
    outcome === 'failure'
      ? {
          status: APPOINTMENT_STATUS.EXPIRED,
          paymentStatus: PAYMENT_STATUS.FAILED,
          heldUntil: null,
        }
      : {
          status: APPOINTMENT_STATUS.CONFIRMED,
          paymentStatus: PAYMENT_STATUS.PAID,
          paymentMethod: PAYMENT_METHOD.GATEWAY,
          paymentRef,
          paidAt: nowDate,
          heldUntil: null,
        };

  if (typeof Appointment.findOneAndUpdate === 'function') {
    const updated = await Appointment.findOneAndUpdate(
      {
        _id: appointment._id,
        status: { $in: HOLD_STATUSES },
        $or: [{ heldUntil: null }, { heldUntil: { $gt: nowDate } }],
      },
      { $set: updateFields },
      { new: true },
    );
    if (!updated) {
      appointment.status = APPOINTMENT_STATUS.EXPIRED;
      throw AppError.conflict('مهلت ۱۰ دقیقه‌ای پرداخت این نوبت به پایان رسیده است', undefined, 'HOLD_EXPIRED');
    }
    Object.assign(appointment, updateFields);
  } else {
    Object.assign(appointment, updateFields);
    await appointment.save();
  }

  if (typeof Appointment.find === 'function' && appointment.barberId && appointment.start) {
    await visitService.recalculateBarberDay(appointment.barberId, dayKeyOfTehran(appointment.start), { now: nowDate });
  }

  if (outcome === 'success') {
    const customerId = appointment.customerId?._id ?? appointment.customerId;
    if (customerId) {
      await notificationService.notifySafe(customerId, {
        type: NOTIFICATION_TYPE.APPOINTMENT_CONFIRMED,
        title: 'تایید قطعی نوبت',
        message: 'پرداخت بیعانه نوبت شما با موفقیت انجام شد و نوبت تایید گردید.',
        appointmentId: appointment._id,
        shopId: appointment.shopId?._id ?? appointment.shopId ?? null,
        meta: { method: PAYMENT_METHOD.GATEWAY, depositAmount: appointment.depositAmount || 0 },
      });
    }
  }

  return appointment;
}

async function releaseHold(appointment, { now = new Date() } = {}) {
  if (!HOLD_STATUSES.includes(appointment.status)) {
    throw AppError.conflict('فقط نوبت‌های در انتظار پرداخت قابل آزادسازی هستند');
  }
  appointment.status = APPOINTMENT_STATUS.EXPIRED;
  appointment.heldUntil = null;
  await appointment.save();

  if (typeof Appointment.find === 'function' && appointment.barberId && appointment.start) {
    await visitService.recalculateBarberDay(appointment.barberId, dayKeyOfTehran(appointment.start), { now });
  }

  return appointment;
}

async function createWalkIn({ shopId, barberId, serviceId, customerName, customerMobile, dayKey, now = new Date() }) {
  const { barber, shop, offer } = await resolveBookableOffer(barberId, serviceId);
  if (String(barber.shopId) !== String(shopId)) {
    throw AppError.notFound('آرایشگر در این آرایشگاه یافت نشد');
  }

  const nowDate = new Date(now);
  const todayKey = dayKeyOfTehran(nowDate);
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

  const withCustomer = (fn) => customerId ? lockService.withLock(`lock:customer:${customerId}`, fn) : fn();
  return withCustomer(() => lockService.withLock(lockKey, async () => {
    // Walk-in always appends to the end of this barber's queue for the day
    const activeToday = await Appointment.find({
      barberId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      start: { $gte: from, $lt: to },
      ...activeOverlapFilter(nowDate),
    });

    const blockingToday = activeToday.filter((a) => isBlockingAppointment(a, nowDate));
    let latestEnd = null;
    for (const a of blockingToday) {
      const candidateEnd = new Date(a.estimatedEnd || a.end);
      if (!latestEnd || candidateEnd.getTime() > latestEnd.getTime()) {
        latestEnd = candidateEnd;
      }
    }

    const baseStart =
      targetDay === todayKey
        ? ceilToFiveMinutes(nowDate)
        : new Date(from.getTime() + 9 * 60 * MINUTE);

    const start = latestEnd && latestEnd.getTime() > baseStart.getTime() ? latestEnd : baseStart;
    const end = new Date(start.getTime() + offer.durationMinutes * MINUTE);
    if (dayKeyOfTehran(start) !== targetDay) {
      throw AppError.validation('ظرفیت صف این روز تکمیل شده است');
    }
    const leaves = await barberLeaveService.listForBarberOnDate(barberId, targetDay);
    if (findOverlappingLeave({ leaves, start, end })) {
      const err = AppError.validation('آرایشگر در این بازه زمانی مرخصی است');
      err.reasonCode = 'BARBER_ON_LEAVE';
      throw err;
    }
    if (customerId) {
      const customerClash = await Appointment.exists({
        customerId, start: { $lt: end }, end: { $gt: start }, ...activeOverlapFilter(nowDate),
      });
      if (customerClash) throw AppError.conflict('مشتری در همین بازه زمانی نوبت فعال دیگری دارد', undefined, 'CUSTOMER_OVERLAP');
    }

    const created = await Appointment.create({
      shopId: barber.shopId,
      barberId,
      serviceId,
      customerId,
      walkInName: customerName,
      walkInMobile: customerMobile || '',
      source: APPOINTMENT_SOURCE.WALK_IN,
      start,
      end,
      estimatedStart: start,
      estimatedEnd: end,
      arrivedAt: nowDate,
      price: offer.price,
      durationMinutes: offer.durationMinutes,
      depositAmount: 0,
      paymentStatus: PAYMENT_STATUS.UNPAID,
      status: APPOINTMENT_STATUS.ARRIVED,
    });

    await visitService.recalculateBarberDay(barberId, targetDay, { now: nowDate, shop });
    return created;
  }));
}

async function reschedule(appointment, { start, serviceId, byCustomer, now = new Date() }) {
  const allowedStatuses = [
    APPOINTMENT_STATUS.HELD,
    APPOINTMENT_STATUS.PENDING_PAYMENT,
    APPOINTMENT_STATUS.CONFIRMED,
    APPOINTMENT_STATUS.BOOKED,
  ];
  if (!allowedStatuses.includes(appointment.status)) {
    throw AppError.conflict('فقط نوبت‌های رزروشده یا در انتظار پرداخت قابل ویرایش هستند');
  }
  const nowDate = new Date(now);
  if (HOLD_STATUSES.includes(appointment.status) && appointment.heldUntil && new Date(appointment.heldUntil) <= nowDate) {
    throw AppError.conflict('مهلت پرداخت نوبت به پایان رسیده است', undefined, 'HOLD_EXPIRED');
  }
  if (byCustomer && appointment.start.getTime() <= nowDate.getTime()) {
    throw AppError.conflict('زمان این نوبت گذشته است و قابل جابه‌جایی نیست');
  }

  const prevDayKey = dayKeyOfTehran(appointment.start);
  const nextStart = start ?? appointment.start;
  if (start) validateStart(nextStart, { enforceLeadTime: Boolean(byCustomer), now: nowDate.getTime() });

  let nextServiceId = appointment.serviceId;
  let nextPrice = appointment.price;
  let nextDuration = appointment.durationMinutes || Math.max(5, Math.round((appointment.end - appointment.start) / MINUTE));
  let shop = null;

  if (serviceId && String(serviceId) !== String(appointment.serviceId)) {
    const resolved = await resolveBookableOffer(appointment.barberId, serviceId);
    shop = resolved.shop;
    nextServiceId = serviceId;
    nextPrice = resolved.offer.price;
    nextDuration = resolved.offer.durationMinutes;
  } else {
    const shopId = appointment.shopId ?? (await Barber.findOne({ _id: appointment.barberId, isActive: true }))?.shopId;
    if (shopId) {
      shop = await Shop.findOne({ _id: shopId, isActive: true });
      if (!shop) throw AppError.notFound('آرایشگاه یافت نشد');
    }
  }

  const nextEnd = new Date(nextStart.getTime() + nextDuration * MINUTE);
  assertWithinWorkingSchedule(shop, nextStart, nextEnd);

  const nextDayKey = dayKeyOfTehran(nextStart);
  const leaves = await barberLeaveService.listForBarberOnDate(appointment.barberId, nextDayKey);
  const clashLeave = findOverlappingLeave({ leaves, start: nextStart, end: nextEnd });
  if (clashLeave) {
    const msg = 'آرایشگر در این بازه زمانی مرخصی است';
    const err = AppError.validation(msg, [{ field: 'start', code: 'BARBER_ON_LEAVE', message: msg }]);
    err.reasonCode = 'BARBER_ON_LEAVE';
    throw err;
  }

  const days = [...new Set([prevDayKey, nextDayKey])].sort();
  const withDays = (index, fn) => index === days.length ? fn() : lockService.withLock(
    `lock:barber:${appointment.barberId}:${days[index]}`, () => withDays(index + 1, fn),
  );
  const withCustomer = (fn) => appointment.customerId
    ? lockService.withLock(`lock:customer:${appointment.customerId}`, fn) : fn();
  return withCustomer(() => withDays(0, async () => {
    const clash = await Appointment.exists({
      _id: { $ne: appointment._id },
      barberId: appointment.barberId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      start: { $lt: nextEnd },
      end: { $gt: nextStart },
      ...activeOverlapFilter(nowDate),
    });
    if (clash) throw AppError.conflict('این بازه زمانی قبلاً رزرو شده است', undefined, 'SLOT_TAKEN');

    if (appointment.customerId) {
      const customerClash = await Appointment.exists({
        _id: { $ne: appointment._id },
        customerId: appointment.customerId,
        status: { $in: ACTIVE_APPOINTMENT_STATUSES },
        start: { $lt: nextEnd },
        end: { $gt: nextStart },
        ...activeOverlapFilter(nowDate),
      });
      if (customerClash) throw AppError.conflict('مشتری در همین بازه زمانی نوبت فعال دیگری دارید', undefined, 'CUSTOMER_OVERLAP');
    }

    appointment.start = nextStart;
    appointment.end = nextEnd;
    appointment.estimatedStart = nextStart;
    appointment.estimatedEnd = nextEnd;
    appointment.notifiedStart = nextStart;
    appointment.serviceId = nextServiceId;
    appointment.price = nextPrice;
    appointment.durationMinutes = nextDuration;
    if (HOLD_STATUSES.includes(appointment.status)) {
      appointment.depositAmount = Math.round((nextPrice * config.depositPercent) / 100);
    }
    const saved = await appointment.save();

    if (typeof Appointment.find === 'function') {
      await visitService.recalculateBarberDay(appointment.barberId, nextDayKey, { now: nowDate, shop });
      if (prevDayKey !== nextDayKey) {
        await visitService.recalculateBarberDay(appointment.barberId, prevDayKey, { now: nowDate, shop });
      }
    }

    return saved;
  }));
}

function assignQueueNumbers(appointments) {
  const skipped = new Set([
    APPOINTMENT_STATUS.CANCELLED,
    APPOINTMENT_STATUS.EXPIRED,
    APPOINTMENT_STATUS.NO_SHOW,
  ]);
  const counters = new Map();
  const sorted = [...appointments].sort((a, b) => new Date(a.start) - new Date(b.start));
  const map = new Map();
  for (const a of sorted) {
    if (skipped.has(a.status)) {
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

  let closingTime = null;
  let overtimeWarning = false;
  if (isDaily && from) {
    const dayKey = dayKeyOfTehran(from);
    const shop = typeof Shop.findById === 'function' ? await Shop.findById(shopId) : await Shop.findOne({ _id: shopId });
    const closing = visitService.closingEndForDay(shop, dayKey);
    closingTime = closing.closingTime;
    const { overtimeAppointments } = recalculateDayEstimates({
      appointments: items,
      shopCloseEnd: closing.shopCloseEnd,
      notifyThresholdMinutes: config.delayNotifyThresholdMinutes,
    });
    overtimeWarning = overtimeAppointments.length > 0;
  }

  return {
    items,
    queueNumbers,
    total: total ?? items.length,
    closingTime,
    overtimeWarning,
  };
}

async function changeStatus(appointment, status) {
  assertTransition(appointment.status, status);

  if (
    status === APPOINTMENT_STATUS.COMPLETED &&
    [APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED].includes(appointment.status) &&
    appointment.start.getTime() > Date.now() + COMPLETE_EARLY_GRACE_MS
  ) {
    throw AppError.conflict('نوبتی که هنوز زمانش نرسیده را نمی‌توان مستقیماً انجام‌شده ثبت کرد؛ ابتدا خدمت را شروع کنید');
  }

  if (status === APPOINTMENT_STATUS.CANCELLED && appointment.paymentStatus === PAYMENT_STATUS.PAID) {
    appointment.paymentStatus = PAYMENT_STATUS.REFUNDED;
  }

  if (status === APPOINTMENT_STATUS.ARRIVED && !appointment.arrivedAt) {
    appointment.arrivedAt = new Date();
  }
  if (status === APPOINTMENT_STATUS.IN_PROGRESS && !appointment.startedAt) {
    if (!appointment.arrivedAt) appointment.arrivedAt = new Date();
    appointment.startedAt = new Date();
  }
  if (status === APPOINTMENT_STATUS.COMPLETED && !appointment.finishedAt) {
    appointment.finishedAt = new Date();
    if (appointment.finalPrice == null) appointment.finalPrice = appointment.price;
    if (appointment.paidInPerson == null) {
      const depositPaid = appointment.paymentStatus === PAYMENT_STATUS.PAID ? appointment.depositAmount || 0 : 0;
      appointment.paidInPerson = Math.max(0, appointment.finalPrice - depositPaid);
    }
  }

  appointment.status = status;
  if (status === APPOINTMENT_STATUS.CANCELLED || status === APPOINTMENT_STATUS.EXPIRED) {
    appointment.heldUntil = null;
    appointment.noShowHold = false;
  }
  const saved = await appointment.save();

  if (typeof Appointment.find === 'function' && appointment.barberId && appointment.start) {
    await visitService.recalculateBarberDay(appointment.barberId, dayKeyOfTehran(appointment.start));
  }

  return saved;
}

async function cancel(appointment, { byCustomer }) {
  if (byCustomer && appointment.start.getTime() <= Date.now()) {
    throw AppError.conflict('زمان این نوبت گذشته است و قابل لغو نیست');
  }
  return changeStatus(appointment, APPOINTMENT_STATUS.CANCELLED);
}

module.exports = {
  activeOverlapFilter,
  isBlockingAppointment,
  getOrThrow,
  getAvailableSlots,
  create: (input) => withBarberSchedule(input.barberId, () => create(input)),
  pay: serializeAppointment(pay, { dayLock: true }),
  releaseHold: serializeAppointment(releaseHold, { dayLock: true }),
  createWalkIn: (input) => withBarberSchedule(input.barberId, () => createWalkIn(input)),
  reschedule: (appointment, options) => withBarberSchedule(appointment.barberId, () => serializeAppointment(reschedule)(appointment, options)),
  listForCustomer,
  listForShop,
  changeStatus: serializeAppointment(changeStatus, { dayLock: true }),
  cancel: serializeAppointment(cancel, { dayLock: true }),
};
