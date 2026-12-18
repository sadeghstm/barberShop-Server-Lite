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

const openSlotAt = (minDaysAhead = 2, minutesFromMidnight = 10 * 60) =>
  dateTimeFromTehran(openDayKeyAhead(minDaysAhead), minutesFromMidnight);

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
    const val = doc[k];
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

describe('سرویس نوبت (فاز ۱، فاز ۳A و فاز ۳B)', () => {
  let restore;
  let appointmentService;
  const appointments = [];
  let shopState;

  before(() => {
    const redis = createFakeRedis();
    shopState = {
      _id: 's1',
      isActive: true,
      workingHours: defaultWorkingHours(),
      holidays: [],
      priceVisibility: 'loggedInOnly',
    };
    restore = isolateModules({
      'db/redis.js': { redis },
      'models/Appointment.js': {
        exists: async (f) => {
          const found = appointments.find((a) => matchesFilter(a, f));
          return found ? { _id: found._id } : null;
        },
        find: (f) => {
          const res = appointments.filter((a) => matchesFilter(a, f));
          const p = Promise.resolve(res);
          p.sort = (spec = {}) => {
            const [[field, dir]] = Object.entries(spec);
            return Promise.resolve(
              [...res].sort((a, b) => (a[field] > b[field] ? dir : a[field] < b[field] ? -dir : 0)),
            );
          };
          return p;
        },
        findOneAndUpdate: async (filter, update) => {
          const doc = appointments.find((a) => matchesFilter(a, filter));
          if (!doc) return null;
          if (update.$set) Object.assign(doc, update.$set);
          return doc;
        },
        create: async (doc) => {
          const row = {
            _id: `a${appointments.length + 1}`,
            ...doc,
            save: async function save() {
              return this;
            },
          };
          appointments.push(row);
          return row;
        },
      },
      'models/Barber.js': { findOne: async ({ _id }) => (_id === 'b1' ? { _id: 'b1', shopId: 's1', userId: 'barberUser1', isActive: true } : null) },
      'models/User.js': { findById: async (id) => ({ _id: id, isActive: true }) },
      'models/Shop.js': {
        findOne: async ({ _id }) => (_id === 's1' ? shopState : null),
        findById: async (id) => (id === 's1' ? shopState : null),
      },
      'models/Service.js': { findOne: async ({ _id }) => (_id === 'svc1' || _id === 'other' ? { _id, isActive: true } : null) },
      'models/BarberService.js': {
        findOne: async ({ barberId, serviceId }) =>
          barberId === 'b1' && serviceId === 'svc1' ? { price: 100000, durationMinutes: 30, isActive: true } : null,
      },
    });
    appointmentService = require('../../src/services/appointment');
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    appointments.length = 0;
    shopState.workingHours = defaultWorkingHours();
    shopState.holidays = [];
  });

  it('نوبت ساخته می‌شود؛ با بیعانه ۱۵٪ در وضعیت held با مهلت ۱۰ دقیقه‌ای قرار می‌گیرد و با پرداخت ماک confirmed می‌شود', async () => {
    const start = openSlotAt(2, 10 * 60);
    const beforeCreate = Date.now();
    const a = await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start });
    assert.equal(a.end.getTime() - start.getTime(), 30 * 60 * 1000);
    assert.equal(a.price, 100000);
    assert.equal(a.depositAmount, 15000);
    assert.equal(a.status, 'held');
    assert.ok(a.heldUntil instanceof Date);
    assert.ok(a.heldUntil.getTime() >= beforeCreate + 9 * 60 * 1000);

    await appointmentService.pay(a, { outcome: 'success' });
    assert.equal(a.status, 'confirmed');
    assert.equal(a.paymentStatus, 'paid');
    assert.equal(a.heldUntil, null);
  });

  it('هر مشتری حداکثر ۱ نگه‌داشت فعال همزمان می‌تواند داشته باشد (۴۰۹ ACTIVE_HOLD_EXISTS)', async () => {
    const s1 = openSlotAt(2, 10 * 60);
    const s2 = openSlotAt(2, 11 * 60);
    const first = await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start: s1 });

    await assert.rejects(
      appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start: s2 }),
      (e) => e.statusCode === 409 && e.code === 'ACTIVE_HOLD_EXISTS',
    );

    // Releasing the hold allows creating a new one
    await appointmentService.releaseHold(first);
    assert.equal(first.status, 'expired');

    const second = await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start: s2 });
    assert.equal(second.status, 'held');
  });

  it('نگه‌داشت منقضی‌شده در پرداخت با ۴۰۹ HOLD_EXPIRED رد می‌شود و در بررسی تداخل نادیده گرفته می‌شود', async () => {
    const start = openSlotAt(2, 10 * 60);
    const a = await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start });
    // Simulate expiration in the past
    a.heldUntil = new Date(Date.now() - 1000);

    // Another customer can now book the exact same slot because a's hold is expired
    const b = await appointmentService.create({ customerId: 'u2', barberId: 'b1', serviceId: 'svc1', start });
    assert.equal(b.status, 'held');

    // Attempting to pay for expired hold 'a' fails with HOLD_EXPIRED
    await assert.rejects(
      appointmentService.pay(a, { outcome: 'success' }),
      (e) => e.statusCode === 409 && e.code === 'HOLD_EXPIRED',
    );
    assert.equal(a.status, 'expired');
  });

  it('آرایشگر نمی‌تواند از خودش نوبت بگیرد', async () => {
    await assert.rejects(
      appointmentService.create({ customerId: 'barberUser1', barberId: 'b1', serviceId: 'svc1', start: openSlotAt(2, 11 * 60) }),
      (e) => e.statusCode === 409 && e.code === 'SELF_BOOKING',
    );
  });

  it('بازه‌ی هم‌پوشان رد می‌شود (۴۰۹) ولی بازه‌ی پشت‌سرهم مجاز است', async () => {
    const start = openSlotAt(3, 10 * 60);
    await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start });

    const overlap = new Date(start.getTime() + 10 * 60 * 1000);
    await assert.rejects(
      appointmentService.create({ customerId: 'u2', barberId: 'b1', serviceId: 'svc1', start: overlap }),
      (e) => e.statusCode === 409 && e.code === 'SLOT_TAKEN',
    );

    const right = new Date(start.getTime() + 30 * 60 * 1000);
    await appointmentService.create({ customerId: 'u2', barberId: 'b1', serviceId: 'svc1', start: right });
  });

  it('پرداخت ناموفق نوبت را منقضی (expired) و بازه را آزاد می‌کند', async () => {
    const start = openSlotAt(4, 10 * 60);
    const a = await appointmentService.create({ customerId: 'u3', barberId: 'b1', serviceId: 'svc1', start });
    await appointmentService.pay(a, { outcome: 'failure' });
    assert.equal(a.status, 'expired');
    assert.equal(a.paymentStatus, 'failed');
  });

  it('تغییر وضعیت صف: confirmed -> inProgress -> completed', async () => {
    const a = {
      _id: 'q1',
      barberId: 'b1',
      shopId: 's1',
      start: openSlotAt(2, 10 * 60),
      end: openSlotAt(2, 10 * 60 + 30),
      durationMinutes: 30,
      price: 100000,
      depositAmount: 15000,
      status: 'confirmed',
      paymentStatus: 'paid',
      save: async function save() {
        return this;
      },
    };
    await appointmentService.changeStatus(a, 'inProgress');
    assert.equal(a.status, 'inProgress');
    await appointmentService.changeStatus(a, 'completed');
    assert.equal(a.status, 'completed');
    await assert.rejects(appointmentService.changeStatus(a, 'cancelled'), (e) => e.statusCode === 409);
  });

  it('لغو توسط مشتری بعد از شروع نوبت ممکن نیست ولی کارکنان می‌توانند', async () => {
    const past = () => ({ start: new Date(Date.now() - 1000), status: 'confirmed', paymentStatus: 'paid', save: async function save() { return this; } });
    await assert.rejects(appointmentService.cancel(past(), { byCustomer: true }), (e) => e.statusCode === 409);
    const a = past();
    await appointmentService.cancel(a, { byCustomer: false });
    assert.equal(a.status, 'cancelled');
    assert.equal(a.paymentStatus, 'refunded');
  });

  it('ثانیه و میلی‌ثانیه غیرصفر در start هنگام ثبت و جابه‌جایی نوبت صفر می‌شود و خطای ۴۲۲ نمی‌دهد', async () => {
    const baseStart = openSlotAt(2, 10 * 60);
    const startWithSeconds = new Date(baseStart.getTime() + 37 * 1000 + 450);
    const a = await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start: startWithSeconds });
    assert.equal(a.start.getTime(), baseStart.getTime());
    assert.equal(a.start.getUTCSeconds(), 0);
    assert.equal(a.start.getUTCMilliseconds(), 0);

    const nextBase = openSlotAt(2, 12 * 60);
    const nextWithSeconds = new Date(nextBase.getTime() + 59 * 1000 + 999);
    await appointmentService.reschedule(a, { start: nextWithSeconds, byCustomer: true });
    assert.equal(a.start.getTime(), nextBase.getTime());
  });

  it('نوبت کمتر از ۱۵ دقیقه بعد، در روز تعطیل یا خارج از ساعت کاری با ۴۲۲ رد می‌شود', async () => {
    const fiveMinFromNow = new Date(Math.ceil((Date.now() + 5 * 60 * 1000) / (5 * 60 * 1000)) * (5 * 60 * 1000));
    await assert.rejects(
      appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start: fiveMinFromNow }),
      (e) => e.statusCode === 422 && /حداقل ۱۵ دقیقه/.test(e.message),
    );

    const lateSlot = openSlotAt(2, 22 * 60);
    await assert.rejects(
      appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start: lateSlot }),
      (e) => e.statusCode === 422 && e.reasonCode === 'OUTSIDE_WORKING_HOURS',
    );

    const dayKey = openDayKeyAhead(5);
    shopState.holidays = [{ date: dayKey, reason: 'مرخصی آرایشگاه' }];
    const holidaySlot = dateTimeFromTehran(dayKey, 10 * 60);
    await assert.rejects(
      appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start: holidaySlot }),
      (e) => e.statusCode === 422 && e.reasonCode === 'SHOP_HOLIDAY',
    );
  });

  it('getAvailableSlots: بازه‌های آزاد را برمی‌گرداند و excludeAppointmentId نوبت فعلی را هنگام ویرایش نادیده می‌گیرد', async () => {
    const dayKey = openDayKeyAhead(3);
    const dayEntry = shopState.workingHours.find((d) => d.day === tehranWeekdayKey(dayKey));
    dayEntry.intervals = [{ start: '09:00', end: '10:00' }];

    const start0900 = dateTimeFromTehran(dayKey, 9 * 60);
    const created = await appointmentService.create({
      customerId: 'u1',
      barberId: 'b1',
      serviceId: 'svc1',
      start: start0900,
    });

    const withoutExclude = await appointmentService.getAvailableSlots({
      shopId: 's1',
      barberId: 'b1',
      serviceId: 'svc1',
      date: dayKey,
    });
    assert.deepEqual(
      withoutExclude.slots.map((s) => s.label),
      ['09:30'],
    );

    const withExclude = await appointmentService.getAvailableSlots({
      shopId: 's1',
      barberId: 'b1',
      serviceId: 'svc1',
      date: dayKey,
      excludeAppointmentId: created._id,
    });
    assert.deepEqual(
      withExclude.slots.map((s) => s.label),
      ['09:00', '09:05', '09:10', '09:15', '09:20', '09:25', '09:30'],
    );
  });
});
