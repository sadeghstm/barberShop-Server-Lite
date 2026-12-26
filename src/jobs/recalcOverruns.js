'use strict';

const Appointment = require('../models/Appointment');
const { APPOINTMENT_STATUS } = require('../constants/enums');
const { dayKeyOfTehran } = require('../helpers/dayRange');
const visitService = require('../services/visit');
const { createPeriodicJob } = require('./every');
const { withLock } = require('../services/lock');

async function recalcOverrunsOnce({ now = new Date() } = {}) {
  const activeInProgress = await Appointment.find({
    status: APPOINTMENT_STATUS.IN_PROGRESS,
  });

  const impacted = new Map();
  for (const appt of activeInProgress) {
    const estEnd = appt.estimatedEnd ? new Date(appt.estimatedEnd) : appt.end ? new Date(appt.end) : null;
    if (!estEnd || estEnd.getTime() >= now.getTime()) continue;
    if (appt.barberId && appt.start) {
      const dayKey = dayKeyOfTehran(new Date(appt.start));
      impacted.set(`${appt.barberId}:${dayKey}`, {
        barberId: appt.barberId,
        dayKey,
        shopId: appt.shopId,
      });
    }
  }

  let recalculatedDays = 0;
  for (const item of impacted.values()) {
    try {
      await withLock(`lock:barber:${item.barberId}:${item.dayKey}`, () =>
        visitService.recalculateBarberDay(item.barberId, item.dayKey, { now, shopId: item.shopId }));
      recalculatedDays += 1;
    } catch (err) {
      if (err.code !== 'LOCK_BUSY') throw err;
    }
  }

  return { recalculatedDays };
}

function createRecalcOverrunsJob({ intervalMs = 60_000 } = {}) {
  return createPeriodicJob('recalcOverruns', () => recalcOverrunsOnce({ now: new Date() }), {
    intervalMs,
    lockTtlMs: 50_000,
  });
}

module.exports = {
  recalcOverrunsOnce,
  createRecalcOverrunsJob,
};
