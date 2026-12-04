'use strict';

const assert = require('node:assert/strict');
const { dayRange } = require('../../src/helpers/dayRange');

describe('dayRange', () => {
  it('روز تهران یعنی از ۲۰:۳۰ شب قبل (UTC) تا ۲۴ ساعت بعد', () => {
    const { from, to } = dayRange('2026-11-10');
    assert.equal(from.toISOString(), '2026-11-09T20:30:00.000Z');
    assert.equal(to.toISOString(), '2026-11-10T20:30:00.000Z');
  });
});
