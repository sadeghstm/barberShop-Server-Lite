'use strict';

const Appointment = require('../models/Appointment');
const { dayKeyOfTehran } = require('../helpers/dayRange');
const { isWithinWorkingSchedule } = require('../helpers/schedule');
const { activeOverlapFilter, isBlockingAppointment } = require('../helpers/appointmentFlow');
const { appointmentOverlapsLeave } = require('../helpers/barberLeave');

function futureActiveFilter(baseFilter = {}, now = new Date()) {
  return {
    ...baseFilter,
    end: { $gt: now },
    ...activeOverlapFilter(now),
  };
}

async function queryFutureActive(baseFilter = {}, now = new Date()) {
  const filter = futureActiveFilter(baseFilter, now);
  let q = Appointment.find(filter);
  if (q && typeof q.sort === 'function') q = q.sort({ start: 1 });
  if (q && typeof q.populate === 'function') {
    q = q
      .populate('barberId', 'displayName')
      .populate('serviceId', 'title')
      .populate('customerId', 'name mobile');
  }
  const rows = await q;
  return rows
    .filter((a) => new Date(a.end).getTime() > now.getTime() && isBlockingAppointment(a, now))
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
}

function formatBlockerDetails(appointments = []) {
  const datesSet = new Set();
  for (const a of appointments) {
    if (a.start) datesSet.add(dayKeyOfTehran(new Date(a.start)));
  }
  const dates = [...datesSet].sort();

  return {
    count: appointments.length,
    dates,
    appointments: appointments.slice(0, 20).map((a) => ({
      id: a._id,
      start: a.start,
      end: a.end,
      dayKey: dayKeyOfTehran(new Date(a.start)),
      barberName: a.barberId?.displayName ?? '',
      serviceTitle: a.serviceId?.title ?? '',
      customerName: a.customerId?.name || a.walkInName || 'بدون نام',
      customerMobile: a.customerId?.mobile || a.walkInMobile || '',
      depositAmount: a.depositAmount ?? 0,
      paymentStatus: a.paymentStatus ?? 'unpaid',
    })),
  };
}

async function findScheduleConflicts(shop, { nextWorkingHours, nextHolidays, now = new Date() } = {}) {
  const baseShop = typeof shop.toObject === 'function' ? shop.toObject() : { ...shop };
  const previewShop = {
    ...baseShop,
    workingHours: nextWorkingHours !== undefined ? nextWorkingHours : shop.workingHours,
    holidays: nextHolidays !== undefined ? nextHolidays : shop.holidays,
  };

  const upcoming = await queryFutureActive({ shopId: shop._id }, now);
  return upcoming.filter((a) => {
    const check = isWithinWorkingSchedule({
      shop: previewShop,
      start: new Date(a.start),
      end: new Date(a.end),
    });
    return !check.ok;
  });
}

async function findBarberServiceConflicts(barberId, serviceId, { now = new Date() } = {}) {
  return queryFutureActive({ barberId, serviceId }, now);
}

async function findBarberConflicts(barberId, { now = new Date() } = {}) {
  return queryFutureActive({ barberId }, now);
}

async function findShopConflicts(shopId, { now = new Date() } = {}) {
  return queryFutureActive({ shopId }, now);
}

async function findBarberLeaveConflicts(barberId, leave, { now = new Date() } = {}) {
  const upcoming = await queryFutureActive({ barberId }, now);
  return upcoming.filter((a) => appointmentOverlapsLeave(a, leave));
}

module.exports = {
  formatBlockerDetails,
  findScheduleConflicts,
  findBarberServiceConflicts,
  findBarberConflicts,
  findShopConflicts,
  findBarberLeaveConflicts,
};
