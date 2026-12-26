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

describe('سرویس صف زنده، حضور و جاب‌های پس‌زمینه (فاز ۳B)', () => {
  let restore;
  let visitService;
  let expireHoldsOnce;
  let markNoShowsOnce;
  let recalcOverrunsOnce;
  const appointments = [];
  const auditLogs = [];
  let shopState;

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

  function makeAppt(overrides = {}) {
    const start = overrides.start || dateTimeFromTehran(openDayKeyAhead(2), 10 * 60);
    const durationMinutes = overrides.durationMinutes ?? 30;
    const end = overrides.end || new Date(start.getTime() + durationMinutes * 60 * 1000);
    const row = {
      _id: overrides._id || `a${appointments.length + 1}`,
      shopId: 's1',
      barberId: 'b1',
      customerId: 'u1',
      serviceId: 'svc1',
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
      finalPrice: null,
      paidInPerson: null,
      durationMinutes,
      depositAmount: 15000,
      paymentStatus: 'paid',
      status: 'confirmed',
      source: 'online',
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
      _id: 's1',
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
        findOne: async ({ _id }) => (_id === 'b1' ? { _id: 'b1', shopId: 's1', isActive: true } : null),
      },
      'models/Shop.js': {
        findById: async (id) => (id === 's1' ? shopState : null),
        findOne: async ({ _id }) => (_id === 's1' ? shopState : null),
      },
      'models/AuditLog.js': {
        create: async (doc) => {
          auditLogs.push(doc);
          return doc;
        },
      },
    });

    visitService = require('../../src/services/visit');
    ({ expireHoldsOnce } = require('../../src/jobs/expireHolds'));
    ({ markNoShowsOnce } = require('../../src/jobs/markNoShows'));
    ({ recalcOverrunsOnce } = require('../../src/jobs/recalcOverruns'));
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    appointments.length = 0;
    auditLogs.length = 0;
  });

  it('markArrived و startVisit: ورود مشتری را ثبت می‌کند، در صورت confirmed بودن خودکار arrived می‌شود و بیش از ۱ نوبت همزمان برای یک آرایشگر را با ۴۰۹ BARBER_BUSY رد می‌کند', async () => {
    const dayKey = openDayKeyAhead(2);
    const a1 = makeAppt({ _id: 'a1', start: dateTimeFromTehran(dayKey, 10 * 60) });
    const a2 = makeAppt({ _id: 'a2', start: dateTimeFromTehran(dayKey, 10 * 60 + 30) });

    // Start directly from confirmed -> auto-populates arrivedAt and transitions to inProgress
    await visitService.startVisit(a1);
    assert.equal(a1.status, 'inProgress');
    assert.ok(a1.arrivedAt instanceof Date);
    assert.ok(a1.startedAt instanceof Date);

    // Second customer arrives
    await visitService.markArrived(a2);
    assert.equal(a2.status, 'arrived');
    assert.ok(a2.arrivedAt instanceof Date);

    // Cannot start second visit while a1 is still inProgress
    await assert.rejects(
      visitService.startVisit(a2),
      (e) => e.statusCode === 409 && e.code === 'BARBER_BUSY',
    );
  });

  it('finishVisit: نوبت را به completed تغییر می‌دهد و finalPrice و paidInPerson را با مقادیر پیش‌فرض یا سفارشی محاسبه می‌کند', async () => {
    const dayKey = openDayKeyAhead(2);
    const a1 = makeAppt({
      _id: 'a1',
      start: dateTimeFromTehran(dayKey, 10 * 60),
      price: 100000,
      depositAmount: 15000,
    });
    await visitService.startVisit(a1);
    await visitService.finishVisit(a1);

    assert.equal(a1.status, 'completed');
    assert.ok(a1.finishedAt instanceof Date);
    assert.equal(a1.finalPrice, 100000);
    assert.equal(a1.paidInPerson, 85000);

    const a2 = makeAppt({
      _id: 'a2',
      start: dateTimeFromTehran(dayKey, 11 * 60),
      price: 100000,
      depositAmount: 15000,
    });
    await visitService.startVisit(a2);
    await visitService.finishVisit(a2, { finalPrice: 130000, paidInPerson: 115000 });
    assert.equal(a2.status, 'completed');
    assert.equal(a2.finalPrice, 130000);
    assert.equal(a2.paidInPerson, 115000);
  });

  it('toggleNoShowHold: نگه‌داشت عدم حضور را فعال می‌کند ولی اگر مشتری بعدی arrived یا inProgress باشد با ۴۰۹ رد می‌شود', async () => {
    const dayKey = openDayKeyAhead(2);
    const a1 = makeAppt({ _id: 'a1', start: dateTimeFromTehran(dayKey, 10 * 60) });
    const a2 = makeAppt({ _id: 'a2', start: dateTimeFromTehran(dayKey, 10 * 60 + 30) });

    await visitService.toggleNoShowHold(a1, true);
    assert.equal(a1.noShowHold, true);

    await visitService.toggleNoShowHold(a1, false);
    assert.equal(a1.noShowHold, false);

    // Next customer arrives -> cannot hold previous no-show
    await visitService.markArrived(a2);
    await assert.rejects(
      visitService.toggleNoShowHold(a1, true),
      (e) => e.statusCode === 409 && e.code === 'NEXT_CUSTOMER_ARRIVED',
    );
  });

  it('markNoShow و revertNoShow: نوبت را به noShow می‌برد و با بازگردانی، به arrived تغییر وضعیت می‌دهد', async () => {
    const dayKey = openDayKeyAhead(2);
    const a1 = makeAppt({ _id: 'a1', start: dateTimeFromTehran(dayKey, 10 * 60) });

    await visitService.markNoShow(a1);
    assert.equal(a1.status, 'noShow');

    await visitService.revertNoShow(a1);
    assert.equal(a1.status, 'arrived');
    assert.ok(a1.arrivedAt instanceof Date);
  });

  it('rejects a stale arrival after the stored appointment was cancelled', async () => {
    const start = dateTimeFromTehran(openDayKeyAhead(2), 10 * 60);
    const current = makeAppt({ status: 'confirmed', start });
    const stale = { ...current };
    current.status = 'cancelled';
    await assert.rejects(visitService.markArrived(stale), (err) => err.code === 'APPOINTMENT_CHANGED');
    assert.equal(current.status, 'cancelled');
  });

  it('does not auto-mark a waiting customer absent during a service overrun', async () => {
    const day = openDayKeyAhead(2);
    const first = dateTimeFromTehran(day, 10 * 60);
    const next = new Date(first.getTime() + 30 * 60_000);
    makeAppt({ status: 'inProgress', start: first, end: next, startedAt: first, durationMinutes: 30 });
    const waiting = makeAppt({ status: 'confirmed', start: next, estimatedStart: next, notifiedStart: next, noShowHold: false });
    const result = await markNoShowsOnce({ now: new Date(next.getTime() + 8 * 60_000), graceMinutes: 5 });
    assert.equal(result.markedCount, 0);
    assert.equal(waiting.status, 'confirmed');
  });

  it('جاب‌های پس‌زمینه: expireHoldsOnce، markNoShowsOnce و recalcOverrunsOnce به‌درستی اجرا می‌شوند', async () => {
    const dayKey = openDayKeyAhead(2);
    const t1000 = dateTimeFromTehran(dayKey, 10 * 60);
    const t1030 = dateTimeFromTehran(dayKey, 10 * 60 + 30);

    // 1. Expired hold
    const heldAppt = makeAppt({
      _id: 'h1',
      status: 'held',
      paymentStatus: 'pending',
      start: t1000,
      heldUntil: new Date(t1000.getTime() - 60_000),
    });
    const expRes = await expireHoldsOnce({ now: t1000 });
    assert.equal(expRes.expiredCount, 1);
    assert.equal(heldAppt.status, 'expired');
    assert.equal(heldAppt.heldUntil, null);
    assert.ok(auditLogs.some((l) => l.action === 'appointment.expire'));

    // 2. Auto no-show (respects noShowHold)
    const lateNoHold = makeAppt({
      _id: 'ns1',
      status: 'confirmed',
      start: t1000,
      estimatedStart: t1000,
      notifiedStart: t1000,
      noShowHold: false,
    });
    const lateWithHold = makeAppt({
      _id: 'ns2',
      status: 'confirmed',
      start: t1000,
      estimatedStart: t1000,
      notifiedStart: t1000,
      noShowHold: true,
    });
    const afterGrace = new Date(t1000.getTime() + 6 * 60 * 1000);
    const nsRes = await markNoShowsOnce({ now: afterGrace, graceMinutes: 5 });
    assert.equal(nsRes.markedCount, 1);
    assert.equal(lateNoHold.status, 'noShow');
    assert.equal(lateWithHold.status, 'confirmed');
    assert.ok(auditLogs.some((l) => l.action === 'appointment.autoNoShow'));

    // 3. Overrun recalculation pushes waiting customer's estimatedStart
    appointments.length = 0;
    makeAppt({
      _id: 'ip1',
      status: 'inProgress',
      start: t1000,
      end: t1030,
      startedAt: t1000,
      estimatedStart: t1000,
      estimatedEnd: t1030,
    });
    const waiting = makeAppt({
      _id: 'w1',
      status: 'arrived',
      start: t1030,
      end: new Date(t1030.getTime() + 30 * 60 * 1000),
      estimatedStart: t1030,
      estimatedEnd: new Date(t1030.getTime() + 30 * 60 * 1000),
    });

    const overrunNow = new Date(t1030.getTime() + 12 * 60 * 1000); // 10:42
    const ovRes = await recalcOverrunsOnce({ now: overrunNow });
    assert.equal(ovRes.recalculatedDays, 1);
    assert.equal(waiting.estimatedStart.getTime(), overrunNow.getTime());
  });
});
