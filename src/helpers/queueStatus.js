'use strict';

const { APPOINTMENT_STATUS } = require('../constants/enums');
const { recalculateDayEstimates } = require('./estimates');

const MINUTE_MS = 60 * 1000;

function summarizeBarberQueue({
  appointments = [],
  now = new Date(),
  shopCloseEnd = null,
  closingTime = null,
  date = null,
} = {}) {
  const nowDate = new Date(now);
  const nowMs = nowDate.getTime();

  const recalc = recalculateDayEstimates({
    appointments,
    now: nowDate,
    shopCloseEnd,
  });

  let inProgressCount = 0;
  let arrivedCount = 0;
  let confirmedCount = 0;
  let currentDelayMinutes = 0;
  let busyUntilMs = nowMs;

  for (const item of recalc.updates) {
    const status = item.appointment?.status;
    if (status === APPOINTMENT_STATUS.IN_PROGRESS) {
      inProgressCount += 1;
      currentDelayMinutes = Math.max(currentDelayMinutes, item.delayMinutes);
      busyUntilMs = Math.max(busyUntilMs, item.estimatedEnd.getTime());
    } else if (status === APPOINTMENT_STATUS.ARRIVED) {
      arrivedCount += 1;
      currentDelayMinutes = Math.max(currentDelayMinutes, item.delayMinutes);
      busyUntilMs = Math.max(busyUntilMs, item.estimatedEnd.getTime());
    } else if (status === APPOINTMENT_STATUS.CONFIRMED || status === APPOINTMENT_STATUS.BOOKED) {
      confirmedCount += 1;
      currentDelayMinutes = Math.max(currentDelayMinutes, item.delayMinutes);
      // If a confirmed appointment has already started or starts within the next 5 mins of busyUntilMs, include it
      if (item.estimatedStart.getTime() <= busyUntilMs + 5 * MINUTE_MS) {
        busyUntilMs = Math.max(busyUntilMs, item.estimatedEnd.getTime());
      }
    }
  }

  const estimatedWaitMinutes = Math.max(0, Math.round((busyUntilMs - nowMs) / MINUTE_MS));

  return {
    date,
    closingTime: closingTime ?? null,
    inProgressCount,
    arrivedCount,
    confirmedCount,
    waitingCount: arrivedCount + confirmedCount,
    currentDelayMinutes,
    estimatedWaitMinutes,
    estimatedFreeAt: new Date(busyUntilMs).toISOString(),
    overtimeWarning: Boolean(recalc.exceedsClosing),
    overtimeMinutes: recalc.overtimeMinutes ?? 0,
  };
}

module.exports = { summarizeBarberQueue };
