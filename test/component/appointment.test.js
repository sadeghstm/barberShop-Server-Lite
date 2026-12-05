'use strict';

const assert = require('node:assert/strict');
const { isolateModules, createFakeRedis } = require('../helpers/fakes');

const GRID = 5 * 60 * 1000;
const inHours = (h) => new Date(Math.ceil((Date.now() + h * 3600 * 1000) / GRID) * GRID);

describe('سرویس نوبت (فاز ۱)', () => {
  let restore;
  let appointmentService;
  const appointments = [];

  before(() => {
    const redis = createFakeRedis();
    restore = isolateModules({
      'db/redis.js': { redis },
      'models/Appointment.js': {
        exists: async (f) =>
          appointments.find((a) => {
            if (f._id?.$ne && a._id === f._id.$ne) return false;
            if (f.barberId && a.barberId !== f.barberId) return false;
            if (f.customerId && a.customerId !== f.customerId) return false;
            if (f.status?.$in && !f.status.$in.includes(a.status)) return false;
            if (f.start?.$lt && !(a.start < f.start.$lt)) return false;
            if (f.end?.$gt && !(a.end > f.end.$gt)) return false;
            return true;
          }) ?? null,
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
      'models/Barber.js': { findOne: async ({ _id }) => (_id === 'b1' ? { _id: 'b1', shopId: 's1', userId: 'barberUser1' } : null) },
      'models/User.js': { findById: async (id) => ({ _id: id, isActive: true }) },
      'models/Shop.js': { findOne: async ({ _id }) => (_id === 's1' ? { _id: 's1' } : null) },
      'models/Service.js': { findOne: async ({ _id }) => (_id === 'svc1' || _id === 'other' ? { _id } : null) },
      'models/BarberService.js': {
        findOne: async ({ barberId, serviceId }) => (barberId === 'b1' && serviceId === 'svc1' ? { price: 100000, durationMinutes: 30 } : null),
      },
    });
    appointmentService = require('../../src/services/appointment');
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    appointments.length = 0;
  });

  it('نوبت ساخته می‌شود؛ با بیعانه ۱۵٪ در وضعیت pendingPayment قرار می‌گیرد و با پرداخت ماک booked می‌شود', async () => {
    const start = inHours(24);
    const a = await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start });
    assert.equal(a.end.getTime() - start.getTime(), 30 * 60 * 1000);
    assert.equal(a.price, 100000);
    assert.equal(a.depositAmount, 15000);
    assert.equal(a.status, 'pendingPayment');

    await appointmentService.pay(a, { outcome: 'success' });
    assert.equal(a.status, 'booked');
    assert.equal(a.paymentStatus, 'paid');
  });

  it('آرایشگر نمی‌تواند از خودش نوبت بگیرد', async () => {
    await assert.rejects(
      appointmentService.create({ customerId: 'barberUser1', barberId: 'b1', serviceId: 'svc1', start: inHours(26) }),
      (e) => e.statusCode === 409 && e.code === 'SELF_BOOKING',
    );
  });

  it('بازه‌ی هم‌پوشان رد می‌شود (۴۰۹) ولی بازه‌ی پشت‌سرهم مجاز است', async () => {
    const start = inHours(48);
    await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start });

    const overlap = new Date(start.getTime() + 10 * 60 * 1000);
    await assert.rejects(
      appointmentService.create({ customerId: 'u2', barberId: 'b1', serviceId: 'svc1', start: overlap }),
      (e) => e.statusCode === 409 && e.code === 'SLOT_TAKEN',
    );

    const right = new Date(start.getTime() + 30 * 60 * 1000);
    await appointmentService.create({ customerId: 'u2', barberId: 'b1', serviceId: 'svc1', start: right });
  });

  it('پرداخت ناموفق نوبت را لغو و بازه را آزاد می‌کند', async () => {
    const start = inHours(60);
    const a = await appointmentService.create({ customerId: 'u3', barberId: 'b1', serviceId: 'svc1', start });
    await appointmentService.pay(a, { outcome: 'failure' });
    assert.equal(a.status, 'cancelled');
    assert.equal(a.paymentStatus, 'failed');
  });

  it('تغییر وضعیت صف: booked -> inProgress -> completed', async () => {
    const a = { start: inHours(10), status: 'booked', paymentStatus: 'paid', save: async function save() { return this; } };
    await appointmentService.changeStatus(a, 'inProgress');
    assert.equal(a.status, 'inProgress');
    await appointmentService.changeStatus(a, 'completed');
    assert.equal(a.status, 'completed');
    await assert.rejects(appointmentService.changeStatus(a, 'cancelled'), (e) => e.statusCode === 409);
  });

  it('لغو توسط مشتری بعد از شروع نوبت ممکن نیست ولی کارکنان می‌توانند', async () => {
    const past = () => ({ start: new Date(Date.now() - 1000), status: 'booked', paymentStatus: 'paid', save: async function save() { return this; } });
    await assert.rejects(appointmentService.cancel(past(), { byCustomer: true }), (e) => e.statusCode === 409);
    const a = past();
    await appointmentService.cancel(a, { byCustomer: false });
    assert.equal(a.status, 'cancelled');
    assert.equal(a.paymentStatus, 'refunded');
  });

  it('ثانیه و میلی‌ثانیه غیرصفر در start هنگام ثبت و جابه‌جایی نوبت صفر می‌شود و خطای ۴۲۲ نمی‌دهد', async () => {
    const baseStart = inHours(24);
    const startWithSeconds = new Date(baseStart.getTime() + 37 * 1000 + 450);
    const a = await appointmentService.create({ customerId: 'u1', barberId: 'b1', serviceId: 'svc1', start: startWithSeconds });
    assert.equal(a.start.getTime(), baseStart.getTime());
    assert.equal(a.start.getUTCSeconds(), 0);
    assert.equal(a.start.getUTCMilliseconds(), 0);

    const nextBase = inHours(30);
    const nextWithSeconds = new Date(nextBase.getTime() + 59 * 1000 + 999);
    await appointmentService.reschedule(a, { start: nextWithSeconds, byCustomer: true });
    assert.equal(a.start.getTime(), nextBase.getTime());
  });

  it('لیست خدمات آرایشگر برای کاربر لاگین‌نشده price را null و برای کاربر لاگین‌شده مبلغ را برمی‌گرداند', async () => {
    const { createFakeReq, createFakeRes } = require('../helpers/fakes');
    const SHOP_ID = '64b7f0c2a1b2c3d4e5f60718';
    const BARBER_ID = '64b7f0c2a1b2c3d4e5f60719';
    const restoreBs = isolateModules({
      'services/barber.js': {
        getInShopOrThrow: async () => ({ _id: BARBER_ID, shopId: SHOP_ID }),
      },
      'services/barberService.js': {
        list: async () => [
          {
            serviceId: { _id: '64b7f0c2a1b2c3d4e5f60720', title: 'اصلاح سر' },
            price: 250000,
            durationMinutes: 30,
            isActive: true,
          },
        ],
      },
    });
    try {
      const barberServiceController = require('../../src/controllers/barberService');

      const anonRes = createFakeRes();
      await barberServiceController.list(createFakeReq({ params: { shopId: SHOP_ID, barberId: BARBER_ID } }), anonRes);
      assert.equal(anonRes.body.items[0].price, null);

      const authRes = createFakeRes();
      await barberServiceController.list(
        createFakeReq({ params: { shopId: SHOP_ID, barberId: BARBER_ID }, auth: { userId: 'u1' } }),
        authRes,
      );
      assert.equal(authRes.body.items[0].price, 250000);
    } finally {
      restoreBs();
    }
  });
});

