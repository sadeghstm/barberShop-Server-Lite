'use strict';

const { dayRange, dayKeyOfTehran } = require('./dayRange');
const { AppError } = require('./AppError');
const v = require('./validate');
const { APPOINTMENT_STATUS, PAYMENT_STATUS } = require('../constants/enums');

const MAX_REPORT_RANGE_DAYS = 90;

function resolveReportDateRange({ date, from, to, now = new Date() } = {}) {
  if (date !== undefined && date !== '') {
    const key = v.dayKey(date, 'date');
    const range = dayRange(key);
    return {
      fromKey: key,
      toKey: key,
      fromDate: range.from,
      toDate: range.to,
    };
  }

  const todayKey = dayKeyOfTehran(now);
  const fromKey = from !== undefined && from !== '' ? v.dayKey(from, 'from') : todayKey;
  const toKey = to !== undefined && to !== '' ? v.dayKey(to, 'to') : fromKey;

  if (fromKey > toKey) {
    throw AppError.validation('تاریخ شروع گزارش نمی‌تواند بعد از تاریخ پایان باشد', [
      { field: 'from', message: 'تاریخ شروع باید قبل یا مساوی تاریخ پایان باشد' },
    ]);
  }

  const startRange = dayRange(fromKey);
  const endRange = dayRange(toKey);
  const spanDays = Math.round((endRange.to.getTime() - startRange.from.getTime()) / (24 * 3600 * 1000));
  if (spanDays > MAX_REPORT_RANGE_DAYS) {
    throw AppError.validation(`بازه گزارش حداکثر ${MAX_REPORT_RANGE_DAYS} روز می‌تواند باشد`, [
      { field: 'to', message: `حداکثر بازه مجاز ${MAX_REPORT_RANGE_DAYS} روز است` },
    ]);
  }

  return {
    fromKey,
    toKey,
    fromDate: startRange.from,
    toDate: endRange.to,
  };
}

function summarizeShopAppointments(appointments = []) {
  const counts = {
    total: 0,
    completed: 0,
    confirmed: 0,
    arrived: 0,
    inProgress: 0,
    held: 0,
    cancelled: 0,
    expired: 0,
    noShow: 0,
  };

  let grossCompleted = 0;
  let depositsPaid = 0;
  let paidInPerson = 0;
  let forfeitedDeposits = 0;
  let refundedDeposits = 0;

  const barberMap = new Map();
  const serviceMap = new Map();

  for (const a of appointments) {
    if (!a) continue;
    counts.total += 1;

    if (a.status === APPOINTMENT_STATUS.COMPLETED) counts.completed += 1;
    else if (a.status === APPOINTMENT_STATUS.CONFIRMED || a.status === APPOINTMENT_STATUS.BOOKED) counts.confirmed += 1;
    else if (a.status === APPOINTMENT_STATUS.ARRIVED) counts.arrived += 1;
    else if (a.status === APPOINTMENT_STATUS.IN_PROGRESS) counts.inProgress += 1;
    else if (a.status === APPOINTMENT_STATUS.HELD || a.status === APPOINTMENT_STATUS.PENDING_PAYMENT) counts.held += 1;
    else if (a.status === APPOINTMENT_STATUS.CANCELLED) counts.cancelled += 1;
    else if (a.status === APPOINTMENT_STATUS.EXPIRED) counts.expired += 1;
    else if (a.status === APPOINTMENT_STATUS.NO_SHOW) counts.noShow += 1;

    const depositAmount = a.depositAmount || 0;
    const isPaidDeposit = a.paymentStatus === PAYMENT_STATUS.PAID && depositAmount > 0;
    const isRefunded = a.paymentStatus === PAYMENT_STATUS.REFUNDED;

    if (isPaidDeposit) {
      depositsPaid += depositAmount;
    }

    if (isRefunded) {
      const refundedAmt = a.cancellation?.refundAmount ?? depositAmount;
      refundedDeposits += refundedAmt;
    }

    if (
      (a.status === APPOINTMENT_STATUS.CANCELLED || a.status === APPOINTMENT_STATUS.NO_SHOW) &&
      isPaidDeposit
    ) {
      forfeitedDeposits += depositAmount;
    }

    const bId = String(a.barberId?._id ?? a.barberId ?? 'unknown');
    const bName = a.barberId?.displayName ?? '';
    if (!barberMap.has(bId)) {
      barberMap.set(bId, {
        barberId: a.barberId?._id ?? a.barberId ?? null,
        barberName: bName,
        completedCount: 0,
        noShowCount: 0,
        cancelledCount: 0,
        grossRevenue: 0,
        paidInPerson: 0,
        depositsCollected: 0,
      });
    }
    const bStats = barberMap.get(bId);
    if (a.status === APPOINTMENT_STATUS.NO_SHOW) bStats.noShowCount += 1;
    if (a.status === APPOINTMENT_STATUS.CANCELLED) bStats.cancelledCount += 1;
    if (isPaidDeposit) bStats.depositsCollected += depositAmount;

    if (a.status === APPOINTMENT_STATUS.COMPLETED) {
      const finalAmt = a.finalPrice ?? a.price ?? 0;
      const inPersonAmt =
        a.paidInPerson ?? Math.max(0, finalAmt - (a.paymentStatus === PAYMENT_STATUS.PAID ? depositAmount : 0));

      grossCompleted += finalAmt;
      paidInPerson += inPersonAmt;

      bStats.completedCount += 1;
      bStats.grossRevenue += finalAmt;
      bStats.paidInPerson += inPersonAmt;

      const sId = String(a.serviceId?._id ?? a.serviceId ?? 'unknown');
      const sTitle = a.serviceId?.title ?? '';
      if (!serviceMap.has(sId)) {
        serviceMap.set(sId, {
          serviceId: a.serviceId?._id ?? a.serviceId ?? null,
          serviceTitle: sTitle,
          completedCount: 0,
          grossRevenue: 0,
        });
      }
      const sStats = serviceMap.get(sId);
      sStats.completedCount += 1;
      sStats.grossRevenue += finalAmt;
    }
  }

  const byBarber = [...barberMap.values()].sort(
    (x, y) => y.grossRevenue - x.grossRevenue || y.completedCount - x.completedCount,
  );
  const byService = [...serviceMap.values()].sort(
    (x, y) => y.completedCount - x.completedCount || y.grossRevenue - x.grossRevenue,
  );

  return {
    counts,
    revenue: {
      grossCompleted,
      depositsPaid,
      paidInPerson,
      forfeitedDeposits,
      refundedDeposits,
      totalCollected: grossCompleted + forfeitedDeposits,
    },
    byBarber,
    byService,
  };
}

module.exports = {
  MAX_REPORT_RANGE_DAYS,
  resolveReportDateRange,
  summarizeShopAppointments,
};
