'use strict';

const Appointment = require('../models/Appointment');
const { APPOINTMENT_STATUS } = require('../constants/enums');
const { dayKeyOfTehran } = require('../helpers/dayRange');
const auditService = require('../services/audit');
const visitService = require('../services/visit');
const { createPeriodicJob } = require('./every');
const { withCurrentJobAppointment } = require('../services/appointmentMutation');

async function expireHoldsOnce({ now = new Date() } = {}) {
  const expiredHolds = await Appointment.find({
    status: { $in: [APPOINTMENT_STATUS.HELD, APPOINTMENT_STATUS.PENDING_PAYMENT] },
    heldUntil: { $lte: now },
  });

  let expiredCount = 0;

  for (const candidate of expiredHolds) {
    await withCurrentJobAppointment(candidate, async (appt) => {
      if (![APPOINTMENT_STATUS.HELD, APPOINTMENT_STATUS.PENDING_PAYMENT].includes(appt.status)
        || !appt.heldUntil || new Date(appt.heldUntil) > now) return;
      const before = {
        status: appt.status,
        heldUntil: appt.heldUntil,
      };

      if (typeof Appointment.findOneAndUpdate === 'function') {
        const updated = await Appointment.findOneAndUpdate(
          { _id: appt._id, status: { $in: [APPOINTMENT_STATUS.HELD, APPOINTMENT_STATUS.PENDING_PAYMENT] }, heldUntil: { $lte: now } },
          { $set: { status: APPOINTMENT_STATUS.EXPIRED, heldUntil: null } }, { new: true },
        );
        if (!updated) return;
      } else if (typeof appt.save === 'function') {
        appt.status = APPOINTMENT_STATUS.EXPIRED;
        appt.heldUntil = null;
        await appt.save();
      } else return;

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
        await visitService.recalculateBarberDay(appt.barberId, dayKey, { now, shopId: appt.shopId });
      }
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
