'use strict';

const { EventEmitter } = require('node:events');

function createFakeRes() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headersSent = false;
  res.headers = {};
  res.body = undefined;
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.body = body;
    res.headersSent = true;
    return res;
  };
  res.cookies = {};
  res.cookie = (name, value, options) => {
    res.cookies[name] = { value, options };
  };
  res.clearCookie = (name) => {
    delete res.cookies[name];
    res.clearedCookies = [...(res.clearedCookies ?? []), name];
  };
  res.setHeader = (key, value) => {
    res.headers[key.toLowerCase()] = value;
  };
  return res;
}

function createFakeReq({ headers = {}, ...rest } = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { method: 'GET', path: '/x', originalUrl: '/x', get: (name) => lower[name.toLowerCase()], ...rest };
}

function mockLogger() {
  const { logger } = require('../../src/helpers/logger');
  logger.calls = [];
  for (const level of ['debug', 'info', 'warn', 'error']) {
    logger[level] = (...args) => logger.calls.push({ level, args });
  }
  return logger;
}

function createFakeRedis() {
  const store = new Map();
  const fake = {
    now: 0,
    store,
    _live(key) {
      const e = store.get(key);
      if (e && e.expiresAt !== null && e.expiresAt <= fake.now) store.delete(key);
      return store.get(key);
    },
    async set(key, value, ...opts) {
      let ex = null;
      let nx = false;
      for (let i = 0; i < opts.length; i += 1) {
        if (opts[i] === 'EX') ex = opts[(i += 1)];
        if (opts[i] === 'PX') ex = opts[(i += 1)] / 1000;
        if (opts[i] === 'NX') nx = true;
      }
      if (nx && fake._live(key)) return null;
      store.set(key, { value: String(value), expiresAt: ex === null ? null : fake.now + ex });
      return 'OK';
    },
    async get(key) {
      return fake._live(key)?.value ?? null;
    },
    async del(...keys) {
      return keys.filter((k) => store.delete(k)).length;
    },
    async eval(script, numKeys, key, token, ttlMs) {
      if (fake._live(key)?.value !== token) return 0;
      if (script.includes('pexpire')) {
        fake._live(key).expiresAt = fake.now + Number(ttlMs) / 1000;
        return 1;
      }
      store.delete(key);
      return 1;
    },
    async incr(key) {
      const e = fake._live(key);
      const next = Number(e?.value ?? 0) + 1;
      store.set(key, { value: String(next), expiresAt: e?.expiresAt ?? null });
      return next;
    },
    async expire(key, seconds) {
      const e = fake._live(key);
      if (e) e.expiresAt = fake.now + seconds;
    },
    async ttl(key) {
      const e = fake._live(key);
      if (!e) return -2;
      return e.expiresAt === null ? -1 : e.expiresAt - fake.now;
    },
  };
  return fake;
}

function stubModule(pathFromSrc, exports) {
  const file = require.resolve(require('node:path').join(__dirname, '../../src', pathFromSrc));
  require.cache[file] = { id: file, filename: file, loaded: true, exports, children: [], paths: [] };
}

function isolateModules(stubs = {}) {
  const path = require('node:path');
  const src = path.join(__dirname, '../../src');
  const dirs = ['services', 'models', 'controllers', 'db', 'middlewares', 'jobs'].map((d) => path.join(src, d) + path.sep);
  const isolated = (file) => dirs.some((d) => file.startsWith(d));

  const saved = new Map();
  for (const file of Object.keys(require.cache)) {
    if (!isolated(file)) continue;
    saved.set(file, require.cache[file]);
    delete require.cache[file];
  }
  for (const [pathFromSrc, exports] of Object.entries(stubs)) stubModule(pathFromSrc, exports);

  return function restore() {
    for (const file of Object.keys(require.cache)) if (isolated(file)) delete require.cache[file];
    for (const [file, entry] of saved) require.cache[file] = entry;
  };
}

module.exports = { createFakeRes, createFakeReq, mockLogger, createFakeRedis, stubModule, isolateModules };
