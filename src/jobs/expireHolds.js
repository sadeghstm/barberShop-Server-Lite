'use strict';

const Appointment = require('../models/Appointment');
const { APPOINTMENT_STATUS } = require('../constants/enums');
const { dayKeyOfTehran } = require('../helpers/dayRange');
const auditService = require('../services/audit');
const visitService = require('../services/visit');
const { createPeriodicJob } = require('./every');

async function expireHoldsOnce({ now = new Date() } = {}) {
  const expiredHolds = await Appointment.find({
    status: { $in: [APPOINTMENT_STATUS.HELD, APPOINTMENT_STATUS.PENDING_PAYMENT] },
    heldUntil: { $lte: now },
  });

  const impacted = new Map();
  let expiredCount = 0;

  for (const appt of expiredHolds) {
    const before = {
      status: appt.status,
      heldUntil: appt.heldUntil,
    };

    if (typeof appt.save === 'function') {
      appt.status = APPOINTMENT_STATUS.EXPIRED;
      appt.heldUntil = null;
      await appt.save();
    } else if (typeof Appointment.findOneAndUpdate === 'function') {
      await Appointment.findOneAndUpdate(
        {
          _id: appt._id,
          status: { $in: [APPOINTMENT_STATUS.HELD, APPOINTMENT_STATUS.PENDING_PAYMENT] },
        },
        {
          $set: {
            status: APPOINTMENT_STATUS.EXPIRED,
            heldUntil: null,
          },
        },
        { new: true },
      );
    }

    expiredCount += 1;

    try {
      await auditService.record({
        actor: { role: 'system' },
        action: 'appointment.expire',
        entityType: 'appointments',
        entityId: appt._id,
        before,
        after: { status: APPOINTMENT_STATUS.EXPIRED, heldUntil: null },
      });
    } catch {
      // Do not fail batch expiration if audit logging fails
    }

    if (appt.barberId && appt.start) {
      const dayKey = dayKeyOfTehran(new Date(appt.start));
      impacted.set(`${appt.barberId}:${dayKey}`, {
        barberId: appt.barberId,
        dayKey,
        shopId: appt.shopId,
      });
    }
  }

  for (const item of impacted.values()) {
    await visitService.recalculateBarberDay(item.barberId, item.dayKey, {
      now,
      shopId: item.shopId,
    });
  }

  return { expiredCount };
}

function createExpireHoldsJob({ intervalMs = 30_000 } = {}) {
  return createPeriodicJob('expireHolds', () => expireHoldsOnce({ now: new Date() }), {
    intervalMs,
  });
}

module.exports = {
  expireHoldsOnce,
  createExpireHoldsJob,
};
