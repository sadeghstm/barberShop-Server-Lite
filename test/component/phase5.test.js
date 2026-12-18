'use strict';

const assert = require('node:assert/strict');
const { isolateModules, createFakeRedis } = require('../helpers/fakes');
const { defaultWorkingHours } = require('../../src/helpers/schedule');
const { APPOINTMENT_STATUS, PAYMENT_STATUS, NOTIFICATION_TYPE } = require('../../src/constants/enums');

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

describe('اعلان‌ها، نظرات و امتیازها، و وضعیت زنده صف آرایشگر (فاز ۵)', () => {
  let restore;
  let notificationService;
  let reviewService;
  let visitService;
  let cancellationService;

  const notifications = [];
  const reviews = [];
  const appointments = [];
  let shop;
  let barber;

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
    shop = {
      _id: '507f1f77bcf86cd799439001',
      name: 'آرایشگاه مدرن',
      isActive: true,
      workingHours: defaultWorkingHours(),
      holidays: [],
      ratingAverage: 0,
      ratingCount: 0,
    };
    barber = {
      _id: '507f1f77bcf86cd799439011',
      shopId: shop._id,
      userId: '507f1f77bcf86cd799439021',
      displayName: 'علیرضا',
      isActive: true,
      ratingAverage: 0,
      ratingCount: 0,
    };

    const fakeNotificationModel = {
      create: async (doc) => {
        const row = {
          _id: `notif_${notifications.length + 1}`,
          isRead: false,
          readAt: null,
          createdAt: new Date(Date.now() + notifications.length),
          ...doc,
        };
        notifications.push(row);
        return row;
      },
      find: (filter = {}) => makeQuery(notifications.filter((n) => matchesFilter(n, filter))),
      countDocuments: async (filter = {}) => notifications.filter((n) => matchesFilter(n, filter)).length,
      findOneAndUpdate: async (filter, update) => {
        const row = notifications.find((n) => matchesFilter(n, filter));
        if (!row) return null;
        Object.assign(row, update.$set);
        return row;
      },
      updateMany: async (filter, update) => {
        const matched = notifications.filter((n) => matchesFilter(n, filter));
        for (const row of matched) Object.assign(row, update.$set);
        return { matchedCount: matched.length, modifiedCount: matched.length };
      },
    };

    const fakeReviewModel = {
      create: async (doc) => {
        const row = {
          _id: `rev_${reviews.length + 1}`,
          comment: '',
          reply: null,
          createdAt: new Date(Date.now() + reviews.length),
          ...doc,
          save: async () => row,
        };
        reviews.push(row);
        return row;
      },
      find: (filter = {}) => makeQuery(reviews.filter((r) => matchesFilter(r, filter))),
      findOne: (filter = {}) => makeQuery(reviews.filter((r) => matchesFilter(r, filter)), true),
      findById: (id) => makeQuery(reviews.filter((r) => String(r._id) === String(id)), true),
      countDocuments: async (filter = {}) => reviews.filter((r) => matchesFilter(r, filter)).length,
      deleteOne: async (filter = {}) => {
        const idx = reviews.findIndex((r) => matchesFilter(r, filter));
        if (idx === -1) return { deletedCount: 0 };
        reviews.splice(idx, 1);
        return { deletedCount: 1 };
      },
    };

    restore = isolateModules({
      'db/redis.js': { redis },
      'models/Notification.js': fakeNotificationModel,
      'models/Review.js': fakeReviewModel,
      'models/Shop.js': {
        findOne: async (filter) => (matchesFilter(shop, filter) ? shop : null),
        updateOne: async (filter, update) => {
          if (matchesFilter(shop, filter) && update.$set) Object.assign(shop, update.$set);
        },
      },
      'models/Barber.js': {
        findOne: async (filter) => (matchesFilter(barber, filter) ? barber : null),
        updateOne: async (filter, update) => {
          if (matchesFilter(barber, filter) && update.$set) Object.assign(barber, update.$set);
        },
      },
      'models/Appointment.js': {
        find: (filter = {}) => makeQuery(appointments.filter((a) => matchesFilter(a, filter))),
        updateOne: async (filter, update) => {
          const row = appointments.find((a) => matchesFilter(a, filter));
          if (row && update.$set) Object.assign(row, update.$set);
        },
      },
      'models/AuditLog.js': { create: async (doc) => doc },
    });

    notificationService = require('../../src/services/notification');
    reviewService = require('../../src/services/review');
    visitService = require('../../src/services/visit');
    cancellationService = require('../../src/services/cancellation');
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    notifications.length = 0;
    reviews.length = 0;
    appointments.length = 0;
    shop.ratingAverage = 0;
    shop.ratingCount = 0;
    barber.ratingAverage = 0;
    barber.ratingCount = 0;
  });

  it('اعلان‌های درون‌برنامه‌ای: لیست با شمارش خوانده‌نشده، خواندن تکی و خواندن همه', async () => {
    const u1 = 'u_customer_1';
    const u2 = 'u_customer_2';

    const n1 = await notificationService.notify(u1, {
      type: NOTIFICATION_TYPE.APPOINTMENT_CONFIRMED,
      title: 'تایید نوبت',
      message: 'نوبت شما تایید شد',
    });
    await notificationService.notify(u1, {
      type: NOTIFICATION_TYPE.APPOINTMENT_DELAYED,
      title: 'تاخیر صف',
      message: '۱۵ دقیقه تاخیر',
    });
    await notificationService.notify(u2, {
      type: NOTIFICATION_TYPE.APPOINTMENT_CONFIRMED,
      title: 'دیگری',
      message: 'پیام کاربر دوم',
    });

    const list1 = await notificationService.listForUser(u1, { unreadOnly: true });
    assert.equal(list1.total, 2);
    assert.equal(list1.unreadCount, 2);

    await assert.rejects(
      () => notificationService.markRead(u2, n1._id),
      (err) => err.statusCode === 404,
    );

    await notificationService.markRead(u1, n1._id);
    const list2 = await notificationService.listForUser(u1, { unreadOnly: true });
    assert.equal(list2.unreadCount, 1);
    assert.equal(list2.total, 1);

    const { updatedCount } = await notificationService.markAllRead(u1);
    assert.equal(updatedCount, 1);
    const list3 = await notificationService.listForUser(u1);
    assert.equal(list3.unreadCount, 0);
    assert.equal(list3.total, 2);
  });

  it('رخدادهای چرخه حیات (تاخیر صف و لغو اضطراری) اعلان واقعی ثبت می‌کنند', async () => {
    const customerId = 'cust_1';
    const start1 = new Date('2026-06-15T06:00:00Z');
    const end1 = new Date('2026-06-15T06:30:00Z');
    const start2 = new Date('2026-06-15T06:30:00Z');
    const end2 = new Date('2026-06-15T07:00:00Z');

    const a1 = {
      _id: 'appt_1',
      shopId: shop._id,
      barberId: barber._id,
      customerId: 'cust_other',
      start: start1,
      end: end1,
      durationMinutes: 30,
      status: APPOINTMENT_STATUS.IN_PROGRESS,
      startedAt: start1,
      save: async () => a1,
    };
    const a2 = {
      _id: 'appt_2',
      shopId: shop._id,
      barberId: barber._id,
      customerId,
      start: start2,
      end: end2,
      estimatedStart: start2,
      estimatedEnd: end2,
      durationMinutes: 30,
      depositAmount: 20000,
      paymentStatus: PAYMENT_STATUS.PAID,
      status: APPOINTMENT_STATUS.CONFIRMED,
      save: async () => a2,
    };
    appointments.push(a1, a2);

    // Trigger >= 10m delay at 06:45 (15m overrun on a1 -> a2 pushed from 06:30 to 06:45)
    await visitService.recalculateBarberDay(barber._id, '2026-06-15', {
      now: new Date('2026-06-15T06:45:00Z'),
      shop,
    });

    assert.equal(notifications.some((n) => n.userId === customerId && n.type === NOTIFICATION_TYPE.APPOINTMENT_DELAYED), true);

    await cancellationService.emergencyCancel(a2, {
      actorRole: ['shopOwner'],
      reason: 'تعطیلی اضطراری برق',
      now: new Date('2026-06-15T06:46:00Z'),
    });

    assert.equal(
      notifications.some((n) => n.userId === customerId && n.type === NOTIFICATION_TYPE.APPOINTMENT_EMERGENCY_CANCELLED),
      true,
    );
  });

  it('نظرات و امتیازها: ثبت روی نوبت تکمیل‌شده، جلوگیری از تکرار، پاسخ آرایشگاه و حذف با بازمحاسبه میانگین', async () => {
    const customerId = 'cust_rev_1';
    const completedAppt = {
      _id: 'appt_done_1',
      shopId: shop._id,
      barberId: barber._id,
      serviceId: 'srv_1',
      customerId,
      status: APPOINTMENT_STATUS.COMPLETED,
    };
    const pendingAppt = {
      _id: 'appt_open_1',
      shopId: shop._id,
      barberId: barber._id,
      serviceId: 'srv_1',
      customerId,
      status: APPOINTMENT_STATUS.CONFIRMED,
    };

    await assert.rejects(
      () => reviewService.createForAppointment(pendingAppt, customerId, { rating: 5 }),
      (err) => err.statusCode === 409 && err.code === 'APPOINTMENT_NOT_COMPLETED',
    );

    const rev1 = await reviewService.createForAppointment(completedAppt, customerId, {
      rating: 5,
      comment: 'برخورد عالی و کار تمیز',
    });
    assert.equal(shop.ratingAverage, 5);
    assert.equal(shop.ratingCount, 1);
    assert.equal(barber.ratingAverage, 5);
    assert.equal(barber.ratingCount, 1);

    await assert.rejects(
      () => reviewService.createForAppointment(completedAppt, customerId, { rating: 4 }),
      (err) => err.statusCode === 409 && err.code === 'REVIEW_ALREADY_EXISTS',
    );

    const rev2 = await reviewService.createForAppointment(
      { ...completedAppt, _id: 'appt_done_2', customerId: 'cust_rev_2' },
      'cust_rev_2',
      { rating: 4, comment: 'خوب بود' },
    );
    assert.equal(shop.ratingAverage, 4.5);
    assert.equal(shop.ratingCount, 2);

    await reviewService.replyToReview(shop._id, rev1._id, {
      actorUserId: barber.userId,
      text: 'ممنون از نظر خوب شما',
    });
    assert.equal(rev1.reply.text, 'ممنون از نظر خوب شما');
    assert.equal(notifications.some((n) => n.userId === customerId && n.type === NOTIFICATION_TYPE.REVIEW_REPLIED), true);

    await reviewService.removeReview(rev2._id, { actorUserId: 'cust_rev_2' });
    assert.equal(shop.ratingAverage, 5);
    assert.equal(shop.ratingCount, 1);
  });

  it('getBarberQueueStatus: خلاصه صف زنده آرایشگر را بدون اطلاعات شخصی برمی‌گرداند', async () => {
    const now = new Date('2026-06-15T06:30:00Z');
    appointments.push({
      _id: 'q1',
      shopId: shop._id,
      barberId: barber._id,
      status: APPOINTMENT_STATUS.IN_PROGRESS,
      start: new Date('2026-06-15T06:10:00Z'),
      end: new Date('2026-06-15T06:40:00Z'),
      startedAt: new Date('2026-06-15T06:10:00Z'),
      durationMinutes: 30,
    });

    const status = await visitService.getBarberQueueStatus({
      shopId: shop._id,
      barberId: barber._id,
      now,
    });

    assert.equal(status.inProgressCount, 1);
    assert.equal(status.waitingCount, 0);
    assert.equal(status.estimatedWaitMinutes, 10);
    assert.equal(status.date, '2026-06-15');
  });
});
