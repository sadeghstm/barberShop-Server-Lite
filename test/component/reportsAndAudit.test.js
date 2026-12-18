'use strict';

const assert = require('node:assert/strict');
const { isolateModules } = require('../helpers/fakes');
const { dateTimeFromTehran } = require('../../src/helpers/schedule');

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

describe('گزارش مالی آرایشگاه و مشاهده لاگ‌های ممیزی (فاز ۴)', () => {
  let restore;
  let reportService;
  let auditService;

  const appointments = [];
  const auditLogs = [];

  before(() => {
    const shop1 = { _id: '507f1f77bcf86cd799439001', name: 'آرایشگاه اول', isActive: true };
    const shop2 = { _id: '507f1f77bcf86cd799439002', name: 'آرایشگاه دوم', isActive: true };

    restore = isolateModules({
      'models/Shop.js': {
        findById: async (id) => (id === shop1._id ? shop1 : id === shop2._id ? shop2 : null),
      },
      'models/Appointment.js': {
        find: (filter = {}) => {
          const items = appointments.filter((a) => matchesFilter(a, filter));
          const q = {
            select: () => q,
            populate: () => q,
            then: (resolve, reject) => Promise.resolve(items).then(resolve, reject),
          };
          return q;
        },
      },
      'models/AuditLog.js': {
        find: (filter = {}) => {
          let items = auditLogs.filter((l) => matchesFilter(l, filter));
          const q = {
            sort: () => {
              items = [...items].sort((a, b) => b.at - a.at);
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
            then: (resolve, reject) => Promise.resolve(items).then(resolve, reject),
          };
          return q;
        },
        countDocuments: async (filter = {}) => auditLogs.filter((l) => matchesFilter(l, filter)).length,
        create: async (doc) => doc,
      },
    });

    reportService = require('../../src/services/report');
    auditService = require('../../src/services/audit');
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    appointments.length = 0;
    auditLogs.length = 0;
  });

  it('reportService.getShopSummary: گزارش مالی دقیق یک روز مشخص را برای آرایشگاه برمی‌گرداند', async () => {
    const dayKey = '2026-06-15';
    appointments.push(
      {
        _id: 'a1',
        shopId: '507f1f77bcf86cd799439001',
        barberId: { _id: 'b1', displayName: 'رضا' },
        serviceId: { _id: 's1', title: 'اصلاح سر' },
        start: dateTimeFromTehran(dayKey, 10 * 60),
        status: 'completed',
        price: 100000,
        finalPrice: 110000,
        depositAmount: 15000,
        paidInPerson: 95000,
        paymentStatus: 'paid',
      },
      {
        _id: 'a2',
        shopId: '507f1f77bcf86cd799439001',
        barberId: { _id: 'b1', displayName: 'رضا' },
        serviceId: { _id: 's1', title: 'اصلاح سر' },
        start: dateTimeFromTehran('2026-06-16', 10 * 60), // next day, excluded
        status: 'completed',
        price: 100000,
        finalPrice: 100000,
        depositAmount: 15000,
        paidInPerson: 85000,
        paymentStatus: 'paid',
      },
    );

    const summary = await reportService.getShopSummary('507f1f77bcf86cd799439001', { date: dayKey });
    assert.equal(summary.shopName, 'آرایشگاه اول');
    assert.equal(summary.from, dayKey);
    assert.equal(summary.to, dayKey);
    assert.equal(summary.counts.total, 1);
    assert.equal(summary.revenue.grossCompleted, 110000);
    assert.equal(summary.revenue.paidInPerson, 95000);
  });

  it('auditService.list: لاگ‌های ممیزی را با تفکیک shopId و فیلتر action برمی‌گرداند', async () => {
    const shop1Id = '507f1f77bcf86cd799439001';
    const shop2Id = '507f1f77bcf86cd799439002';

    appointments.push({ _id: 'appt_shop1', shopId: shop1Id });
    appointments.push({ _id: 'appt_shop2', shopId: shop2Id });

    auditLogs.push(
      {
        _id: 'l1',
        actor: { userId: 'u1', role: 'shopOwner', shopId: shop1Id },
        action: 'shop.update',
        entityType: 'shops',
        entityId: shop1Id,
        at: new Date('2026-06-15T10:00:00Z'),
      },
      {
        _id: 'l2',
        actor: { userId: 'u2', role: 'customer', shopId: null },
        action: 'appointment.cancel',
        entityType: 'appointments',
        entityId: 'appt_shop1',
        at: new Date('2026-06-15T11:00:00Z'),
      },
      {
        _id: 'l3',
        actor: { userId: 'u3', role: 'shopOwner', shopId: shop2Id },
        action: 'shop.update',
        entityType: 'shops',
        entityId: shop2Id,
        at: new Date('2026-06-15T12:00:00Z'),
      },
    );

    const shop1Logs = await auditService.list({ shopId: shop1Id });
    assert.equal(shop1Logs.total, 2);
    assert.deepEqual(
      shop1Logs.items.map((l) => l._id),
      ['l2', 'l1'],
    );

    const filtered = await auditService.list({ action: 'shop.update' });
    assert.equal(filtered.total, 2);
  });
});
