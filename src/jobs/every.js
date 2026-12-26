'use strict';

const crypto = require('node:crypto');
const { redis } = require('../db/redis');
const { logger } = require('../helpers/logger');
const { keepLockAlive } = require('../services/lock');

const RELEASE_SCRIPT = 'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

function createPeriodicJob(name, fn, { intervalMs = 30_000, lockTtlMs = 25_000 } = {}) {
  const lockKey = `job:lock:${name}`;
  let timer = null;
  let running = false;

  async function runOnce(arg = {}) {
    if (running) return { skipped: true, reason: 'in_process_busy' };
    running = true;
    const token = crypto.randomBytes(16).toString('hex');
    let lockAcquired = false;
    let stopRenewal;
    try {
      try {
        const res = await redis.set(lockKey, token, 'PX', lockTtlMs, 'NX');
        if (res !== 'OK') {
          return { skipped: true, reason: 'redis_lock_busy' };
        }
        lockAcquired = true;
        stopRenewal = keepLockAlive(lockKey, token, lockTtlMs);
      } catch (err) {
        logger.warn({ err, job: name }, 'job redis lock unavailable, skipping');
        return { skipped: true, reason: 'redis_lock_unavailable' };
      }

      return await fn(arg);
    } catch (err) {
      logger.error({ err, job: name }, 'background job failed');
      return { error: err };
    } finally {
      if (lockAcquired) {
        try {
          await stopRenewal?.();
          await redis.eval(RELEASE_SCRIPT, 1, lockKey, token);
        } catch {
          // TTL will release lock
        }
      }
      running = false;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      runOnce();
    }, intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return { name, runOnce, start, stop };
}

module.exports = { createPeriodicJob };
