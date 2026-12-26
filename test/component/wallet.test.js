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
    } else if (String(val) !== String(v)) {
      return false;
    }
  }
  return true;
}

describe('کیف پول مشتری، پرداخت بیعانه از کیف پول و بازگشت وجه لغو (فاز ۴)', () => {
  let restore;
  let walletService;
  let appointmentService;
  let cancellationService;

  const users = [];
  const transactions = [];
  const appointments = [];
  let shopState;

  before(() => {
    const redis = createFakeRedis();
    shopState = {
      _id: '507f1f77bcf86cd799439001',
      isActive: true,
      workingHours: defaultWorkingHours(),
      holidays: [],
      priceVisibility: 'loggedInOnly',
    };

    const fakeUserModel = {
      findById: async (id) => users.find((u) => String(u._id) === String(id)) ?? null,
      findOneAndUpdate: async (filter, update) => {
        const user = users.find((u) => matchesFilter(u, filter));
        if (!user) return null;
        if (update.$inc?.walletBalance !== undefined) {
          user.walletBalance = (user.walletBalance ?? 0) + update.$inc.walletBalance;
        }
        return user;
      },
    };

    const fakeTxModel = {
      findOne: async (filter) => transactions.find((tx) => matchesFilter(tx, filter)) ?? null,
      create: async (doc) => {
        const row = {
          _id: `tx_${transactions.length + 1}`,
          createdAt: new Date(),
          ...doc,
        };
        transactions.push(row);
        return row;
      },
      find: (filter = {}) => {
        let items = transactions.filter((t) => matchesFilter(t, filter));
        const q = {
          sort: () => {
            items = [...items].reverse();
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
      countDocuments: async (filter = {}) => transactions.filter((t) => matchesFilter(t, filter)).length,
    };

    const fakeAppointmentModel = {
      exists: async (f) => {
        const found = appointments.find((a) => matchesFilter(a, f));
        return found ? { _id: found._id } : null;
      },
      find: (f = {}) => {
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
          _id: `507f1f77bcf86cd7994391${String(appointments.length + 10).padStart(2, '0')}`,
          ...doc,
          save: async function save() {
            return this;
          },
        };
        appointments.push(row);
        return row;
      },
    };

    restore = isolateModules({
      'db/redis.js': { redis },
      'models/User.js': fakeUserModel,
      'models/WalletTransaction.js': fakeTxModel,
      'models/Appointment.js': fakeAppointmentModel,
      'models/Barber.js': {
        findOne: async ({ _id }) =>
          String(_id) === '507f1f77bcf86cd799439002'
            ? {
                _id: '507f1f77bcf86cd799439002',
                shopId: '507f1f77bcf86cd799439001',
                userId: '507f1f77bcf86cd799439099',
                isActive: true,
              }
            : null,
      },
      'models/Shop.js': {
        findOne: async ({ _id }) => (String(_id) === shopState._id ? shopState : null),
        findById: async (id) => (String(id) === shopState._id ? shopState : null),
      },
      'models/Service.js': {
        findOne: async ({ _id }) => ({ _id, title: 'اصلاح سر', isActive: true }),
      },
      'models/BarberService.js': {
        findOne: async () => ({ price: 100000, durationMinutes: 30, isActive: true }),
      },
    });

    walletService = require('../../src/services/wallet');
    appointmentService = require('../../src/services/appointment');
    cancellationService = require('../../src/services/cancellation');
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    users.length = 0;
    transactions.length = 0;
    appointments.length = 0;
    users.push({
      _id: '507f1f77bcf86cd799439003',
      mobile: '09121112233',
      name: 'مشتری کیف‌پول',
      walletBalance: 0,
      isActive: true,
    });
  });

  it('a repeated cancellation refund reference credits the wallet only once', async () => {
    const userId = '507f1f77bcf86cd799439003';
    const entry = { amount: 15000, type: 'depositRefund', ref: 'REFUND-test' };
    await walletService.credit(userId, entry);
    await walletService.credit(userId, entry);
    assert.equal((await walletService.getBalance(userId)).balance, 15000);
    assert.equal(transactions.length, 1);
  });

  it('شارژ کیف پول، پرداخت بیعانه با کیف پول، و خطای ۴۰۹ INSUFFICIENT_WALLET_BALANCE هنگام کمبود موجودی', async () => {
    const userId = '507f1f77bcf86cd799439003';
    const start = dateTimeFromTehran(openDayKeyAhead(2), 10 * 60);
    const appt = await appointmentService.create({
      customerId: userId,
      barberId: '507f1f77bcf86cd799439002',
      serviceId: '507f1f77bcf86cd799439004',
      start,
    });
    assert.equal(appt.depositAmount, 15000);
    assert.equal(appt.status, 'held');

    // Attempt pay with empty wallet -> 409 INSUFFICIENT_WALLET_BALANCE and appointment stays held
    await assert.rejects(
      appointmentService.pay(appt, { method: 'wallet' }),
      (e) => e.statusCode === 409 && e.code === 'INSUFFICIENT_WALLET_BALANCE',
    );
    assert.equal(appt.status, 'held');

    // Top up 50,000 -> pay 15,000 -> balance becomes 35,000
    const topRes = await walletService.topUp(userId, { amount: 50000, actorUserId: userId });
    assert.equal(topRes.balance, 50000);
    assert.equal(topRes.transaction.type, 'topup');

    await appointmentService.pay(appt, { method: 'wallet' });
    assert.equal(appt.status, 'confirmed');
    assert.equal(appt.paymentStatus, 'paid');
    assert.equal(appt.paymentMethod, 'wallet');

    const { balance } = await walletService.getBalance(userId);
    assert.equal(balance, 35000);

    const ledger = await walletService.listTransactions(userId);
    assert.equal(ledger.total, 2);
    assert.equal(ledger.items[0].type, 'depositPay');
    assert.equal(ledger.items[0].signedAmount, -15000);
    assert.equal(ledger.items[0].balanceAfter, 35000);
  });

  it('لغو نوبت در بازه رایگان یا لغو اضطراری، بیعانه را به کیف پول مشتری برمی‌گرداند', async () => {
    const userId = '507f1f77bcf86cd799439003';
    const start1 = dateTimeFromTehran(openDayKeyAhead(2), 11 * 60);
    const appt1 = await appointmentService.create({
      customerId: userId,
      barberId: '507f1f77bcf86cd799439002',
      serviceId: '507f1f77bcf86cd799439004',
      start: start1,
    });

    // Pay via gateway (15,000)
    await appointmentService.pay(appt1, { method: 'gateway' });
    assert.equal(appt1.paymentMethod, 'gateway');

    // Customer cancels > 2h before -> refunded to wallet (balance 0 -> 15,000)
    const cancelRes = await cancellationService.cancelByCustomer(appt1, {
      reason: 'لغو زودهنگام',
      now: new Date(start1.getTime() - 4 * HOUR_MS),
    });
    assert.equal(cancelRes.depositRefunded, true);
    assert.equal(cancelRes.refundAmount, 15000);
    assert.equal(cancelRes.refundDestination, 'wallet');
    assert.equal(appt1.cancellation.refundDestination, 'wallet');
    assert.equal((await walletService.getBalance(userId)).balance, 15000);

    // Second booking -> pay from wallet (15k -> 0), then emergency cancel refunds back to wallet (0 -> 15k)
    const start2 = dateTimeFromTehran(openDayKeyAhead(2), 12 * 60);
    const appt2 = await appointmentService.create({
      customerId: userId,
      barberId: '507f1f77bcf86cd799439002',
      serviceId: '507f1f77bcf86cd799439004',
      start: start2,
    });
    await appointmentService.pay(appt2, { method: 'wallet' });
    assert.equal((await walletService.getBalance(userId)).balance, 0);

    const emRes = await cancellationService.emergencyCancel(appt2, {
      actorRole: ['shopOwner'],
      reason: 'تعطیلی اضطراری برق',
    });
    assert.equal(emRes.depositRefunded, true);
    assert.equal(emRes.refundDestination, 'wallet');
    assert.equal((await walletService.getBalance(userId)).balance, 15000);
  });

  it('نگه‌داشت منقضی‌شده هنگام پرداخت با کیف پول، موجودی را کسر نمی‌کند و ۴۰۹ HOLD_EXPIRED می‌دهد', async () => {
    const userId = '507f1f77bcf86cd799439003';
    await walletService.topUp(userId, { amount: 50000, actorUserId: userId });

    const start = dateTimeFromTehran(openDayKeyAhead(3), 10 * 60);
    const appt = await appointmentService.create({
      customerId: userId,
      barberId: '507f1f77bcf86cd799439002',
      serviceId: '507f1f77bcf86cd799439004',
      start,
    });
    appt.heldUntil = new Date(Date.now() - 1000);

    await assert.rejects(
      appointmentService.pay(appt, { method: 'wallet' }),
      (e) => e.statusCode === 409 && e.code === 'HOLD_EXPIRED',
    );
    assert.equal((await walletService.getBalance(userId)).balance, 50000);
  });

  it('تعدیل دستی کیف پول توسط ادمین (مثبت و منفی) در دفترکل ثبت می‌شود', async () => {
    const userId = '507f1f77bcf86cd799439003';
    const adminId = '507f1f77bcf86cd799439090';

    const inc = await walletService.adjust(userId, {
      amount: 25000,
      reason: 'جبران خسارت لغو نوبت',
      actorUserId: adminId,
    });
    assert.equal(inc.balance, 25000);
    assert.equal(inc.transaction.type, 'adjustment');

    const dec = await walletService.adjust(userId, {
      amount: -10000,
      reason: 'اصلاح تراکنش تکراری',
      actorUserId: adminId,
    });
    assert.equal(dec.balance, 15000);
    assert.equal(dec.transaction.signedAmount, -10000);
  });
});
