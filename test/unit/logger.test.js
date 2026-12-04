'use strict';

const assert = require('node:assert/strict');
const { createLogger } = require('../../src/helpers/logger');

function capture(opts = {}) {
  const lines = [];
  const stream = { write: (s) => lines.push(JSON.parse(s)) };
  const logger = createLogger({ stream, now: () => new Date('2026-11-05T20:00:00Z'), ...opts });
  return { logger, lines };
}

describe('logger', () => {
  it('پیام ساده با level و time', () => {
    const { logger, lines } = capture();
    logger.info('سلام');
    assert.deepEqual(lines[0], { level: 'info', time: '2026-11-05T20:00:00.000Z', msg: 'سلام' });
  });

  it('سطح پایین‌تر از آستانه نوشته نمی‌شود', () => {
    const { logger, lines } = capture({ level: 'warn' });
    logger.debug('a');
    logger.info('b');
    logger.warn('c');
    assert.equal(lines.length, 1);
    assert.equal(lines[0].msg, 'c');
  });

  it('silent هیچ‌چیز نمی‌نویسد', () => {
    const { logger, lines } = capture({ level: 'silent' });
    logger.error('x');
    assert.equal(lines.length, 0);
  });

  it('آبجکت + پیام', () => {
    const { logger, lines } = capture();
    logger.info({ appointmentId: 'a1' }, 'ok');
    assert.equal(lines[0].appointmentId, 'a1');
    assert.equal(lines[0].msg, 'ok');
  });

  it('Error سریالایز می‌شود (هم مستقیم و هم داخل err)', () => {
    const { logger, lines } = capture();
    logger.error(new Error('boom'), 'm1');
    logger.error({ err: new Error('boom2') }, 'm2');
    assert.equal(lines[0].err.message, 'boom');
    assert.ok(lines[0].err.stack);
    assert.equal(lines[1].err.message, 'boom2');
  });

  it('child فیلدها را به ارث می‌برد', () => {
    const { logger, lines } = capture({ base: { app: 'x' } });
    logger.child({ module: 'audit' }).info('hi');
    assert.equal(lines[0].app, 'x');
    assert.equal(lines[0].module, 'audit');
  });

  it('getContext (مثل requestId) به هر خط اضافه می‌شود', () => {
    const { logger, lines } = capture({ getContext: () => ({ requestId: 'r-1' }) });
    logger.info('hi');
    assert.equal(lines[0].requestId, 'r-1');
  });

  it('payload غیرقابل سریالایز (حلقوی) لاگر را نمی‌شکند', () => {
    const { logger, lines } = capture();
    const loop = {};
    loop.self = loop;
    assert.doesNotThrow(() => logger.info(loop, 'circular'));
    assert.equal(lines[0].logError, 'unserializable log payload');
  });

  it('حالت pretty: هر مسیر استک در خط جداگانه با فرمت قابل کلیک file:line:col چاپ می‌شود', () => {
    const out = [];
    const logger = createLogger({
      format: 'pretty',
      color: false,
      stream: { write: (s) => out.push(s) },
      now: () => new Date('2026-11-05T20:00:00Z'),
    });

    const err = new Error('boom pretty');
    logger.error({ err, code: 'INTERNAL_ERROR' }, 'unhandled error');

    const text = out.join('');
    const lines = text.trim().split('\n');
    assert.ok(lines.length >= 3);
    assert.match(lines[0], /ERROR\s+unhandled error/);
    assert.match(lines[1], /Error: boom pretty/);
    assert.ok(lines.some((l) => /test\/unit\/logger\.test\.js:\d+:\d+/.test(l)));
  });

  it('حالت pretty: لاگ درخواست HTTP خوانا و تک‌خطی است', () => {
    const out = [];
    const logger = createLogger({
      format: 'pretty',
      color: false,
      stream: { write: (s) => out.push(s) },
      now: () => new Date('2026-11-05T20:00:00Z'),
    });
    logger.info({ method: 'POST', url: '/api/auth/verify', status: 200, durationMs: 12.5 }, 'request');
    assert.match(out[0], /INFO\s+POST\s+\/api\/auth\/verify\s+200\s+12\.5ms/);
  });
});
