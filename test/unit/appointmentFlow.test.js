'use strict';

const assert = require('node:assert/strict');
const {
  normalizeStatus,
  canTransition,
  assertTransition,
  isActiveHold,
} = require('../../src/helpers/appointmentFlow');

describe('ماشین وضعیت نوبت (appointmentFlow)', () => {
  it('وضعیت‌های قدیمی pendingPayment و booked را به held و confirmed نرمال می‌کند', () => {
    assert.equal(normalizeStatus('pendingPayment'), 'held');
    assert.equal(normalizeStatus('booked'), 'confirmed');
    assert.equal(normalizeStatus('held'), 'held');
    assert.equal(normalizeStatus('confirmed'), 'confirmed');
    assert.equal(normalizeStatus('arrived'), 'arrived');
    assert.equal(normalizeStatus('inProgress'), 'inProgress');
    assert.equal(normalizeStatus('completed'), 'completed');
    assert.equal(normalizeStatus('expired'), 'expired');
    assert.equal(normalizeStatus('cancelled'), 'cancelled');
    assert.equal(normalizeStatus('noShow'), 'noShow');
  });

  it('تمام گذارهای مجاز بین وضعیت‌ها را می‌پذیرد', () => {
    assert.equal(canTransition('held', 'confirmed'), true);
    assert.equal(canTransition('held', 'expired'), true);
    assert.equal(canTransition('held', 'cancelled'), true);
    assert.equal(canTransition('pendingPayment', 'booked'), true);

    assert.equal(canTransition('confirmed', 'arrived'), true);
    assert.equal(canTransition('confirmed', 'inProgress'), true);
    assert.equal(canTransition('confirmed', 'cancelled'), true);
    assert.equal(canTransition('confirmed', 'noShow'), true);
    assert.equal(canTransition('booked', 'arrived'), true);

    assert.equal(canTransition('arrived', 'inProgress'), true);
    assert.equal(canTransition('arrived', 'cancelled'), true);

    assert.equal(canTransition('inProgress', 'completed'), true);
    assert.equal(canTransition('inProgress', 'cancelled'), true);

    assert.equal(canTransition('noShow', 'arrived'), true);
  });

  it('گذارهای غیرمجاز و خروج از وضعیت‌های پایانی را رد می‌کند', () => {
    assert.equal(canTransition('held', 'inProgress'), false);
    assert.equal(canTransition('held', 'completed'), false);
    assert.equal(canTransition('confirmed', 'completed'), false);
    assert.equal(canTransition('arrived', 'noShow'), false);
    assert.equal(canTransition('inProgress', 'arrived'), false);
    assert.equal(canTransition('noShow', 'completed'), false);

    for (const terminal of ['completed', 'expired', 'cancelled']) {
      for (const target of ['held', 'confirmed', 'arrived', 'inProgress', 'completed', 'expired', 'cancelled', 'noShow']) {
        assert.equal(canTransition(terminal, target), false);
      }
    }

    assert.throws(
      () => assertTransition('completed', 'cancelled'),
      (e) => e.statusCode === 409 && e.code === 'INVALID_STATUS_TRANSITION',
    );
    assert.throws(
      () => assertTransition('held', 'inProgress'),
      (e) => e.statusCode === 409 && e.code === 'INVALID_STATUS_TRANSITION',
    );
  });

  it('isActiveHold: تنها نگه‌داشت‌های منقضی‌نشده را فعال می‌داند', () => {
    const now = new Date('2026-06-01T10:00:00.000Z');
    const future = new Date('2026-06-01T10:05:00.000Z');
    const past = new Date('2026-06-01T09:59:59.000Z');

    assert.equal(isActiveHold({ status: 'held', heldUntil: future }, now), true);
    assert.equal(isActiveHold({ status: 'pendingPayment', heldUntil: future }, now), true);
    assert.equal(isActiveHold({ status: 'held', heldUntil: now }, now), false);
    assert.equal(isActiveHold({ status: 'held', heldUntil: past }, now), false);
    assert.equal(isActiveHold({ status: 'confirmed', heldUntil: future }, now), false);
    assert.equal(isActiveHold({ status: 'expired', heldUntil: future }, now), false);
    assert.equal(isActiveHold(null, now), false);
  });
});
