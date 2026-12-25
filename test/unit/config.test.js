'use strict';

const assert = require('node:assert/strict');
const { loadConfig } = require('../../src/config');

const PROD = { NODE_ENV: 'production', MONGO_URI: 'mongodb://db/x', REDIS_URL: 'redis://r' };

describe('config', () => {
  it('مقادیر پیش‌فرض development', () => {
    const c = loadConfig({});
    assert.equal(c.env, 'development');
    assert.equal(c.port, 3000);
    assert.equal(c.logLevel, 'debug');
    assert.equal(c.smsEnabled, false);
    assert.equal(c.depositPercent, 15);
    assert.match(c.mongoUri, /^mongodb:\/\//);
    assert.match(c.redisUrl, /^redis:\/\//);
  });

  it('در محیط test لاگ silent است', () => {
    assert.equal(loadConfig({ NODE_ENV: 'test' }).logLevel, 'silent');
  });

  it('production بدون MONGO_URI و REDIS_URL خطا می‌دهد', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /MONGO_URI[\s\S]*REDIS_URL/);
  });

  it('production بدون SMS_ENABLED بدون نیاز به کاوه‌نگار بالا می‌آید', () => {
    const c = loadConfig(PROD);
    assert.equal(c.isProd, true);
    assert.equal(c.smsEnabled, false);
    assert.equal(c.devOtpCode, undefined);
    assert.equal(loadConfig({ ...PROD, DEV_OTP_CODE: '54321' }).devOtpCode, undefined);
    assert.equal(c.logLevel, 'info');
  });

  it('پیامک: فقط وقتی SMS_ENABLED=true باشد کلید و فرستنده الزامی است', () => {
    assert.throws(() => loadConfig({ ...PROD, SMS_ENABLED: 'true' }), /KAVENEGAR_API_KEY/);
    assert.throws(() => loadConfig({ ...PROD, SMS_ENABLED: 'true', KAVENEGAR_API_KEY: 'k' }), /SMS_SENDER/);
    const c = loadConfig({ ...PROD, SMS_ENABLED: 'true', KAVENEGAR_API_KEY: 'k', SMS_SENDER: '10000' });
    assert.equal(c.smsEnabled, true);
    assert.equal(c.devOtpCode, undefined);
  });

  it('پیامک: در test هرگز فعال نمی‌شود', () => {
    assert.doesNotThrow(() => loadConfig({ NODE_ENV: 'test', SMS_ENABLED: 'true' }));
  });

  it('همه خطاها یک‌جا گزارش می‌شوند', () => {
    assert.throws(
      () => loadConfig({ PORT: 'abc', LOG_LEVEL: 'loud' }),
      (e) => /PORT/.test(e.message) && /LOG_LEVEL/.test(e.message),
    );
  });

  it('PORT خارج از بازه رد می‌شود', () => {
    assert.throws(() => loadConfig({ PORT: '70000' }), /PORT/);
  });

  it('خروجی freeze شده است', () => {
    assert.equal(Object.isFrozen(loadConfig({})), true);
  });
});
