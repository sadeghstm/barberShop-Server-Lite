'use strict';

const { APPOINTMENT_STATUS } = require('../constants/enums');

const MINUTE_MS = 60 * 1000;

const SKIPPED_STATUSES = new Set([
  APPOINTMENT_STATUS.CANCELLED,
  APPOINTMENT_STATUS.EXPIRED,
  APPOINTMENT_STATUS.NO_SHOW,
]);

const UPCOMING_NOTIFY_STATUSES = new Set([
  APPOINTMENT_STATUS.CONFIRMED,
  APPOINTMENT_STATUS.ARRIVED,
  APPOINTMENT_STATUS.BOOKED,
]);

function durationMsOf(appt) {
  if (Number.isInteger(appt.durationMinutes) && appt.durationMinutes > 0) {
    return appt.durationMinutes * MINUTE_MS;
  }
  const diff = new Date(appt.end).getTime() - new Date(appt.start).getTime();
  return Math.max(5 * MINUTE_MS, diff);
}

function noShowDeadline(appt, graceMinutes = 5) {
  const estStartMs = new Date(appt.estimatedStart || appt.start).getTime();
  const notifiedStartMs = new Date(appt.notifiedStart || appt.start).getTime();
  const anchorMs = Math.max(estStartMs, notifiedStartMs);
  return new Date(anchorMs + graceMinutes * MINUTE_MS);
}

function recalculateDayEstimates({
  appointments = [],
  now = new Date(),
  shopCloseEnd = null,
  notifyThresholdMinutes = 10,
} = {}) {
  const nowMs = new Date(now).getTime();
  const closeEndMs = shopCloseEnd ? new Date(shopCloseEnd).getTime() : null;
  const thresholdMs = notifyThresholdMinutes * MINUTE_MS;

  // Actual completed/running services determine availability even if started out of booking order.
  const priority = (a) => a.status === APPOINTMENT_STATUS.COMPLETED ? 0
    : a.status === APPOINTMENT_STATUS.IN_PROGRESS ? 1 : 2;
  const sorted = appointments.filter(Boolean).sort((a, b) => {
    const order = priority(a) - priority(b);
    if (order) return order;
    const diff = new Date(a.start).getTime() - new Date(b.start).getTime();
    if (diff !== 0) return diff;
    const ca = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const cb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return ca - cb;
  });

  let cursorMs = null;
  const updates = [];
  const delayNotifications = [];
  const overtimeAppointments = [];

  for (const appt of sorted) {
    if (!appt || SKIPPED_STATUSES.has(appt.status)) {
      continue;
    }

    const isHold =
      appt.status === APPOINTMENT_STATUS.HELD || appt.status === APPOINTMENT_STATUS.PENDING_PAYMENT;
    if (isHold && appt.heldUntil && new Date(appt.heldUntil).getTime() <= nowMs) {
      continue;
    }

    const durMs = durationMsOf(appt);
    const bookedStartMs = new Date(appt.start).getTime();

    if (appt.status === APPOINTMENT_STATUS.COMPLETED) {
      const actualEndMs = new Date(appt.finishedAt || appt.end).getTime();
      cursorMs = cursorMs === null ? actualEndMs : Math.max(cursorMs, actualEndMs);
      continue;
    }

    let newEstStartMs;
    let newEstEndMs;

    if (appt.status === APPOINTMENT_STATUS.IN_PROGRESS) {
      const baseStartMs = new Date(appt.startedAt || appt.start).getTime();
      const expectedEndMs = Math.max(nowMs, baseStartMs + durMs);
      newEstStartMs = baseStartMs;
      newEstEndMs = expectedEndMs;
      cursorMs = cursorMs === null ? expectedEndMs : Math.max(cursorMs, expectedEndMs);
    } else {
      // arrived, confirmed, booked, or active held
      newEstStartMs = cursorMs === null ? bookedStartMs : Math.max(bookedStartMs, cursorMs);
      newEstEndMs = newEstStartMs + durMs;
      cursorMs = newEstEndMs;
    }

    const newEstStart = new Date(newEstStartMs);
    const newEstEnd = new Date(newEstEndMs);
    const delayMinutes = Math.max(0, Math.round((newEstStartMs - bookedStartMs) / MINUTE_MS));

    const baselineNotifiedMs = new Date(appt.notifiedStart || appt.start).getTime();
    const isUpcoming = UPCOMING_NOTIFY_STATUSES.has(appt.status);
    const hasCustomer = appt.customerId !== null || !('customerId' in appt);
    const shouldNotifyDelay =
      isUpcoming &&
      hasCustomer &&
      Math.abs(newEstStartMs - baselineNotifiedMs) >= thresholdMs;

    const exceedsClosing = closeEndMs !== null && newEstEndMs > closeEndMs;

    const prevEstStartMs = appt.estimatedStart ? new Date(appt.estimatedStart).getTime() : null;
    const prevEstEndMs = appt.estimatedEnd ? new Date(appt.estimatedEnd).getTime() : null;
    const changed =
      prevEstStartMs !== newEstStartMs || prevEstEndMs !== newEstEndMs || shouldNotifyDelay;

    const nextNotifiedStart = shouldNotifyDelay ? newEstStart : appt.notifiedStart || null;

    updates.push({
      id: appt._id,
      appointmentId: appt._id,
      appointment: appt,
      estimatedStart: newEstStart,
      estimatedEnd: newEstEnd,
      notifiedStart: nextNotifiedStart,
      delayMinutes,
      shouldNotifyDelay,
      exceedsClosing,
      changed,
    });

    if (shouldNotifyDelay) {
      delayNotifications.push({
        appointmentId: appt._id,
        customerId: appt.customerId?._id ?? appt.customerId ?? null,
        previousNotifiedStart: new Date(baselineNotifiedMs),
        newEstimatedStart: newEstStart,
        delayMinutes,
      });
    }

    if (exceedsClosing) {
      overtimeAppointments.push({
        appointmentId: appt._id,
        estimatedStart: newEstStart,
        estimatedEnd: newEstEnd,
        delayMinutes,
      });
    }
  }

  const lastEstimatedEnd = cursorMs !== null ? new Date(cursorMs) : null;
  const exceedsClosing =
    (closeEndMs !== null && cursorMs !== null && cursorMs > closeEndMs) ||
    overtimeAppointments.length > 0;
  const overtimeMinutes =
    exceedsClosing && closeEndMs !== null && cursorMs !== null
      ? Math.max(0, Math.round((cursorMs - closeEndMs) / MINUTE_MS))
      : 0;

  return {
    updates,
    delayNotifications,
    overtimeAppointments,
    lastEstimatedEnd,
    exceedsClosing,
    overtimeMinutes,
  };
}

module.exports = {
  durationMsOf,
  noShowDeadline,
  recalculateDayEstimates,
};
