'use strict';

const assert = require('node:assert/strict');
const { resolveReportDateRange, summarizeShopAppointments } = require('../../src/helpers/reports');

describe('کمک‌تابع گزارش‌گیری مالی آرایشگاه (reports)', () => {
  it('resolveReportDateRange: تک‌تاریخ، بازه معتبر، و خطای بازه معکوس یا بیش از ۹۰ روز را بررسی می‌کند', () => {
    const single = resolveReportDateRange({ date: '2026-06-15' });
    assert.equal(single.fromKey, '2026-06-15');
    assert.equal(single.toKey, '2026-06-15');
    assert.equal(single.toDate.getTime() - single.fromDate.getTime(), 24 * 3600 * 1000);

    const range = resolveReportDateRange({ from: '2026-06-01', to: '2026-06-10' });
    assert.equal(range.fromKey, '2026-06-01');
    assert.equal(range.toKey, '2026-06-10');
    assert.equal(range.toDate.getTime() - range.fromDate.getTime(), 10 * 24 * 3600 * 1000);

    assert.throws(
      () => resolveReportDateRange({ from: '2026-06-15', to: '2026-06-10' }),
      (e) => e.statusCode === 422,
    );

    assert.throws(
      () => resolveReportDateRange({ from: '2026-01-01', to: '2026-06-01' }),
      (e) => e.statusCode === 422,
    );
  });

  it('summarizeShopAppointments: درآمد تکمیل‌شده، بیعانه‌های ضبط‌شده، بازگشت‌شده، و تفکیک آرایشگر و خدمت را محاسبه می‌کند', () => {
    const barber1 = { _id: 'b1', displayName: 'رضا' };
    const barber2 = { _id: 'b2', displayName: 'علی' };
    const svc1 = { _id: 's1', title: 'اصلاح سر' };
    const svc2 = { _id: 's2', title: 'اصلاح ریش' };

    const appointments = [
      {
        status: 'completed',
        barberId: barber1,
        serviceId: svc1,
        price: 100000,
        finalPrice: 120000,
        depositAmount: 15000,
        paidInPerson: 105000,
        paymentStatus: 'paid',
      },
      {
        status: 'completed',
        barberId: barber2,
        serviceId: svc2,
        price: 60000,
        depositAmount: 0,
        paidInPerson: 60000,
        paymentStatus: 'paid',
      },
      {
        // Customer cancelled <= 2h -> deposit forfeited
        status: 'cancelled',
        barberId: barber1,
        serviceId: svc1,
        price: 100000,
        depositAmount: 15000,
        paymentStatus: 'paid',
      },
      {
        // Shop emergency cancel -> deposit refunded
        status: 'cancelled',
        barberId: barber1,
        serviceId: svc1,
        price: 100000,
        depositAmount: 15000,
        paymentStatus: 'refunded',
        cancellation: { refundAmount: 15000 },
      },
      {
        // Customer no-show -> deposit forfeited
        status: 'noShow',
        barberId: barber2,
        serviceId: svc1,
        price: 100000,
        depositAmount: 15000,
        paymentStatus: 'paid',
      },
      {
        status: 'confirmed',
        barberId: barber1,
        serviceId: svc2,
        price: 60000,
        depositAmount: 9000,
        paymentStatus: 'paid',
      },
    ];

    const summary = summarizeShopAppointments(appointments);

    assert.equal(summary.counts.total, 6);
    assert.equal(summary.counts.completed, 2);
    assert.equal(summary.counts.cancelled, 2);
    assert.equal(summary.counts.noShow, 1);
    assert.equal(summary.counts.confirmed, 1);

    assert.equal(summary.revenue.grossCompleted, 180000);
    assert.equal(summary.revenue.paidInPerson, 165000);
    assert.equal(summary.revenue.depositsPaid, 54000); // 15k + 15k + 15k + 9k
    assert.equal(summary.revenue.forfeitedDeposits, 30000); // late cancel 15k + noShow 15k
    assert.equal(summary.revenue.refundedDeposits, 15000);
    assert.equal(summary.revenue.totalCollected, 210000); // 180k + 30k

    assert.equal(summary.byBarber[0].barberName, 'رضا');
    assert.equal(summary.byBarber[0].grossRevenue, 120000);
    assert.equal(summary.byBarber[1].barberName, 'علی');
    assert.equal(summary.byBarber[1].noShowCount, 1);

    assert.equal(summary.byService.length, 2);
    assert.equal(summary.byService[0].completedCount, 1);
  });
});
