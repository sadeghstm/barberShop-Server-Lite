'use strict';

const assert = require('node:assert/strict');
const { createFakeRes, createFakeReq, mockLogger } = require('../helpers/fakes');

const ENV_KEYS = ['NODE_ENV', 'MONGO_URI', 'REDIS_URL', 'KAVENEGAR_API_KEY', 'SMS_SENDER'];
const CACHE_MODULES = [
  require.resolve('../../src/config'),
  require.resolve('../../src/helpers/logger'),
  require.resolve('../../src/middlewares/errorHandler'),
];

describe('errorHandler در production', () => {
  const savedEnv = {};
  const savedCache = new Map();
  let errorHandler;

  before(() => {
    for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
    for (const id of CACHE_MODULES) {
      if (require.cache[id]) savedCache.set(id, require.cache[id]);
      delete require.cache[id];
    }

    Object.assign(process.env, {
      NODE_ENV: 'production',
      MONGO_URI: 'mongodb://127.0.0.1:27017/x',
      REDIS_URL: 'redis://127.0.0.1:6379',
      KAVENEGAR_API_KEY: 'test-key',
      SMS_SENDER: '10000',
    });

    mockLogger();
    ({ errorHandler } = require('../../src/middlewares/errorHandler'));
  });

  after(() => {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    for (const id of CACHE_MODULES) {
      delete require.cache[id];
      if (savedCache.has(id)) require.cache[id] = savedCache.get(id);
    }
  });

  it('خطای ناشناخته در production: بدون نشت پیام و stack', () => {
    const res = createFakeRes();
    errorHandler(new Error('secret db password leaked'), createFakeReq({ id: 'req-12345678' }), res, () => {});
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error.message, 'خطای داخلی سرور');
    assert.equal(JSON.stringify(res.body).includes('secret'), false);
    assert.equal('stack' in res.body.error, false);
  });
});
