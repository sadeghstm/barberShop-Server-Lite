'use strict';

const assert = require('node:assert/strict');
const {
  normalizeLeaveInput,
  leavesToBusyIntervals,
  findOverlappingLeave,
  appointmentOverlapsLeave,
} = require('../../src/helpers/barberLeave');
const { dateTimeFromTehran } = require('../../src/helpers/schedule');

describe('barberLeave helper (فاز ۶)', () => {
  it('normalizeLeaveInput: مرخصی تمام‌روز و ساعتی را صحیح اعتبارسنجی می‌کند', () => {
    const full = normalizeLeaveInput({ date: '2026-12-28', isFullDay: true, reason: '  مرخصی شخصی  ' });
    assert.deepEqual(full, {
      date: '2026-12-28',
      isFullDay: true,
      startTime: null,
      endTime: null,
      reason: 'مرخصی شخصی',
    });

    const partial = normalizeLeaveInput({
      date: '2026-12-28',
      isFullDay: false,
      startTime: '14:00',
      endTime: '18:00',
      reason: 'کلاس آموزشی',
    });
    assert.equal(partial.isFullDay, false);
    assert.equal(partial.startTime, '14:00');
    assert.equal(partial.endTime, '18:00');

    assert.throws(
      () => normalizeLeaveInput({ date: '2026-12-28', isFullDay: false, startTime: '18:00', endTime: '14:00' }),
      (err) => err.statusCode === 422,
    );
    assert.throws(
      () => normalizeLeaveInput({ date: '2026-12-28', isFullDay: false, startTime: '14:03', endTime: '18:00' }),
      (err) => err.statusCode === 422,
    );
  });

  it('findOverlappingLeave و appointmentOverlapsLeave: هم‌پوشانی را دقیق تشخیص می‌دهند', () => {
    const leaves = [
      { date: '2026-12-28', isFullDay: false, startTime: '14:00', endTime: '16:00', reason: 'دکتر' },
    ];
    const intervals = leavesToBusyIntervals(leaves);
    assert.equal(intervals.length, 1);

    const overlapStart = dateTimeFromTehran('2026-12-28', 15 * 60);
    const overlapEnd = dateTimeFromTehran('2026-12-28', 15 * 60 + 30);
    assert.equal(findOverlappingLeave({ leaves, start: overlapStart, end: overlapEnd })?.reason, 'دکتر');
    assert.equal(appointmentOverlapsLeave({ start: overlapStart, end: overlapEnd }, leaves[0]), true);

    const adjStart = dateTimeFromTehran('2026-12-28', 16 * 60);
    const adjEnd = dateTimeFromTehran('2026-12-28', 16 * 60 + 30);
    assert.equal(findOverlappingLeave({ leaves, start: adjStart, end: adjEnd }), null);
    assert.equal(appointmentOverlapsLeave({ start: adjStart, end: adjEnd }, leaves[0]), false);
  });
});
