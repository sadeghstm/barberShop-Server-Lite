'use strict';

const Appointment = require('../models/Appointment');
const { config } = require('../config');
const { APPOINTMENT_STATUS, CANCEL_REQUEST_STATUS, NOTIFICATION_TYPE } = require('../constants/enums');
const { dayKeyOfTehran, dayRange } = require('../helpers/dayRange');
const { noShowDeadline, recalculateDayEstimates } = require('../helpers/estimates');
const auditService = require('../services/audit');
const visitService = require('../services/visit');
const notificationService = require('../services/notification');
const { createPeriodicJob } = require('./every');
const { withCurrentJobAppointment } = require('../services/appointmentMutation');

async function markNoShowsOnce({ now = new Date(), graceMinutes = config.noShowGraceMinutes } = {}) {
  const candidates = await Appointment.find({
    status: { $in: [APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED] },
    noShowHold: false,
    'cancelRequest.status': { $ne: CANCEL_REQUEST_STATUS.PENDING },
    start: { $lte: now },
  });

  let markedCount = 0;

  for (const candidate of candidates) {
    await withCurrentJobAppointment(candidate, async (appt) => {
      if (![APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED].includes(appt.status)) return;
      if (appt.noShowHold || appt.cancelRequest?.status === CANCEL_REQUEST_STATUS.PENDING) return;
      const deadline = noShowDeadline(appt, graceMinutes);
      if (!deadline || deadline.getTime() > now.getTime()) return;

      // The overrun job may not have run yet. Recheck the live queue before declaring absence.
      if (appt.barberId && appt.start) {
        const { from, to } = dayRange(dayKeyOfTehran(new Date(appt.start)));
        const day = await Appointment.find({ barberId: appt.barberId, start: { $gte: from, $lt: to } });
        if (day.some((item) => item.status === APPOINTMENT_STATUS.IN_PROGRESS)) {
          const estimate = recalculateDayEstimates({ appointments: day, now }).updates
            .find((item) => String(item.appointmentId) === String(appt._id));
          if (estimate && noShowDeadline({ start: appt.start, estimatedStart: estimate.estimatedStart,
            notifiedStart: appt.notifiedStart }, graceMinutes).getTime() > now.getTime()) return;
        }
      }

      const before = { status: appt.status };
      if (typeof Appointment.findOneAndUpdate === 'function') {
        const updated = await Appointment.findOneAndUpdate(
          { _id: appt._id, status: { $in: [APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED] },
            noShowHold: { $ne: true }, 'cancelRequest.status': { $ne: CANCEL_REQUEST_STATUS.PENDING } },
          { $set: { status: APPOINTMENT_STATUS.NO_SHOW } }, { new: true },
        );
        if (!updated) return;
      } else if (typeof appt.save === 'function') {
        appt.status = APPOINTMENT_STATUS.NO_SHOW;
        await appt.save();
      } else return;

      markedCount += 1;

      try {
        await auditService.record({
          actor: { role: 'system' },
          action: 'appointment.autoNoShow',
          entityType: 'appointments',
          entityId: appt._id,
          before,
          after: { status: APPOINTMENT_STATUS.NO_SHOW },
        });
      } catch {
        // Do not fail batch auto-noShow if audit logging fails
      }

      const customerId = appt.customerId?._id ?? appt.customerId;
      if (customerId) {
        await notificationService.notifySafe(customerId, {
          type: NOTIFICATION_TYPE.APPOINTMENT_NO_SHOW,
          title: 'ثبت خودکار عدم حضور',
          message: 'به دلیل عدم مراجعه پس از مهلت مجاز، نوبت شما در وضعیت عدم حضور ثبت شد.',
          appointmentId: appt._id,
          shopId: appt.shopId?._id ?? appt.shopId ?? null,
        });
      }

      if (appt.barberId && appt.start) {
        const dayKey = dayKeyOfTehran(new Date(appt.start));
        await visitService.recalculateBarberDay(appt.barberId, dayKey, { now, shopId: appt.shopId });
      }
    });
  }

  return { markedCount };
}

function createMarkNoShowsJob({ intervalMs = 30_000 } = {}) {
  return createPeriodicJob('markNoShows', () => markNoShowsOnce({ now: new Date() }), {
    intervalMs,
  });
}

module.exports = {
  markNoShowsOnce,
  createMarkNoShowsJob,
};
