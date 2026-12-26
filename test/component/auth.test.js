'use strict';

const assert = require('node:assert/strict');
const { createFakeRes, createFakeReq, mockLogger, createFakeRedis, isolateModules } = require('../helpers/fakes');
const { AppError } = require('../../src/helpers/AppError');

const MOBILE = '09121234567';

describe('احراز هویت (OTP، نشست، نقش‌ها)', () => {
  let restore;
  let redis;
  let otp;
  let session;
  let authController;
  let authenticate;
  let optionalAuthenticate;
  let requireRole;
  let requireShopAccess;
  let User;

  const users = new Map();
  const barbers = [];
  const audits = [];
  let nextId = 1;

  const reqWith = (body, extra = {}) => createFakeReq({ body, audit: async (e) => audits.push(e), cookies: {}, ...extra });

  before(() => {
    redis = createFakeRedis();
    User = {
      findOne: async (filter) =>
        (filter.mobile
          ? users.get(filter.mobile)
          : [...users.values()].find((u) => u.referralCode === filter.referralCode && u.isActive === filter.isActive)) ?? null,
      findById: async (id) => [...users.values()].find((u) => u._id === id) ?? null,
      create: async ({ mobile, referredBy }) => {
        const user = { _id: `u${nextId++}`, mobile, name: '', roles: ['customer'], isActive: true, referralCode: `CODE${nextId}`, referredBy };
        users.set(mobile, user);
        return user;
      },
    };
    const Barber = { findOne: async ({ userId }) => barbers.find((b) => b.userId === userId && b.isActive) ?? null };

    restore = isolateModules({
      'db/redis.js': { redis },
      'models/User.js': User,
      'models/Barber.js': Barber,
    });

    mockLogger();
    otp = require('../../src/services/otp');
    session = require('../../src/services/session');
    authController = require('../../src/controllers/auth');
    ({ authenticate, optionalAuthenticate, requireRole, requireShopAccess } = require('../../src/middlewares/auth'));
  });

  after(() => {
    restore?.();
  });

  beforeEach(() => {
    redis.store.clear();
    redis.now = 0;
    users.clear();
    barbers.length = 0;
    audits.length = 0;
    nextId = 1;
  });

  async function login(mobile = MOBILE) {
    redis.now += 100;
    await otp.send(mobile);
    const res = createFakeRes();
    await authController.verify(reqWith({ mobile, code: '12345' }), res);
    return res.cookies.token.value;
  }

  it('send-otp: کد ساخته می‌شود و فاصله ۶۰ ثانیه‌ای بین درخواست‌ها رعایت می‌شود', async () => {
    const res = createFakeRes();
    await authController.sendOtp(reqWith({ mobile: '۰۹۱۲۱۲۳۴۵۶۷' }), res);
    assert.equal(res.body.expiresInSeconds, 120);

    await assert.rejects(otp.send(MOBILE), (e) => e.statusCode === 429);
    redis.now = 61;
    await otp.send(MOBILE);
  });

  it('send-otp: موبایل نامعتبر ۴۲۲ می‌دهد', async () => {
    await assert.rejects(authController.sendOtp(reqWith({ mobile: '123' }), createFakeRes()), (e) => e.statusCode === 422);
  });

  it('کد خام در ردیس ذخیره نمی‌شود', async () => {
    await otp.send(MOBILE);
    const stored = await redis.get(`otp:code:${MOBILE}`);
    assert.notEqual(stored, '12345');
    assert.match(stored, /^[0-9a-f]{64}$/);
  });

  it('verify: کد درست یک‌بار مصرف است', async () => {
    await otp.send(MOBILE);
    await otp.verify(MOBILE, '12345');
    await assert.rejects(otp.verify(MOBILE, '12345'), (e) => e.code === 'BAD_REQUEST');
  });

  it('verify: concurrent requests can consume an OTP only once', async () => {
    await otp.send(MOBILE);
    const results = await Promise.allSettled([otp.verify(MOBILE, '12345'), otp.verify(MOBILE, '12345')]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  });

  it('verify: کد منقضی‌شده بعد از ۱۲۰ ثانیه رد می‌شود', async () => {
    await otp.send(MOBILE);
    redis.now = 121;
    await assert.rejects(otp.verify(MOBILE, '12345'), (e) => /منقضی/.test(e.message));
  });

  it('verify: بعد از ۵ حدس نادرست حتی کد درست هم رد می‌شود', async () => {
    await otp.send(MOBILE);
    for (let i = 0; i < 5; i += 1) await assert.rejects(otp.verify(MOBILE, '00000'), (e) => e.statusCode === 400);
    await assert.rejects(otp.verify(MOBILE, '12345'), (e) => e.statusCode === 429);
  });

  it('verify: کاربر جدید ساخته، ثبت در auditLogs، و کوکی httpOnly گذاشته می‌شود', async () => {
    await otp.send(MOBILE);
    const res = createFakeRes();
    await authController.verify(reqWith({ mobile: MOBILE, code: '۱۲۳۴۵' }), res);

    assert.equal(res.body.isNew, true);
    assert.equal(res.body.user.activeRole, 'customer');
    assert.equal(res.cookies.token.options.httpOnly, true);
    assert.equal(res.cookies.token.options.sameSite, 'lax');
    assert.equal(audits[0].action, 'user.register');
    assert.equal(audits[0].actor.role, 'customer');
  });

  it('verify: ورود دوم کاربر را دوباره نمی‌سازد', async () => {
    for (let i = 0; i < 2; i += 1) {
      redis.now += 100;
      await otp.send(MOBILE);
      const res = createFakeRes();
      await authController.verify(reqWith({ mobile: MOBILE, code: '12345' }), res);
      assert.equal(res.body.isNew, i === 0);
    }
    assert.equal(users.size, 1);
    assert.equal(audits.length, 1);
  });

  it('verify: کد با فرمت نادرست ۴۲۲ و کاربر غیرفعال ۴۰۳', async () => {
    await assert.rejects(authController.verify(reqWith({ mobile: MOBILE, code: '12' }), createFakeRes()), (e) => e.statusCode === 422);

    await otp.send(MOBILE);
    await User.create({ mobile: MOBILE });
    users.get(MOBILE).isActive = false;
    await assert.rejects(authController.verify(reqWith({ mobile: MOBILE, code: '12345' }), createFakeRes()), (e) => e.statusCode === 403);
  });

  it('نشست: توکن هش‌شده ذخیره می‌شود و با logout از بین می‌رود', async () => {
    const token = await login();
    assert.equal([...redis.store.keys()].some((k) => k.includes(token)), false);

    const res = createFakeRes();
    await authController.logout(reqWith({}, { cookies: { token } }), res);
    assert.equal(await session.getUserId(token), null);
    assert.deepEqual(res.clearedCookies, ['token']);
  });

  it('authenticate: بدون کوکی یا با توکن اشتباه ۴۰۱', async () => {
    await assert.rejects(authenticate(reqWith({}), {}, () => {}), (e) => e.statusCode === 401);
    await assert.rejects(authenticate(reqWith({}, { cookies: { token: 'fake' } }), {}, () => {}), (e) => e.statusCode === 401);
  });

  it('authenticate و تغییر نقش: کاربر چندنقشی با customer شروع می‌کند و می‌تواند به نقش‌های مجازش تغییر دهد', async () => {
    const token = await login();
    const req = reqWith({}, { cookies: { token } });
    await authenticate(req, {}, () => {});
    assert.equal(req.auth.role, 'customer');
    assert.equal(req.auth.activeRole, 'customer');
    assert.equal(req.auth.canSwitchRole, false);
    assert.equal(req.auth.shopId, null);

    barbers.push({ _id: 'b1', userId: users.get(MOBILE)._id, shopId: 's1', isOwner: true, isActive: true });
    const req2 = reqWith({}, { cookies: { token } });
    await authenticate(req2, {}, () => {});
    assert.equal(req2.auth.role, 'shopOwner');
    assert.equal(req2.auth.activeRole, 'customer');
    assert.equal(req2.auth.canSwitchRole, true);
    assert.equal(req2.auth.shopId, 's1');
    assert.ok(req2.auth.roles.includes('barber'));

    // Switch to shopOwner
    const switchRes = createFakeRes();
    await authController.switchRole(reqWith({ role: 'shopOwner' }, { cookies: { token }, auth: req2.auth }), switchRes);
    assert.equal(switchRes.body.user.activeRole, 'shopOwner');

    // Persisted in session
    const req3 = reqWith({}, { cookies: { token } });
    await authenticate(req3, {}, () => {});
    assert.equal(req3.auth.activeRole, 'shopOwner');

    // Switching to an unowned role fails with 403
    await assert.rejects(
      authController.switchRole(reqWith({ role: 'admin' }, { cookies: { token }, auth: req3.auth }), createFakeRes()),
      (e) => e.statusCode === 403,
    );
  });

  it('authenticate: کاربر غیرفعال‌شده بعد از ورود هم رد می‌شود', async () => {
    const token = await login();
    users.get(MOBILE).isActive = false;
    await assert.rejects(authenticate(reqWith({}, { cookies: { token } }), {}, () => {}), (e) => e.statusCode === 401);
  });

  it('requireRole: فقط نقش مجاز رد می‌شود', () => {
    const guard = requireRole('admin', 'superAdmin');
    let passed = false;
    guard({ auth: { roles: ['admin', 'customer'] } }, {}, () => (passed = true));
    assert.equal(passed, true);
    assert.throws(() => guard({ auth: { roles: ['barber', 'customer'] } }, {}, () => {}), (e) => e instanceof AppError && e.statusCode === 403);
  });

  it('requireShopAccess: ادمین همه‌جا، مالک/آرایشگر فقط آرایشگاه خودش', () => {
    const guard = requireShopAccess();
    const run = (auth, shopId) => {
      let passed = false;
      guard({ auth, params: { shopId } }, {}, () => (passed = true));
      return passed;
    };
    assert.equal(run({ roles: ['admin'], shopId: null }, 's9'), true);
    assert.equal(run({ roles: ['barber'], shopId: 's1' }, 's1'), true);
    assert.throws(() => run({ roles: ['shopOwner', 'barber'], shopId: 's1' }, 's2'), (e) => e.statusCode === 403);
    assert.throws(() => run({ roles: ['customer'], shopId: null }, 's1'), (e) => e.statusCode === 403);
  });

  it('optionalAuthenticate: بدون ورود یا با کوکی جعلی ادامه می‌دهد و req.auth نمی‌گذارد؛ با ورود می‌گذارد', async () => {
    const anonymous = reqWith({});
    let passed = false;
    await optionalAuthenticate(anonymous, {}, () => (passed = true));
    assert.equal(passed, true);
    assert.equal(anonymous.auth, undefined);

    const fake = reqWith({}, { cookies: { token: 'fake' } });
    await optionalAuthenticate(fake, {}, () => {});
    assert.equal(fake.auth, undefined);

    const token = await login();
    const known = reqWith({}, { cookies: { token } });
    await optionalAuthenticate(known, {}, () => {});
    assert.equal(known.auth.mobile, MOBILE);
  });

  it('ترکیب مالک-یا-ادمین (قیمت و خدمات): فقط مالک همان آرایشگاه و ادمین؛ نه آرایشگر عادی، نه مالک آرایشگاه دیگر', () => {
    const roleGuard = requireRole('shopOwner', 'admin', 'superAdmin');
    const shopGuard = requireShopAccess();
    const allowed = (auth) => {
      const req = { auth: { barberId: null, shopId: null, ...auth }, params: { shopId: 's1' } };
      let passed = false;
      roleGuard(req, {}, () => shopGuard(req, {}, () => (passed = true)));
      return passed;
    };
    assert.equal(allowed({ roles: ['barber', 'shopOwner'], shopId: 's1' }), true);
    assert.equal(allowed({ roles: ['admin', 'customer'] }), true);
    assert.equal(allowed({ roles: ['superAdmin', 'customer'] }), true);
    const denied = (auth) => assert.throws(() => allowed(auth), (e) => e.statusCode === 403);
    denied({ roles: ['barber'], shopId: 's1' });
    denied({ roles: ['barber', 'shopOwner'], shopId: 's2' });
    denied({ roles: ['customer'] });
  });
});
