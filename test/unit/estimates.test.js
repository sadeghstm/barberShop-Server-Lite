'use strict';

const assert = require('node:assert/strict');
const { recalculateDayEstimates, noShowDeadline } = require('../../src/helpers/estimates');

const t = (hhmm) => new Date(`2026-06-01T${hhmm}:00.000Z`);

describe('محاسبه‌گر تأخیر، زمان تخمینی و مهلت عدم حضور (estimates)', () => {
  it('تأخیر سرویس جاری را به نوبت‌های بعدی منتقل می‌کند ولی هرگز زودتر از زمان رزرو قرار نمی‌دهد', () => {
    // Appt 1: booked 09:00..09:30, inProgress, started at 09:00, now is 09:40 (overrun by 10m)
    // Appt 2: booked 09:30..10:00, arrived -> pushed to 09:40..10:10
    // Appt 3: booked 11:00..11:30, confirmed -> stays at 11:00..11:30 (never earlier than booked start)
    const appointments = [
      {
        _id: 'a1',
        status: 'inProgress',
        start: t('09:00'),
        end: t('09:30'),
        durationMinutes: 30,
        startedAt: t('09:00'),
        estimatedStart: t('09:00'),
        estimatedEnd: t('09:30'),
        notifiedStart: t('09:00'),
      },
      {
        _id: 'a2',
        status: 'arrived',
        start: t('09:30'),
        end: t('10:00'),
        durationMinutes: 30,
        estimatedStart: t('09:30'),
        estimatedEnd: t('10:00'),
        notifiedStart: t('09:30'),
      },
      {
        _id: 'a3',
        status: 'confirmed',
        start: t('11:00'),
        end: t('11:30'),
        durationMinutes: 30,
        estimatedStart: t('11:00'),
        estimatedEnd: t('11:30'),
        notifiedStart: t('11:00'),
      },
    ];

    const res = recalculateDayEstimates({
      appointments,
      now: t('09:40'),
      shopCloseEnd: t('21:00'),
      notifyThresholdMinutes: 10,
    });

    const u1 = res.updates.find((u) => u.id === 'a1');
    const u2 = res.updates.find((u) => u.id === 'a2');
    const u3 = res.updates.find((u) => u.id === 'a3');

    assert.equal(u1.estimatedEnd.getTime(), t('09:40').getTime());
    assert.equal(u2.estimatedStart.getTime(), t('09:40').getTime());
    assert.equal(u2.estimatedEnd.getTime(), t('10:10').getTime());
    assert.equal(u2.delayMinutes, 10);
    assert.equal(u2.shouldNotifyDelay, true);
    assert.equal(u3.estimatedStart.getTime(), t('11:00').getTime());
    assert.equal(u3.estimatedEnd.getTime(), t('11:30').getTime());
    assert.equal(u3.delayMinutes, 0);
    assert.equal(u3.shouldNotifyDelay, false);
    assert.equal(res.exceedsClosing, false);
  });

  it('وقتی سرویس زودتر از موعد تمام شود، نوبت بعدی به قبل از زمان رزرو خودش کشیده نمی‌شود', () => {
    const appointments = [
      {
        _id: 'a1',
        status: 'completed',
        start: t('09:00'),
        end: t('09:30'),
        durationMinutes: 30,
        startedAt: t('09:00'),
        finishedAt: t('09:15'),
      },
      {
        _id: 'a2',
        status: 'confirmed',
        start: t('09:30'),
        end: t('10:00'),
        durationMinutes: 30,
      },
    ];

    const res = recalculateDayEstimates({
      appointments,
      now: t('09:15'),
    });

    const u2 = res.updates.find((u) => u.id === 'a2');
    assert.equal(u2.estimatedStart.getTime(), t('09:30').getTime());
    assert.equal(u2.estimatedEnd.getTime(), t('10:00').getTime());
  });

  it('اضافه‌کاری (exceedsClosing) را در صورت عبور آخرین نوبت از زمان بسته شدن آرایشگاه تشخیص می‌دهد', () => {
    const appointments = [
      {
        _id: 'a1',
        status: 'inProgress',
        start: t('20:30'),
        end: t('21:00'),
        durationMinutes: 30,
        startedAt: t('20:45'),
      },
    ];

    const res = recalculateDayEstimates({
      appointments,
      now: t('20:50'),
      shopCloseEnd: t('21:00'),
    });

    assert.equal(res.lastEstimatedEnd.getTime(), t('21:15').getTime());
    assert.equal(res.exceedsClosing, true);
    assert.equal(res.overtimeMinutes, 15);
  });

  it('a running service blocks an earlier booked waiting customer', () => {
    const res = recalculateDayEstimates({
      now: t('10:10'),
      appointments: [
        { _id: 'waiting', status: 'arrived', start: t('09:30'), end: t('10:00'), durationMinutes: 30 },
        { _id: 'running', status: 'inProgress', start: t('10:00'), end: t('10:30'), startedAt: t('10:00'), durationMinutes: 30 },
      ],
    });
    assert.equal(res.updates.find((item) => item.id === 'waiting').estimatedStart.getTime(), t('10:30').getTime());
  });

  it('noShowDeadline: بر اساس بیشینه‌ی estimatedStart و notifiedStart به‌علاوه‌ی مهلت ارفاق محاسبه می‌شود', () => {
    const appt = {
      start: t('10:00'),
      estimatedStart: t('10:15'),
      notifiedStart: t('10:10'),
    };
    const deadline = noShowDeadline(appt, 5);
    assert.equal(deadline.getTime(), t('10:20').getTime());
  });
});
