'use strict';

const assert = require('node:assert/strict');
const { summarizeBarberQueue } = require('../../src/helpers/queueStatus');
const { summarizeRatings } = require('../../src/services/review');

describe('queueStatus & rating helpers (فاز ۵)', () => {
  const t = (iso) => new Date(iso);

  it('summarizeBarberQueue: صف خالی زمان انتظار ۰ برمی‌گرداند', () => {
    const now = t('2026-06-15T06:00:00Z');
    const res = summarizeBarberQueue({ appointments: [], now, date: '2026-06-15', closingTime: '21:00' });
    assert.equal(res.waitingCount, 0);
    assert.equal(res.inProgressCount, 0);
    assert.equal(res.estimatedWaitMinutes, 0);
    assert.equal(res.overtimeWarning, false);
  });

  it('summarizeBarberQueue: زمان انتظار پیوسته صف و تاخیر را محاسبه می‌کند', () => {
    const now = t('2026-06-15T06:30:00Z'); // 10:00 Tehran
    const res = summarizeBarberQueue({
      now,
      date: '2026-06-15',
      closingTime: '21:00',
      appointments: [
        {
          _id: 'a1',
          status: 'inProgress',
          start: t('2026-06-15T06:00:00Z'),
          end: t('2026-06-15T06:30:00Z'),
          startedAt: t('2026-06-15T06:15:00Z'),
          durationMinutes: 30, // expected end 06:45 (15m from now)
        },
        {
          _id: 'a2',
          status: 'arrived',
          start: t('2026-06-15T06:30:00Z'),
          end: t('2026-06-15T07:00:00Z'),
          durationMinutes: 30, // pushed to 06:45 -> 07:15 (45m from now)
        },
        {
          _id: 'a3',
          status: 'confirmed',
          start: t('2026-06-15T12:00:00Z'), // later in afternoon, not contiguous
          end: t('2026-06-15T12:30:00Z'),
          durationMinutes: 30,
        },
      ],
    });

    assert.equal(res.inProgressCount, 1);
    assert.equal(res.arrivedCount, 1);
    assert.equal(res.confirmedCount, 1);
    assert.equal(res.waitingCount, 2);
    assert.equal(res.currentDelayMinutes, 15);
    assert.equal(res.estimatedWaitMinutes, 45);
  });

  it('summarizeRatings: میانگین یک‌رقمی و تعداد نظرات را به‌درستی حساب می‌کند', () => {
    assert.deepEqual(summarizeRatings([]), { average: 0, count: 0 });
    assert.deepEqual(summarizeRatings([{ rating: 5 }, { rating: 4 }, { rating: 4 }]), { average: 4.3, count: 3 });
  });
});
