'use strict';

const crypto = require('node:crypto');
const { redis } = require('../db/redis');
const { AppError } = require('../helpers/AppError');

const RELEASE_SCRIPT = 'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withLock(key, fn, { ttlMs = 5000, retries = 8, retryDelayMs = 60 } = {}) {
  const token = crypto.randomBytes(16).toString('hex');
  let acquired = false;

  for (let i = 0; i <= retries; i += 1) {
    const res = await redis.set(key, token, 'PX', ttlMs, 'NX');
    if (res === 'OK') {
      acquired = true;
      break;
    }
    if (i < retries) await sleep(retryDelayMs);
  }

  if (!acquired) {
    throw AppError.conflict('سیستم مشغول ثبت نوبت دیگری برای این آرایشگر است؛ لطفاً چند لحظه بعد دوباره تلاش کنید', undefined, 'LOCK_BUSY');
  }

  try {
    return await fn();
  } finally {
    try {
      await redis.eval(RELEASE_SCRIPT, 1, key, token);
    } catch {
      // Lock will expire automatically via TTL
    }
  }
}

module.exports = { withLock };
