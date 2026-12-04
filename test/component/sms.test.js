'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');

describe('sms.sendOtp', () => {
  let behavior;
  let originalLoad;
  let sms;
  let savedSender;
  let savedKey;

  const fakePkg = { KavenegarApi: () => ({ Send: (options, cb) => behavior(options, cb) }) };
  const fakeConfig = { isProd: true, smsEnabled: true };

  before(() => {
    savedSender = process.env.SMS_SENDER;
    savedKey = process.env.KAVENEGAR_API_KEY;
    process.env.SMS_SENDER = '10000';
    process.env.KAVENEGAR_API_KEY = 'k';

    originalLoad = Module._load;
    Module._load = function (request, ...rest) {
      if (request === 'kavenegar') return fakePkg;
      if (request === '../config') return { config: fakeConfig };
      return originalLoad.call(this, request, ...rest);
    };

    delete require.cache[require.resolve('../../src/services/sms')];
    sms = require('../../src/services/sms');
  });

  after(() => {
    Module._load = originalLoad;
    delete require.cache[require.resolve('../../src/services/sms')];
    if (savedSender === undefined) delete process.env.SMS_SENDER;
    else process.env.SMS_SENDER = savedSender;
    if (savedKey === undefined) delete process.env.KAVENEGAR_API_KEY;
    else process.env.KAVENEGAR_API_KEY = savedKey;
  });

  it('موفق: با فرستنده و گیرنده درست صدا زده می‌شود و کد در پیام هست', async () => {
    let seen;
    behavior = (options, cb) => {
      seen = options;
      cb([{ messageid: 1 }], 200, 'ok');
    };
    await sms.sendOtp('09121234567', '54321');
    assert.equal(seen.receptor, '09121234567');
    assert.equal(seen.sender, '10000');
    assert.match(seen.message, /54321/);
  });

  it('خطای سرویس‌دهنده (status غیر ۲۰۰) به بالا می‌رسد', async () => {
    behavior = (_o, cb) => cb(undefined, 411, 'bad receptor');
    await assert.rejects(
      sms.sendOtp('09121234567', '54321'),
      (e) => /status 411/.test(e.message) && e.providerMessage === 'bad receptor',
    );
  });
});
