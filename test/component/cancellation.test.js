'use strict';

const assert = require('node:assert/strict');
const { isolateModules, createFakeRedis } = require('../helpers/fakes');
const { dayKeyOfTehran } = require('../../src/helpers/dayRange');
const {
  defaultWorkingHours,
  tehranWeekdayKey,
  dateTimeFromTehran,
} = require('../../src/helpers/schedule');

const DAY_MS = 24 * 3600 * 1000;
const HOUR_MS = 3600 * 1000;

function openDayKeyAhead(minDaysAhead = 2) {
  for (let d = minDaysAhead; d <= minDaysAhead + 10; d += 1) {
    const key = dayKeyOfTehran(new Date(Date.now() + d * DAY_MS));
    if (tehranWeekdayKey(key) !== 'fri') return key;
  }
  throw new Error('no open day found');
}

function getNested(obj, path) {
  return path.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function matchesFilter(doc, filter = {}) {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$and') {
      if (!v.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (k === '$or') {
      if (!v.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const val = getNested(doc, k);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('$in' in v && !v.$in.includes(val)) return false;
      if ('$ne' in v && val === v.$ne) return false;
      if ('$gt' in v && !(val > v.$gt)) return false;
      if ('$gte' in v && !(val >= v.$gte)) return false;
      if ('$lt' in v && !(val < v.$lt)) return false;
      if ('$lte' in v && !(val <= v.$lte)) return false;
    } else if (val !== v) {
      return false;
    }
  }
  return true;
}

describe('سرویس لغو نوبت، درخواست لغو دوطرفه و لغو اضطراری (فاز ۳C)', () => {
  let restore;
  let cancellationService;
  let markNoShowsOnce;
  let appointmentController;
  const appointments = [];
  const auditLogs = [];
  let shopState;

  function makeAppt(overrides = {}) {
    const start = overrides.start || dateTimeFromTehran(openDayKeyAhead(2), 10 * 60);
    const durationMinutes = overrides.durationMinutes ?? 30;
    const end = overrides.end || new Date(start.getTime() + durationMinutes * 60 * 1000);
    const row = {
      _id: overrides._id || `507f1f77bcf86cd7994390${String(appointments.length + 11).padStart(2, '0')}`,
      shopId: '507f1f77bcf86cd799439001',
      barberId: '507f1f77bcf86cd799439002',
      customerId: '507f1f77bcf86cd799439003',
      serviceId: '507f1f77bcf86cd799439004',
      start,
      end,
      estimatedStart: overrides.estimatedStart || start,
      estimatedEnd: overrides.estimatedEnd || end,
      notifiedStart: overrides.notifiedStart || start,
      heldUntil: null,
      arrivedAt: null,
      startedAt: null,
      finishedAt: null,
      noShowHold: false,
      price: 100000,
      durationMinutes,
      depositAmount: 15000,
      paymentStatus: 'paid',
      status: 'confirmed',
      source: 'online',
      cancelRequest: null,
      cancellation: null,
      ...overrides,
      save: async function save() {
        return this;
      },
    };
    appointments.push(row);
    return row;
  }

  before(() => {
    const redis = createFakeRedis();
    shopState = {
      _id: '507f1f77bcf86cd799439001',
      isActive: true,
      workingHours: defaultWorkingHours(),
      holidays: [],
      priceVisibility: 'loggedInOnly',
    };

    const fakeAppointmentModel = {
      find: (filter = {}) => {
        const res = appointments.filter((a) => matchesFilter(a, filter));
        const p = Promise.resolve(res);
        p.sort = (spec = {}) => {
          const [[field, dir]] = Object.entries(spec);
          return Promise.resolve(
            [...res].sort((a, b) => (a[field] > b[field] ? dir : a[field] < b[field] ? -dir : 0)),
          );
        };
        return p;
      },
      findOne: async (filter = {}) => appointments.find((a) => matchesFilter(a, filter)) ?? null,
      findById: async (id) => appointments.find((a) => String(a._id) === String(id)) ?? null,
      exists: async (filter = {}) => {
        const found = appointments.find((a) => matchesFilter(a, filter));
        return found ? { _id: found._id } : null;
      },
    };

    restore = isolateModules({
      'db/redis.js': { redis },
      'models/Appointment.js': fakeAppointmentModel,
      'models/Barber.js': {
        findOne: async ({ _id }) =>
          String(_id) === '507f1f77bcf86cd799439002'
            ? { _id: '507f1f77bcf86cd799439002', shopId: '507f1f77bcf86cd799439001', isActive: true }
            : null,
      },
      'models/Shop.js': {
        findById: async (id) => (String(id) === shopState._id ? shopState : null),
        findOne: async ({ _id }) => (String(_id) === shopState._id ? shopState : null),
      },
      'models/AuditLog.js': {
        create: async (doc) => {
          auditLogs.push(doc);
          return doc;
        },
      },
    });

    cancellationService = require('../../src/services/cancellation');
    ({ markNoShowsOnce } = require('../../src/jobs/markNoShows'));
    appointmentController = require('../../src/controllers/appointment');
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    appointments.length = 0;
    auditLogs.length = 0;
  });

  it('لغو مشتری بیش از ۲ ساعت قبل از نوبت: بیعانه به‌طور کامل بازگشت داده می‌شود', async () => {
    const start = dateTimeFromTehran(openDayKeyAhead(2), 14 * 60);
    const now = new Date(start.getTime() - 3 * HOUR_MS);
    const appt = makeAppt({ start, depositAmount: 15000, paymentStatus: 'paid' });

    const preview = cancellationService.evaluateCustomerCancel(appt, now);
    assert.equal(preview.allowed, true);
    assert.equal(preview.isFreeWindow, true);
    assert.equal(preview.willRefundDeposit, true);
    assert.equal(preview.refundAmount, 15000);

    const res = await cancellationService.cancelByCustomer(appt, { reason: 'تغییر برنامه', now });
    assert.equal(res.depositRefunded, true);
    assert.equal(res.refundAmount, 15000);
    assert.equal(appt.status, 'cancelled');
    assert.equal(appt.paymentStatus, 'refunded');
    assert.equal(appt.cancellation.by, 'customer');
    assert.equal(appt.cancellation.depositRefunded, true);
    assert.equal(appt.cancellation.refundAmount, 15000);
  });

  it('لغو مشتری کمتر یا مساوی ۲ ساعت قبل از نوبت: بدون بازگشت بیعانه (paymentStatus=paid باقی می‌ماند)', async () => {
    const start = dateTimeFromTehran(openDayKeyAhead(2), 14 * 60);
    const now = new Date(start.getTime() - 90 * 60 * 1000); // 1.5h before
    const appt = makeAppt({ start, depositAmount: 15000, paymentStatus: 'paid' });

    const preview = cancellationService.evaluateCustomerCancel(appt, now);
    assert.equal(preview.allowed, true);
    assert.equal(preview.isFreeWindow, false);
    assert.equal(preview.willRefundDeposit, false);
    assert.equal(preview.refundAmount, 0);

    const res = await cancellationService.cancelByCustomer(appt, { now });
    assert.equal(res.depositRefunded, false);
    assert.equal(res.refundAmount, 0);
    assert.equal(appt.status, 'cancelled');
    assert.equal(appt.paymentStatus, 'paid');
    assert.equal(appt.cancellation.depositRefunded, false);
  });

  it('لغو توسط مشتری بعد از شروع زمان نوبت یا در وضعیت inProgress با ۴۰۹ رد می‌شود', async () => {
    const start = dateTimeFromTehran(openDayKeyAhead(2), 14 * 60);
    const pastAppt = makeAppt({ start });
    await assert.rejects(
      cancellationService.cancelByCustomer(pastAppt, { now: new Date(start.getTime() + 60_000) }),
      (e) => e.statusCode === 409,
    );

    const inProg = makeAppt({ start, status: 'inProgress' });
    await assert.rejects(
      cancellationService.cancelByCustomer(inProg, { now: new Date(start.getTime() - HOUR_MS) }),
      (e) => e.statusCode === 409,
    );
  });

  it('درخواست لغو آرایشگاه: ثبت pending، رد مشتری نوبت را زنده نگه می‌دارد، تایید مشتری حتی داخل بازه ۲ ساعته بیعانه را کامل برمی‌گرداند', async () => {
    const start = dateTimeFromTehran(openDayKeyAhead(2), 14 * 60);
    const now = new Date(start.getTime() - 30 * 60 * 1000); // only 30 min before start
    const appt = makeAppt({ start, depositAmount: 20000, paymentStatus: 'paid' });

    const reqRes = await cancellationService.requestCancelByShop(appt, {
      actorUserId: '507f1f77bcf86cd799439099',
      reason: 'مشکل فنی در دستگاه',
      now,
    });
    assert.equal(reqRes.immediate, false);
    assert.equal(appt.cancelRequest.status, 'pending');

    // Duplicate pending request is rejected with 409
    await assert.rejects(
      cancellationService.requestCancelByShop(appt, {
        actorUserId: '507f1f77bcf86cd799439099',
        reason: 'تکرار درخواست',
        now,
      }),
      (e) => e.statusCode === 409,
    );

    // Auto no-show must NEVER mark an appointment with pending cancelRequest
    const afterGrace = new Date(start.getTime() + 10 * 60 * 1000);
    const nsRes = await markNoShowsOnce({ now: afterGrace, graceMinutes: 5 });
    assert.equal(nsRes.markedCount, 0);
    assert.equal(appt.status, 'confirmed');

    // Customer rejects -> booking remains confirmed
    const rejRes = await cancellationService.respondCancelRequest(appt, {
      actorUserId: appt.customerId,
      decision: 'reject',
      now,
    });
    assert.equal(rejRes.cancelled, false);
    assert.equal(appt.status, 'confirmed');
    assert.equal(appt.cancelRequest.status, 'rejected');

    // Shop sends a new request and customer accepts -> full refund even inside 2-hour window
    await cancellationService.requestCancelByShop(appt, {
      actorUserId: '507f1f77bcf86cd799439099',
      reason: 'تعطیلی اضطراری برق',
      now,
    });
    const accRes = await cancellationService.respondCancelRequest(appt, {
      actorUserId: appt.customerId,
      decision: 'accept',
      now,
    });
    assert.equal(accRes.cancelled, true);
    assert.equal(accRes.depositRefunded, true);
    assert.equal(accRes.refundAmount, 20000);
    assert.equal(appt.status, 'cancelled');
    assert.equal(appt.paymentStatus, 'refunded');
    assert.equal(appt.cancellation.by, 'shopRequest');
    assert.equal(appt.cancelRequest.status, 'accepted');
  });

  it('درخواست لغو برای مشتری حضوری بدون حساب کاربری (walkIn) بلافاصله نوبت را لغو می‌کند', async () => {
    const start = dateTimeFromTehran(openDayKeyAhead(2), 11 * 60);
    const walkIn = makeAppt({
      start,
      source: 'walkIn',
      customerId: null,
      walkInName: 'علی رضایی',
      depositAmount: 0,
      paymentStatus: 'unpaid',
      status: 'arrived',
    });

    const res = await cancellationService.requestCancelByShop(walkIn, {
      actorUserId: '507f1f77bcf86cd799439099',
      reason: 'انصراف مشتری حضوری',
    });
    assert.equal(res.immediate, true);
    assert.equal(walkIn.status, 'cancelled');
    assert.equal(walkIn.cancellation.by, 'shopEmergency');
    assert.equal(walkIn.cancellation.depositRefunded, false);
  });

  it('withdrawCancelRequest درخواست لغو در حال انتظار را پس می‌گیرد', async () => {
    const start = dateTimeFromTehran(openDayKeyAhead(2), 11 * 60);
    const appt = makeAppt({ start });
    await cancellationService.requestCancelByShop(appt, {
      actorUserId: '507f1f77bcf86cd799439099',
      reason: 'تاخیر آرایشگر',
    });
    assert.equal(appt.cancelRequest.status, 'pending');

    await cancellationService.withdrawCancelRequest(appt);
    assert.equal(appt.cancelRequest.status, 'withdrawn');
    assert.ok(appt.cancelRequest.respondedAt instanceof Date);
  });

  it('emergencyCancel دلیل حداقل ۵ کاراکتری می‌خواهد، بیعانه را کامل برمی‌گرداند و تخمین صف روز را بازمحاسبه می‌کند', async () => {
    const dayKey = openDayKeyAhead(2);
    const t1000 = dateTimeFromTehran(dayKey, 10 * 60);
    const t1030 = dateTimeFromTehran(dayKey, 10 * 60 + 30);

    const a1 = makeAppt({
      start: t1000,
      end: t1030,
      status: 'inProgress',
      startedAt: t1000,
      estimatedStart: t1000,
      estimatedEnd: new Date(t1030.getTime() + 15 * 60 * 1000),
      depositAmount: 25000,
      paymentStatus: 'paid',
    });
    const a2 = makeAppt({
      start: t1030,
      end: new Date(t1030.getTime() + 30 * 60 * 1000),
      status: 'arrived',
      estimatedStart: new Date(t1030.getTime() + 15 * 60 * 1000),
      estimatedEnd: new Date(t1030.getTime() + 45 * 60 * 1000),
    });

    // Reason too short (< 5 chars) -> 422
    await assert.rejects(
      cancellationService.emergencyCancel(a1, { actorRole: ['shopOwner'], reason: 'کم' }),
      (e) => e.statusCode === 422,
    );

    const res = await cancellationService.emergencyCancel(a1, {
      actorRole: ['shopOwner'],
      reason: 'قطعی ناگهانی آب و برق آرایشگاه',
      now: new Date(t1000.getTime() + 10 * 60 * 1000),
    });
    assert.equal(res.depositRefunded, true);
    assert.equal(res.refundAmount, 25000);
    assert.equal(a1.status, 'cancelled');
    assert.equal(a1.paymentStatus, 'refunded');
    assert.equal(a1.cancellation.by, 'shopEmergency');

    // Recalculated estimate for a2 resets back to booked start 10:30
    assert.equal(a2.estimatedStart.getTime(), t1030.getTime());
  });

  it('لغو یک‌طرفه توسط کارکنان روی نوبت آنلاین از مسیر PATCH /cancel با ۴۰۹ USE_CANCEL_REQUEST رد می‌شود', async () => {
    const start = dateTimeFromTehran(openDayKeyAhead(2), 14 * 60);
    const appt = makeAppt({ start, source: 'online' });

    const req = {
      params: { id: appt._id },
      auth: { userId: '507f1f77bcf86cd799439099', shopId: appt.shopId, roles: ['shopOwner'] },
      body: {},
      audit: async () => {},
    };
    const res = { json: () => {} };

    await assert.rejects(
      appointmentController.cancel(req, res),
      (e) => e.statusCode === 409 && e.code === 'USE_CANCEL_REQUEST',
    );
  });
});
