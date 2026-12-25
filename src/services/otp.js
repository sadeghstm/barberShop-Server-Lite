'use strict';

const crypto = require('node:crypto');
const { config } = require('../config');
const { redis } = require('../db/redis');
const { AppError } = require('../helpers/AppError');
const sms = require('./sms');

const CODE_TTL_SECONDS = 120;
const COOLDOWN_SECONDS = 60;
const MAX_TRIES = 5;

const keys = (mobile) => ({
  code: `otp:code:${mobile}`,
  tries: `otp:tries:${mobile}`,
  cooldown: `otp:cooldown:${mobile}`,
});

const hash = (code) => crypto.createHash('sha256').update(String(code)).digest();

const generateCode = () => config.devOtpCode ?? String(crypto.randomInt(10000, 100000));

function assertOtpAvailable() {
  if (config.isProd && !config.smsEnabled) {
    throw new AppError('ارسال کد تایید در حال حاضر در دسترس نیست', { statusCode: 503, code: 'OTP_UNAVAILABLE' });
  }
}

async function send(mobile) {
  assertOtpAvailable();
  const k = keys(mobile);

  const acquired = await redis.set(k.cooldown, '1', 'EX', COOLDOWN_SECONDS, 'NX');
  if (!acquired) {
    const wait = Math.max(await redis.ttl(k.cooldown), 1);
    throw AppError.tooManyRequests(`لطفاً ${wait} ثانیه دیگر دوباره تلاش کنید`);
  }

  const code = generateCode();
  await redis.set(k.code, hash(code).toString('hex'), 'EX', CODE_TTL_SECONDS);
  await redis.del(k.tries);

  try {
    await sms.sendOtp(mobile, code);
  } catch (err) {
    await redis.del(k.code, k.cooldown);
    throw new AppError('ارسال پیامک ناموفق بود', { statusCode: 502, code: 'SMS_FAILED', cause: err });
  }
  return { expiresInSeconds: CODE_TTL_SECONDS };
}

async function verify(mobile, code) {
  assertOtpAvailable();
  const k = keys(mobile);

  const tries = await redis.incr(k.tries);
  if (tries === 1) await redis.expire(k.tries, CODE_TTL_SECONDS);
  if (tries > MAX_TRIES) {
    await redis.del(k.code);
    throw AppError.tooManyRequests('تعداد تلاش‌ها زیاد بود؛ کد جدید بگیرید');
  }

  const stored = await redis.get(k.code);
  if (!stored) throw AppError.badRequest('کد منقضی شده یا درخواست نشده است');

  if (!crypto.timingSafeEqual(Buffer.from(stored, 'hex'), hash(code))) {
    throw AppError.badRequest('کد نادرست است');
  }
  // Consume the exact verified value atomically; concurrent verification must not replay it.
  const consumed = await redis.eval(
    'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
    1, k.code, stored,
  );
  if (consumed !== 1) throw AppError.badRequest('کد منقضی شده یا درخواست نشده است');
  await redis.del(k.tries);
}

module.exports = { send, verify, CODE_TTL_SECONDS, COOLDOWN_SECONDS, MAX_TRIES };
