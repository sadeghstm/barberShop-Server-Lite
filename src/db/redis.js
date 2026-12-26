'use strict';

const Redis = require('ioredis');
const { config } = require('../config');
const { logger } = require('../helpers/logger');

const STARTUP_TIMEOUT_MS = 1500;

// In-memory fallback store when Redis TCP connection is unavailable (e.g. AI Studio container)
const store = new Map();

function liveEntry(key) {
  const entry = store.get(key);
  if (entry && entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  return entry;
}

const memoryRedis = {
  status: 'ready',
  store,
  on: () => memoryRedis,
  connect: async () => undefined,
  ping: async () => 'PONG',
  quit: async () => 'OK',
  disconnect: () => undefined,
  get: async (k) => liveEntry(k)?.value ?? null,
  set: async (k, v, ...opts) => {
    let ttlMs = null;
    let nx = false;
    for (let i = 0; i < opts.length; i += 1) {
      const opt = String(opts[i]).toUpperCase();
      if (opt === 'EX') {
        ttlMs = Number(opts[i + 1]) * 1000;
        i += 1;
      } else if (opt === 'PX') {
        ttlMs = Number(opts[i + 1]);
        i += 1;
      } else if (opt === 'NX') {
        nx = true;
      }
    }
    if (nx && liveEntry(k)) return null;
    store.set(k, {
      value: String(v),
      expiresAt: ttlMs === null ? null : Date.now() + ttlMs,
    });
    return 'OK';
  },
  del: async (...keys) => {
    let deleted = 0;
    for (const k of keys) {
      if (store.delete(k)) deleted += 1;
    }
    return deleted;
  },
  incr: async (k) => {
    const existing = liveEntry(k);
    const next = (Number(existing?.value) || 0) + 1;
    store.set(k, {
      value: String(next),
      expiresAt: existing?.expiresAt ?? null,
    });
    return next;
  },
  expire: async (k, seconds) => {
    const existing = liveEntry(k);
    if (!existing) return 0;
    existing.expiresAt = Date.now() + Number(seconds) * 1000;
    return 1;
  },
  ttl: async (k) => {
    const existing = liveEntry(k);
    if (!existing) return -2;
    if (existing.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((existing.expiresAt - Date.now()) / 1000));
  },
  eval: async (script, _numKeys, key, token, ttlMs) => {
    const existing = liveEntry(key);
    if (!existing || existing.value !== String(token)) return 0;
    if (script.includes('pexpire')) {
      existing.expiresAt = Date.now() + Number(ttlMs);
      return 1;
    }
    store.delete(key);
    return 1;
  },
};

let activeClient = memoryRedis;

const redis = new Proxy(memoryRedis, {
  get(_target, prop) {
    const val = activeClient[prop];
    return typeof val === 'function' ? val.bind(activeClient) : val;
  },
});

async function connectRedis() {
  const client = new Redis(config.redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: STARTUP_TIMEOUT_MS,
    retryStrategy: () => null,
  });

  client.on('error', () => {});

  let timer;
  try {
    await Promise.race([
      client.connect(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('redis connect timeout')), STARTUP_TIMEOUT_MS);
      }),
    ]);
    client.on('error', (err) => logger.error({ err }, 'redis error'));
    client.on('reconnecting', () => logger.warn('redis reconnecting'));
    activeClient = client;
    logger.info('redis ready');
  } catch (err) {
    client.disconnect();
    if (config.isProd) throw err;
    activeClient = memoryRedis;
    logger.warn('Redis not connected — using in-memory mock');
  } finally {
    clearTimeout(timer);
  }
}

async function pingRedis() {
  return (await redis.ping()) === 'PONG';
}

async function closeRedis() {
  if (activeClient === memoryRedis || activeClient.status === 'end') return;
  try {
    await activeClient.quit();
  } catch {
    activeClient.disconnect();
  }
}

module.exports = { redis, connectRedis, pingRedis, closeRedis };


