'use strict';

const assert = require('node:assert/strict');
const {
  WEEKDAYS,
  defaultWorkingHours,
  tehranWeekdayKey,
  parseClockMinutes,
  validateWorkingHours,
  validateHolidays,
  dateTimeFromTehran,
  isWithinWorkingSchedule,
  computeAvailableSlots,
} = require('../../src/helpers/schedule');

describe('schedule (ساعات کاری، تعطیلات و بازه‌های آزاد ۵ دقیقه‌ای)', () => {
  it('tehranWeekdayKey: نگاشت روز هفته بر اساس تاریخ تهران', () => {
    assert.equal(tehranWeekdayKey('2026-12-05'), 'sat');
    assert.equal(tehranWeekdayKey('2026-12-06'), 'sun');
    assert.equal(tehranWeekdayKey('2026-12-07'), 'mon');
    assert.equal(tehranWeekdayKey('2026-12-08'), 'tue');
    assert.equal(tehranWeekdayKey('2026-12-09'), 'wed');
    assert.equal(tehranWeekdayKey('2026-12-10'), 'thu');
    assert.equal(tehranWeekdayKey('2026-12-11'), 'fri');

    // 2026-12-05T21:00:00Z is 2026-12-06 00:30 in Tehran (Sunday)
    assert.equal(tehranWeekdayKey(new Date('2026-12-05T21:00:00Z')), 'sun');
  });

  it('parseClockMinutes: ساعت معتبر مضرب ۵ دقیقه و خطای ۴۲۲ برای مقادیر نامعتبر', () => {
    assert.equal(parseClockMinutes('00:00'), 0);
    assert.equal(parseClockMinutes('09:30'), 570);
    assert.equal(parseClockMinutes('24:00', { allow24: true }), 1440);

    assert.throws(() => parseClockMinutes('24:00', { allow24: false }), (e) => e.statusCode === 422);
    assert.throws(() => parseClockMinutes('09:03'), (e) => e.statusCode === 422);
    assert.throws(() => parseClockMinutes('25:00'), (e) => e.statusCode === 422);
    assert.throws(() => parseClockMinutes('9:00'), (e) => e.statusCode === 422);
  });

  it('validateWorkingHours: بازه‌های دوگانه (split intervals) را می‌پذیرد و تداخل یا خطای شبکه ۵ دقیقه‌ای را رد می‌کند', () => {
    const valid = validateWorkingHours([
      {
        day: 'sat',
        isOpen: true,
        intervals: [
          { start: '16:00', end: '21:00' },
          { start: '09:00', end: '13:00' },
        ],
      },
      { day: 'fri', isOpen: false, intervals: [] },
    ]);
    assert.equal(valid.length, 7);
    assert.deepEqual(
      valid.map((d) => d.day),
      [...WEEKDAYS],
    );
    // Intervals are sorted ascending
    assert.deepEqual(valid[0].intervals, [
      { start: '09:00', end: '13:00' },
      { start: '16:00', end: '21:00' },
    ]);

    // Overlapping intervals rejected
    assert.throws(
      () =>
        validateWorkingHours([
          {
            day: 'sat',
            isOpen: true,
            intervals: [
              { start: '09:00', end: '14:00' },
              { start: '13:30', end: '18:00' },
            ],
          },
        ]),
      (e) => e.statusCode === 422,
    );

    // start >= end rejected
    assert.throws(
      () => validateWorkingHours([{ day: 'sun', isOpen: true, intervals: [{ start: '14:00', end: '14:00' }] }]),
      (e) => e.statusCode === 422,
    );

    // Duplicate day rejected
    assert.throws(
      () =>
        validateWorkingHours([
          { day: 'mon', isOpen: true, intervals: [{ start: '09:00', end: '12:00' }] },
          { day: 'mon', isOpen: false, intervals: [] },
        ]),
      (e) => e.statusCode === 422,
    );
  });

  it('validateHolidays: اعتبارسنجی تاریخ، حذف تکراری، trim دلیل و مرتب‌سازی صعودی', () => {
    const out = validateHolidays([
      { date: '2026-12-20', reason: '  شب یلدا  ' },
      { date: '2026-12-10', reason: 'تعطیل رسمی' },
      { date: '2026-12-20', reason: 'یلدا' },
    ]);
    assert.deepEqual(out, [
      { date: '2026-12-10', reason: 'تعطیل رسمی' },
      { date: '2026-12-20', reason: 'یلدا' },
    ]);

    assert.throws(() => validateHolidays([{ date: '2026-02-30', reason: 'نامعتبر' }]), (e) => e.statusCode === 422);
  });

  it('isWithinWorkingSchedule: بررسی بازه‌های کاری، استراحت بین دو نوبت، جمعه و روزهای تعطیل', () => {
    const shop = {
      workingHours: validateWorkingHours([
        {
          day: 'sun',
          isOpen: true,
          intervals: [
            { start: '09:00', end: '13:00' },
            { start: '16:00', end: '21:00' },
          ],
        },
      ]),
      holidays: [{ date: '2026-12-13', reason: 'مرخصی' }],
    };

    // Sunday 2026-12-06 09:00..09:30 Tehran -> ok
    const morningStart = dateTimeFromTehran('2026-12-06', 9 * 60);
    const morningEnd = dateTimeFromTehran('2026-12-06', 9 * 60 + 30);
    assert.deepEqual(isWithinWorkingSchedule({ shop, start: morningStart, end: morningEnd }), { ok: true });

    // Sunday 2026-12-06 12:45..13:15 crosses into mid-day break (13:00..16:00) -> OUTSIDE_WORKING_HOURS
    const breakOverlapStart = dateTimeFromTehran('2026-12-06', 12 * 60 + 45);
    const breakOverlapEnd = dateTimeFromTehran('2026-12-06', 13 * 60 + 15);
    const breakRes = isWithinWorkingSchedule({ shop, start: breakOverlapStart, end: breakOverlapEnd });
    assert.equal(breakRes.ok, false);
    assert.equal(breakRes.reasonCode, 'OUTSIDE_WORKING_HOURS');

    // Friday 2026-12-11 (closed by default) -> OUTSIDE_WORKING_HOURS
    const friStart = dateTimeFromTehran('2026-12-11', 10 * 60);
    const friEnd = dateTimeFromTehran('2026-12-11', 10 * 60 + 30);
    const friRes = isWithinWorkingSchedule({ shop, start: friStart, end: friEnd });
    assert.equal(friRes.ok, false);
    assert.equal(friRes.reasonCode, 'OUTSIDE_WORKING_HOURS');

    // Holiday Sunday 2026-12-13 -> SHOP_HOLIDAY
    const holStart = dateTimeFromTehran('2026-12-13', 10 * 60);
    const holEnd = dateTimeFromTehran('2026-12-13', 10 * 60 + 30);
    const holRes = isWithinWorkingSchedule({ shop, start: holStart, end: holEnd });
    assert.equal(holRes.ok, false);
    assert.equal(holRes.reasonCode, 'SHOP_HOLIDAY');
  });

  it('computeAvailableSlots: شبکه ۵ دقیقه‌ای، مهلت ۱۵ دقیقه‌ای (lead time) و کسر بازه‌های پر (شامل هم‌پوشانی جزئی)', () => {
    const shop = {
      workingHours: validateWorkingHours([
        {
          day: 'sun',
          isOpen: true,
          intervals: [
            { start: '09:00', end: '10:00' },
            { start: '16:00', end: '16:45' },
          ],
        },
      ]),
      holidays: [{ date: '2026-12-13', reason: 'تعطیل رسمی' }],
    };

    // Holiday returns isClosed: true
    const holSlots = computeAvailableSlots({
      shop,
      dayKey: '2026-12-13',
      durationMinutes: 30,
      busyIntervals: [],
      now: new Date('2026-12-01T00:00:00Z'),
    });
    assert.equal(holSlots.isClosed, true);
    assert.equal(holSlots.closedReason, 'تعطیل رسمی');
    assert.deepEqual(holSlots.slots, []);

    // Closed weekday (Friday) returns isClosed: true
    const friSlots = computeAvailableSlots({
      shop: { workingHours: defaultWorkingHours(), holidays: [] },
      dayKey: '2026-12-11',
      durationMinutes: 30,
      busyIntervals: [],
      now: new Date('2026-12-01T00:00:00Z'),
    });
    assert.equal(friSlots.isClosed, true);
    assert.deepEqual(friSlots.slots, []);

    // Now is 08:50 Tehran on 2026-12-06 -> 08:50 + 15 min lead = 09:05 minimum start.
    // So 09:00 is excluded by 15-min lead time!
    // Morning interval 09:00..10:00 with 30-min service has candidates: 09:00, 09:05, 09:10, 09:15, 09:20, 09:25, 09:30.
    // Suppose busy interval is 09:20..09:40 -> overlaps 09:05..09:35, 09:10..09:40, 09:15..09:45, 09:20..09:50, 09:25..09:55, 09:30..10:00!
    // wait: if busy is 09:35..10:00, then:
    // - 09:00 (excluded by lead time < 09:05)
    // - 09:05..09:35 (valid! ends right at 09:35 when busy starts)
    // - 09:10..09:40 (overlaps 09:35..10:00 -> excluded)
    // Afternoon interval 16:00..16:45 with 30-min duration has candidates: 16:00, 16:05, 16:10, 16:15 (4 slots).
    const nowAt0850Tehran = dateTimeFromTehran('2026-12-06', 8 * 60 + 50);
    const busy = [
      {
        start: dateTimeFromTehran('2026-12-06', 9 * 60 + 35),
        end: dateTimeFromTehran('2026-12-06', 10 * 60),
      },
    ];

    const res = computeAvailableSlots({
      shop,
      dayKey: '2026-12-06',
      durationMinutes: 30,
      busyIntervals: busy,
      now: nowAt0850Tehran,
    });

    assert.equal(res.isClosed, false);
    assert.deepEqual(
      res.slots.map((s) => s.label),
      ['09:05', '16:00', '16:05', '16:10', '16:15'],
    );
    assert.equal(res.slots[0].start, '2026-12-06T05:35:00.000Z');
    assert.equal(res.slots[0].end, '2026-12-06T06:05:00.000Z');
  });
});
