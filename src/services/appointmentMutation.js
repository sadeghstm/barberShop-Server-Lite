'use strict';

const Appointment = require('../models/Appointment');
const { AppError } = require('../helpers/AppError');
const { dayKeyOfTehran } = require('../helpers/dayRange');
const { withLock } = require('./lock');

const idOf = (value) => value?._id ?? value;
const keyOf = (value) => value instanceof Date ? value.getTime() : String(idOf(value) ?? '');
const fields = ['status', 'start', 'end', 'barberId', 'customerId', 'serviceId', 'price', 'durationMinutes',
  'depositAmount', 'paymentStatus', 'heldUntil', 'noShowHold', 'arrivedAt', 'startedAt', 'finishedAt'];
const signature = (a) => JSON.stringify([
  ...fields.map((field) => keyOf(a[field])),
  keyOf(a.cancelRequest?.status), keyOf(a.cancelRequest?.requestedAt),
]);

function withBarberSchedule(barberId, fn) {
  return withLock(`lock:barber-schedule:${idOf(barberId)}`, fn);
}

async function currentAppointment(appointment) {
  if (!appointment._id || typeof Appointment.findById !== 'function') return appointment;
  const latest = await Appointment.findById(appointment._id);
  if (!latest) throw AppError.notFound('نوبت یافت نشد');
  return latest;
}

function serializeAppointment(fn, { dayLock = false } = {}) {
  return async (appointment, ...args) => {
    const initial = signature(appointment);
    const run = async () => {
      const latest = await currentAppointment(appointment);
      if (signature(latest) !== initial || signature(appointment) !== initial) {
        throw AppError.conflict('وضعیت نوبت تغییر کرده است؛ اطلاعات را دوباره بارگذاری کنید', undefined, 'APPOINTMENT_CHANGED');
      }
      return fn(appointment, ...args);
    };
    const locked = () => dayLock && appointment.barberId && appointment.start
      ? withLock(`lock:barber:${idOf(appointment.barberId)}:${dayKeyOfTehran(new Date(appointment.start))}`, run)
      : run();
    return appointment._id ? withLock(`lock:appointment:${appointment._id}`, locked) : locked();
  };
}

async function withCurrentJobAppointment(appointment, fn) {
  try {
    return await withLock(`lock:appointment:${appointment._id}`, async () => {
      const current = await currentAppointment(appointment);
      const run = async () => fn(await currentAppointment(current));
      if (!current.barberId || !current.start) return run();
      const dayKey = dayKeyOfTehran(new Date(current.start));
      return withLock(`lock:barber:${idOf(current.barberId)}:${dayKey}`, run);
    });
  } catch (err) {
    // A competing API request or a removed appointment can be retried on the next job tick.
    if (err.code === 'LOCK_BUSY' || err.code === 'NOT_FOUND') return undefined;
    throw err;
  }
}

module.exports = { serializeAppointment, currentAppointment, withBarberSchedule, withCurrentJobAppointment };
