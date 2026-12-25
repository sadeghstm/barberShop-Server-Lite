'use strict';

const assert = require('node:assert/strict');
const { isolateModules, createFakeRedis } = require('../helpers/fakes');
const { dayKeyOfTehran } = require('../../src/helpers/dayRange');
const { defaultWorkingHours, tehranWeekdayKey, dateTimeFromTehran } = require('../../src/helpers/schedule');
const { APPOINTMENT_STATUS, PAYMENT_STATUS } = require('../../src/constants/enums');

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
    if (v instanceof RegExp) {
      if (typeof val !== 'string' || !v.test(val)) return false;
      continue;
    }
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('$in' in v && !v.$in.map(String).includes(String(val))) return false;
      if ('$ne' in v && String(val) === String(v.$ne)) return false;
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

describe('مرخصی آرایشگر، علاقه‌مندی‌ها، جستجو/فیلتر آرایشگاه‌ها و گزارش کل ادمین (فاز ۶)', () => {
  let restore;
  let barberLeaveService;
  let favoriteService;
  let shopService;
  let reportService;
  let appointmentService;

  const shops = [];
  const barbers = [];
  const services = [];
  const barberServices = [];
  const appointments = [];
  const leaves = [];
  const favorites = [];
  const users = [];
  const reviews = [];

  function makeQuery(list, single = false) {
    let items = [...list];
    const q = {
      sort: (spec) => {
        const entries = Object.entries(spec);
        items = [...items].sort((a, b) => {
          for (const [f, dir] of entries) {
            const av = a[f] instanceof Date ? a[f].getTime() : a[f];
            const bv = b[f] instanceof Date ? b[f].getTime() : b[f];
            if (av > bv) return 1 * dir;
            if (av < bv) return -1 * dir;
          }
          return 0;
        });
        return q;
      },
      skip: (n) => {
        items = items.slice(n);
        return q;
      },
      limit: (n) => {
        items = items.slice(0, n);
        return q;
      },
      populate: () => q,
      select: () => q,
      then: (resolve, reject) => Promise.resolve(single ? (items[0] ?? null) : items).then(resolve, reject),
    };
    return q;
  }

  before(() => {
    const redis = createFakeRedis();
    const wrapDoc = (list, row) => ({
      ...row,
      save: async function save() {
        const idx = list.findIndex((x) => String(x._id) === String(this._id));
        if (idx !== -1) Object.assign(list[idx], this);
        return this;
      },
    });

    restore = isolateModules({
      'db/redis.js': { redis },
      'models/Shop.js': {
        find: (f = {}) => makeQuery(shops.filter((s) => matchesFilter(s, f))),
        findOne: (f = {}) => makeQuery(shops.filter((s) => matchesFilter(s, f)), true),
        findById: (id) => makeQuery(shops.filter((s) => String(s._id) === String(id)), true),
        countDocuments: async (f = {}) => shops.filter((s) => matchesFilter(s, f)).length,
      },
      'models/Barber.js': {
        find: (f = {}) => makeQuery(barbers.filter((b) => matchesFilter(b, f))),
        findOne: (f = {}) => makeQuery(barbers.filter((b) => matchesFilter(b, f)), true),
        countDocuments: async (f = {}) => barbers.filter((b) => matchesFilter(b, f)).length,
      },
      'models/Service.js': {
        findOne: (f = {}) => makeQuery(services.filter((s) => matchesFilter(s, f)), true),
      },
      'models/BarberService.js': {
        find: (f = {}) => makeQuery(barberServices.filter((s) => matchesFilter(s, f))),
        findOne: (f = {}) => makeQuery(barberServices.filter((s) => matchesFilter(s, f)), true),
      },
      'models/User.js': {
        findById: (id) => makeQuery(users.filter((u) => String(u._id) === String(id)), true),
        countDocuments: async (f = {}) => users.filter((u) => matchesFilter(u, f)).length,
      },
      'models/Review.js': {
        find: (f = {}) => makeQuery(reviews.filter((r) => matchesFilter(r, f))),
      },
      'models/Appointment.js': {
        find: (f = {}) => makeQuery(appointments.filter((a) => matchesFilter(a, f)).map((a) => wrapDoc(appointments, a))),
        findOne: (f = {}) => makeQuery(appointments.filter((a) => matchesFilter(a, f)).map((a) => wrapDoc(appointments, a)), true),
        exists: async (f = {}) => (appointments.some((a) => matchesFilter(a, f)) ? { _id: 'exists' } : null),
        create: async (doc) => {
          const row = wrapDoc(appointments, { _id: `appt_${appointments.length + 1}`, ...doc });
          appointments.push(row);
          return row;
        },
        updateOne: async (f, u) => {
          const row = appointments.find((a) => matchesFilter(a, f));
          if (row && u.$set) Object.assign(row, u.$set);
        },
      },
      'models/BarberLeave.js': {
        find: (f = {}) => makeQuery(leaves.filter((l) => matchesFilter(l, f))),
        findOne: (f = {}) => makeQuery(leaves.filter((l) => matchesFilter(l, f)), true),
        create: async (doc) => {
          const row = { _id: `leave_${leaves.length + 1}`, createdAt: new Date(), ...doc };
          leaves.push(row);
          return row;
        },
        deleteOne: async (f = {}) => {
          const idx = leaves.findIndex((l) => matchesFilter(l, f));
          if (idx === -1) return { deletedCount: 0 };
          leaves.splice(idx, 1);
          return { deletedCount: 1 };
        },
      },
      'models/Favorite.js': {
        find: (f = {}) => makeQuery(favorites.filter((x) => matchesFilter(x, f))),
        create: async (doc) => {
          if (favorites.some((x) => x.userId === doc.userId && String(x.shopId) === String(doc.shopId))) {
            const err = new Error('dup');
            err.code = 11000;
            throw err;
          }
          const row = { _id: `fav_${favorites.length + 1}`, createdAt: new Date(), ...doc };
          favorites.push(row);
          return row;
        },
        deleteOne: async (f = {}) => {
          const idx = favorites.findIndex((x) => matchesFilter(x, f));
          if (idx === -1) return { deletedCount: 0 };
          favorites.splice(idx, 1);
          return { deletedCount: 1 };
        },
      },
    });

    barberLeaveService = require('../../src/services/barberLeave');
    favoriteService = require('../../src/services/favorite');
    shopService = require('../../src/services/shop');
    reportService = require('../../src/services/report');
    appointmentService = require('../../src/services/appointment');
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    shops.length = 0;
    barbers.length = 0;
    services.length = 0;
    barberServices.length = 0;
    appointments.length = 0;
    leaves.length = 0;
    favorites.length = 0;
    users.length = 0;
    reviews.length = 0;

    shops.push(
      {
        _id: '507f1f77bcf86cd799439001',
        name: 'آرایشگاه آلفا',
        slug: 'alpha',
        city: 'تهران',
        province: 'تهران',
        address: 'خیابان ولیعصر',
        workingHours: defaultWorkingHours(),
        holidays: [],
        ratingAverage: 4.8,
        ratingCount: 12,
        isActive: true,
        createdAt: new Date('2026-06-01T00:00:00Z'),
      },
      {
        _id: '507f1f77bcf86cd799439002',
        name: 'پیرایش بتا',
        slug: 'beta',
        city: 'شیراز',
        province: 'فارس',
        address: 'بلوار زند',
        workingHours: defaultWorkingHours(),
        holidays: [],
        ratingAverage: 3.5,
        ratingCount: 4,
        isActive: true,
        createdAt: new Date('2026-06-02T00:00:00Z'),
      },
    );
    barbers.push({
      _id: '507f1f77bcf86cd799439011',
      shopId: '507f1f77bcf86cd799439001',
      userId: '507f1f77bcf86cd799439021',
      displayName: 'علی',
      isOwner: true,
      isActive: true,
    });
    services.push({ _id: '507f1f77bcf86cd799439031', title: 'اصلاح سر', isActive: true });
    barberServices.push({
      _id: 'bs1',
      shopId: '507f1f77bcf86cd799439001',
      barberId: '507f1f77bcf86cd799439011',
      serviceId: '507f1f77bcf86cd799439031',
      price: 150000,
      durationMinutes: 30,
      isActive: true,
    });
    users.push({ _id: 'u1', isActive: true }, { _id: 'u2', isActive: true });
  });

  it('جستجو، فیلتر سرویس، حداقل امتیاز و مرتب‌سازی آرایشگاه‌ها کار می‌کند', async () => {
    const bySearch = await shopService.list({ search: 'ولیعصر', page: 1, limit: 10 });
    assert.equal(bySearch.total, 1);
    assert.equal(bySearch.items[0].shop._id, '507f1f77bcf86cd799439001');

    const byRating = await shopService.list({ minRating: 4, sort: 'rating', page: 1, limit: 10 });
    assert.equal(byRating.total, 1);
    assert.equal(byRating.items[0].shop.name, 'آرایشگاه آلفا');

    const byService = await shopService.list({ serviceId: '507f1f77bcf86cd799439031', page: 1, limit: 10 });
    assert.equal(byService.total, 1);

    const noServiceMatch = await shopService.list({ serviceId: '507f1f77bcf86cd799439099', page: 1, limit: 10 });
    assert.equal(noServiceMatch.total, 0);

    const sortedRating = await shopService.list({ sort: 'rating', page: 1, limit: 10 });
    assert.equal(sortedRating.items[0].shop.name, 'آرایشگاه آلفا');
  });

  it('علاقه‌مندی‌های مشتری به‌صورت idempotent اضافه، لیست و حذف می‌شوند', async () => {
    await favoriteService.add('u1', '507f1f77bcf86cd799439001');
    await favoriteService.add('u1', '507f1f77bcf86cd799439001'); // duplicate safe
    await favoriteService.add('u1', '507f1f77bcf86cd799439002');

    const list = await favoriteService.listForUser('u1');
    assert.equal(list.length, 2);

    const idSet = await favoriteService.getFavoriteShopIds('u1');
    assert.equal(idSet.has('507f1f77bcf86cd799439001'), true);

    await favoriteService.remove('u1', '507f1f77bcf86cd799439001');
    const after = await favoriteService.listForUser('u1');
    assert.equal(after.length, 1);
    assert.equal(after[0]._id, '507f1f77bcf86cd799439002');
  });

  it('مرخصی آرایشگر: نوبت آینده را با ۴۰۹ مسدود می‌کند، با forceCancel لغو یکجا انجام می‌دهد و رزرو/اسلات را می‌بندد', async () => {
    const dayKey = openDayKeyAhead(3);
    const start = dateTimeFromTehran(dayKey, 10 * 60);
    const end = dateTimeFromTehran(dayKey, 10 * 60 + 30);

    appointments.push({
      _id: 'appt_conflict',
      shopId: '507f1f77bcf86cd799439001',
      barberId: '507f1f77bcf86cd799439011',
      serviceId: '507f1f77bcf86cd799439031',
      customerId: 'u2',
      start,
      end,
      durationMinutes: 30,
      depositAmount: 20000,
      paymentStatus: PAYMENT_STATUS.PAID,
      status: APPOINTMENT_STATUS.CONFIRMED,
    });

    await assert.rejects(
      () =>
        barberLeaveService.create(
          { shopId: '507f1f77bcf86cd799439001', barberId: '507f1f77bcf86cd799439011', createdBy: '507f1f77bcf86cd799439021' },
          { date: dayKey, isFullDay: false, startTime: '09:30', endTime: '12:00', reason: 'کار اداری' },
        ),
      (err) => err.statusCode === 409 && err.code === 'HAS_UPCOMING_APPOINTMENTS' && err.details.count === 1,
    );

    const created = await barberLeaveService.create(
      { shopId: '507f1f77bcf86cd799439001', barberId: '507f1f77bcf86cd799439011', createdBy: '507f1f77bcf86cd799439021' },
      { date: dayKey, isFullDay: false, startTime: '09:30', endTime: '12:00', reason: 'کار اداری' },
      { forceCancel: true, cancelReason: 'مرخصی فوری آرایشگر', actorRole: ['shopOwner'] },
    );
    assert.equal(created.cancelledAppointments, 1);
    assert.equal(appointments[0].status, APPOINTMENT_STATUS.CANCELLED);

    // Booking inside leave window fails with BARBER_ON_LEAVE
    await assert.rejects(
      () =>
        appointmentService.create({
          customerId: 'u2',
          barberId: '507f1f77bcf86cd799439011',
          serviceId: '507f1f77bcf86cd799439031',
          start: dateTimeFromTehran(dayKey, 10 * 60),
        }),
      (err) => err.statusCode === 422 && err.reasonCode === 'BARBER_ON_LEAVE',
    );

    // Slots exclude the leave window
    const slotsRes = await appointmentService.getAvailableSlots({
      shopId: '507f1f77bcf86cd799439001',
      barberId: '507f1f77bcf86cd799439011',
      serviceId: '507f1f77bcf86cd799439031',
      date: dayKey,
    });
    assert.equal(slotsRes.isClosed, false);
    assert.equal(slotsRes.slots.some((s) => s.label === '10:00'), false);
    assert.equal(slotsRes.slots.some((s) => s.label === '12:00'), true);
  });

  it('reportService.getPlatformOverview: آمار کل پلتفرم و برترین آرایشگاه‌ها را برمی‌گرداند', async () => {
    const dayKey = '2026-06-15';
    reviews.push({ rating: 5 }, { rating: 4 });
    appointments.push(
      {
        _id: 'a1',
        shopId: '507f1f77bcf86cd799439001',
        start: dateTimeFromTehran(dayKey, 10 * 60),
        status: APPOINTMENT_STATUS.COMPLETED,
        price: 200000,
        finalPrice: 200000,
        depositAmount: 30000,
        paidInPerson: 170000,
        paymentStatus: PAYMENT_STATUS.PAID,
      },
      {
        _id: 'a2',
        shopId: '507f1f77bcf86cd799439002',
        start: dateTimeFromTehran(dayKey, 11 * 60),
        status: APPOINTMENT_STATUS.COMPLETED,
        price: 100000,
        finalPrice: 100000,
        depositAmount: 15000,
        paidInPerson: 85000,
        paymentStatus: PAYMENT_STATUS.PAID,
      },
    );

    const overview = await reportService.getPlatformOverview({ date: dayKey });
    assert.equal(overview.totals.shops.total, 2);
    assert.equal(overview.totals.barbers.active, 1);
    assert.equal(overview.totals.users.total, 2);
    assert.equal(overview.totals.reviews.averageRating, 4.5);
    assert.equal(overview.revenue.grossCompleted, 300000);
    assert.equal(overview.topShops.length, 2);
    assert.equal(overview.topShops[0].shopName, 'آرایشگاه آلفا');
  });
});
