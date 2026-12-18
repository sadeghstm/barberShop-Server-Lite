'use strict';

const Appointment = require('../models/Appointment');
const { config } = require('../config');
const { APPOINTMENT_STATUS, CANCEL_REQUEST_STATUS, NOTIFICATION_TYPE } = require('../constants/enums');
const { dayKeyOfTehran } = require('../helpers/dayRange');
const { noShowDeadline } = require('../helpers/estimates');
const auditService = require('../services/audit');
const visitService = require('../services/visit');
const notificationService = require('../services/notification');
const { createPeriodicJob } = require('./every');

async function markNoShowsOnce({ now = new Date(), graceMinutes = config.noShowGraceMinutes } = {}) {
  const candidates = await Appointment.find({
    status: { $in: [APPOINTMENT_STATUS.CONFIRMED, APPOINTMENT_STATUS.BOOKED] },
    noShowHold: false,
    'cancelRequest.status': { $ne: CANCEL_REQUEST_STATUS.PENDING },
    start: { $lte: now },
  });

  const impacted = new Map();
  let markedCount = 0;

  for (const appt of candidates) {
    if (appt.noShowHold) continue;
    if (appt.cancelRequest?.status === CANCEL_REQUEST_STATUS.PENDING) continue;
    const deadline = noShowDeadline(appt, graceMinutes);
    if (!deadline || deadline.getTime() > now.getTime()) continue;

    const before = { status: appt.status };
    appt.status = APPOINTMENT_STATUS.NO_SHOW;
    if (typeof appt.save === 'function') {
      await appt.save();
    } else if (typeof Appointment.findOneAndUpdate === 'function') {
      await Appointment.findOneAndUpdate(
        { _id: appt._id },
        { $set: { status: APPOINTMENT_STATUS.NO_SHOW } },
        { new: true },
      );
    }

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
