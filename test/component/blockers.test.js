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
    const rawVal = getNested(doc, k);
    const val = rawVal && typeof rawVal === 'object' && '_id' in rawVal ? rawVal._id : rawVal;
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('$in' in v && !v.$in.includes(val)) return false;
      if ('$ne' in v && val === v.$ne) return false;
      if ('$gt' in v && !(val > v.$gt)) return false;
      if ('$gte' in v && !(val >= v.$gte)) return false;
      if ('$lt' in v && !(val < v.$lt)) return false;
      if ('$lte' in v && !(val <= v.$lte)) return false;
    } else if (String(val) !== String(v)) {
      return false;
    }
  }
  return true;
}

describe('مسدودکننده‌های تغییرات مدیریتی و لغو یکجای اضطراری (blockers - فاز ۳C)', () => {
  let restore;
  let shopService;
  let barberService;
  let offerService;
  const appointments = [];
  let shopDoc;
  let barberDoc;
  let offerDoc;

  function makeQuery(list) {
    let items = [...list];
    const q = {
      sort: (spec = {}) => {
        const [[field, dir]] = Object.entries(spec);
        items.sort((a, b) => (a[field] > b[field] ? dir : a[field] < b[field] ? -dir : 0));
        return q;
      },
      populate: () => q,
      then: (resolve, reject) => Promise.resolve(items).then(resolve, reject),
    };
    return q;
  }

  function makeAppt(overrides = {}) {
    const dayKey = overrides.dayKey || openDayKeyAhead(3);
    const start = overrides.start || dateTimeFromTehran(dayKey, 18 * 60);
    const durationMinutes = overrides.durationMinutes ?? 30;
    const end = overrides.end || new Date(start.getTime() + durationMinutes * 60 * 1000);
    const row = {
      _id: overrides._id || `appt_${appointments.length + 1}`,
      shopId: 'shop1',
      barberId: { _id: 'barber1', displayName: 'رضا آرایشگر' },
      serviceId: { _id: 'svc1', title: 'اصلاح سر' },
      customerId: { _id: 'cust1', name: 'مشتری تست', mobile: '09121112233' },
      start,
      end,
      estimatedStart: start,
      estimatedEnd: end,
      notifiedStart: start,
      heldUntil: null,
      noShowHold: false,
      price: 120000,
      durationMinutes,
      depositAmount: 18000,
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
    restore = isolateModules({
      'db/redis.js': { redis },
      'models/Appointment.js': {
        find: (filter = {}) => makeQuery(appointments.filter((a) => matchesFilter(a, filter))),
        updateOne: async () => ({ modifiedCount: 1 }),
      },
      'models/Shop.js': {
        findById: async (id) => (id === 'shop1' ? shopDoc : null),
        findOne: async ({ _id }) => (_id === 'shop1' ? shopDoc : null),
      },
      'models/Barber.js': {
        findOne: async ({ _id }) => (_id === 'barber1' ? barberDoc : null),
        updateMany: async () => ({ modifiedCount: 1 }),
      },
      'models/BarberService.js': {
        findOne: async ({ barberId, serviceId }) =>
          barberId === 'barber1' && serviceId === 'svc1' ? offerDoc : null,
        findOneAndUpdate: async ({ barberId, serviceId }, update) => {
          if (barberId === 'barber1' && serviceId === 'svc1') {
            Object.assign(offerDoc, update);
            return offerDoc;
          }
          return null;
        },
      },
      'models/Service.js': {
        findById: async (id) => (id === 'svc1' ? { _id: 'svc1', title: 'اصلاح سر', isActive: true } : null),
      },
    });

    shopService = require('../../src/services/shop');
    barberService = require('../../src/services/barber');
    offerService = require('../../src/services/barberService');
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    appointments.length = 0;
    shopDoc = {
      _id: 'shop1',
      name: 'آرایشگاه تست',
      isActive: true,
      workingHours: defaultWorkingHours(),
      holidays: [],
      priceVisibility: 'loggedInOnly',
      toObject() {
        return {
          _id: this._id,
          name: this.name,
          isActive: this.isActive,
          workingHours: this.workingHours,
          holidays: this.holidays,
          priceVisibility: this.priceVisibility,
        };
      },
      save: async function save() {
        return this;
      },
    };
    barberDoc = {
      _id: 'barber1',
      shopId: 'shop1',
      displayName: 'رضا آرایشگر',
      isOwner: false,
      isActive: true,
      save: async function save() {
        return this;
      },
    };
    offerDoc = {
      _id: 'offer1',
      shopId: 'shop1',
      barberId: 'barber1',
      serviceId: 'svc1',
      price: 120000,
      durationMinutes: 30,
      isActive: true,
    };
  });

  it('تغییر ساعت کاری در تضاد با نوبت آینده با ۴۰۹ HAS_UPCOMING_APPOINTMENTS مسدود می‌شود و با forceCancel + cancelReason لغو و اعمال می‌شود', async () => {
    const dayKey = openDayKeyAhead(3);
    const weekday = tehranWeekdayKey(dayKey);
    const appt = makeAppt({ dayKey, start: dateTimeFromTehran(dayKey, 18 * 60) });

    // Shorten closing hour on that weekday from 21:00 to 17:00
    const nextWorkingHours = defaultWorkingHours().map((entry) =>
      entry.day === weekday ? { ...entry, intervals: [{ start: '09:00', end: '17:00' }] } : entry,
    );

    await assert.rejects(
      shopService.update(shopDoc, { workingHours: nextWorkingHours }),
      (e) =>
        e.statusCode === 409 &&
        e.code === 'HAS_UPCOMING_APPOINTMENTS' &&
        e.details.count === 1 &&
        e.details.dates.includes(dayKey) &&
        e.details.appointments.length === 1 &&
        e.details.appointments[0].barberName === 'رضا آرایشگر' &&
        e.details.appointments[0].serviceTitle === 'اصلاح سر',
    );

    // forceCancel without cancelReason -> 422
    await assert.rejects(
      shopService.update(shopDoc, { workingHours: nextWorkingHours }, { forceCancel: true }),
      (e) => e.statusCode === 422,
    );

    // forceCancel with valid cancelReason -> refunds deposit and saves new workingHours
    const res = await shopService.update(
      shopDoc,
      { workingHours: nextWorkingHours },
      { forceCancel: true, cancelReason: 'تغییر برنامه کاری آرایشگاه', actorRole: ['shopOwner'] },
    );
    assert.equal(res.cancelledAppointments, 1);
    assert.equal(res.refundedCount, 1);
    assert.equal(res.totalRefundAmount, 18000);
    assert.equal(appt.status, 'cancelled');
    assert.equal(appt.paymentStatus, 'refunded');
    assert.equal(appt.cancellation.by, 'shopEmergency');
    assert.equal(
      shopDoc.workingHours.find((d) => d.day === weekday).intervals[0].end,
      '17:00',
    );
  });

  it('افزودن روز تعطیل در تضاد با نوبت آینده با ۴۰۹ مسدود می‌شود و با forceCancel + cancelReason اعمال می‌شود', async () => {
    const dayKey = openDayKeyAhead(4);
    const appt = makeAppt({ dayKey, start: dateTimeFromTehran(dayKey, 11 * 60) });

    await assert.rejects(
      shopService.update(shopDoc, { holidays: [{ date: dayKey, reason: 'تعمیرات' }] }),
      (e) =>
        e.statusCode === 409 &&
        e.code === 'HAS_UPCOMING_APPOINTMENTS' &&
        e.details.count === 1 &&
        e.details.dates[0] === dayKey,
    );

    const res = await shopService.update(
      shopDoc,
      { holidays: [{ date: dayKey, reason: 'تعمیرات' }] },
      { forceCancel: true, cancelReason: 'تعمیرات اضطراری تاسیسات', actorRole: ['shopOwner'] },
    );
    assert.equal(res.cancelledAppointments, 1);
    assert.equal(appt.status, 'cancelled');
    assert.equal(appt.paymentStatus, 'refunded');
    assert.equal(shopDoc.holidays.length, 1);
  });

  it('حذف خدمت آرایشگر (barberService) با نوبت آینده ۴۰۹ می‌دهد و با forceCancel + cancelReason نوبت را لغو و خدمت را غیرفعال می‌کند', async () => {
    const dayKey = openDayKeyAhead(3);
    const appt = makeAppt({ dayKey, start: dateTimeFromTehran(dayKey, 12 * 60) });

    await assert.rejects(
      offerService.remove('barber1', 'svc1'),
      (e) =>
        e.statusCode === 409 &&
        e.code === 'HAS_UPCOMING_APPOINTMENTS' &&
        e.details.count === 1 &&
        e.details.appointments[0].id === appt._id,
    );

    const res = await offerService.remove('barber1', 'svc1', {
      forceCancel: true,
      cancelReason: 'عدم ارائه این خدمت از این تاریخ',
      actorRole: ['shopOwner'],
    });
    assert.equal(res.cancelledAppointments, 1);
    assert.equal(appt.status, 'cancelled');
    assert.equal(appt.paymentStatus, 'refunded');
    assert.equal(offerDoc.isActive, false);
  });

  it('حذف آرایشگر و غیرفعال‌سازی آرایشگاه جزئیات یکپارچه blockers (count, dates, appointments) برمی‌گردانند و با forceCancel لغو یکجا انجام می‌دهند', async () => {
    const dayKey = openDayKeyAhead(5);
    const appt = makeAppt({ dayKey, start: dateTimeFromTehran(dayKey, 15 * 60) });

    await assert.rejects(
      barberService.deactivate(barberDoc),
      (e) =>
        e.statusCode === 409 &&
        e.code === 'HAS_UPCOMING_APPOINTMENTS' &&
        e.details.count === 1 &&
        Array.isArray(e.details.dates) &&
        Array.isArray(e.details.appointments),
    );

    await assert.rejects(
      shopService.deactivate(shopDoc),
      (e) =>
        e.statusCode === 409 &&
        e.code === 'HAS_UPCOMING_APPOINTMENTS' &&
        e.details.count === 1 &&
        e.details.dates[0] === dayKey,
    );

    const res = await shopService.deactivate(shopDoc, {
      forceCancel: true,
      cancelReason: 'بسته شدن دائمی شعبه',
      actorRole: ['admin'],
    });
    assert.equal(res.cancelledAppointments, 1);
    assert.equal(appt.status, 'cancelled');
    assert.equal(appt.paymentStatus, 'refunded');
    assert.equal(appt.cancellation.by, 'admin');
    assert.equal(shopDoc.isActive, false);
  });
});
