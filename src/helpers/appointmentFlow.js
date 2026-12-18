'use strict';

const { APPOINTMENT_STATUS, LIVE_QUEUE_STATUSES } = require('../constants/enums');
const { AppError } = require('./AppError');

const HOLD_STATUSES = Object.freeze([APPOINTMENT_STATUS.HELD, APPOINTMENT_STATUS.PENDING_PAYMENT]);

function activeOverlapFilter(now = new Date()) {
  const nowDate = new Date(now);
  return {
    $or: [
      { status: { $in: LIVE_QUEUE_STATUSES } },
      {
        status: { $in: HOLD_STATUSES },
        heldUntil: { $gt: nowDate },
      },
    ],
  };
}

function isBlockingAppointment(appt, now = new Date()) {
  if (!appt) return false;
  if (LIVE_QUEUE_STATUSES.includes(appt.status)) return true;
  if (HOLD_STATUSES.includes(appt.status)) {
    if (!appt.heldUntil) return true;
    return new Date(appt.heldUntil).getTime() > new Date(now).getTime();
  }
  return false;
}

const ALLOWED_TRANSITIONS = Object.freeze({
  [APPOINTMENT_STATUS.HELD]: Object.freeze([
    APPOINTMENT_STATUS.CONFIRMED,
    APPOINTMENT_STATUS.BOOKED,
    APPOINTMENT_STATUS.EXPIRED,
    APPOINTMENT_STATUS.CANCELLED,
  ]),
  [APPOINTMENT_STATUS.PENDING_PAYMENT]: Object.freeze([
    APPOINTMENT_STATUS.CONFIRMED,
    APPOINTMENT_STATUS.BOOKED,
    APPOINTMENT_STATUS.EXPIRED,
    APPOINTMENT_STATUS.CANCELLED,
  ]),
  [APPOINTMENT_STATUS.CONFIRMED]: Object.freeze([
    APPOINTMENT_STATUS.ARRIVED,
    APPOINTMENT_STATUS.IN_PROGRESS,
    APPOINTMENT_STATUS.CANCELLED,
    APPOINTMENT_STATUS.NO_SHOW,
  ]),
  [APPOINTMENT_STATUS.BOOKED]: Object.freeze([
    APPOINTMENT_STATUS.ARRIVED,
    APPOINTMENT_STATUS.IN_PROGRESS,
    APPOINTMENT_STATUS.CANCELLED,
    APPOINTMENT_STATUS.NO_SHOW,
  ]),
  [APPOINTMENT_STATUS.ARRIVED]: Object.freeze([
    APPOINTMENT_STATUS.IN_PROGRESS,
    APPOINTMENT_STATUS.CANCELLED,
  ]),
  [APPOINTMENT_STATUS.IN_PROGRESS]: Object.freeze([
    APPOINTMENT_STATUS.COMPLETED,
    APPOINTMENT_STATUS.CANCELLED,
  ]),
  [APPOINTMENT_STATUS.NO_SHOW]: Object.freeze([
    APPOINTMENT_STATUS.ARRIVED,
  ]),
  [APPOINTMENT_STATUS.COMPLETED]: Object.freeze([]),
  [APPOINTMENT_STATUS.EXPIRED]: Object.freeze([]),
  [APPOINTMENT_STATUS.CANCELLED]: Object.freeze([]),
});

function normalizeStatus(status) {
  if (status === APPOINTMENT_STATUS.PENDING_PAYMENT) return APPOINTMENT_STATUS.HELD;
  if (status === APPOINTMENT_STATUS.BOOKED) return APPOINTMENT_STATUS.CONFIRMED;
  return status;
}

function canTransition(from, to) {
  const allowed = ALLOWED_TRANSITIONS[from] || ALLOWED_TRANSITIONS[normalizeStatus(from)] || [];
  return allowed.includes(to) || allowed.includes(normalizeStatus(to));
}

function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw AppError.conflict(
      'این نوبت دیگر قابل تغییر به این وضعیت نیست',
      { from, to },
      'INVALID_STATUS_TRANSITION',
    );
  }
}

function isActiveHold(appt, now = new Date()) {
  if (!appt) return false;
  const isHoldStatus =
    appt.status === APPOINTMENT_STATUS.HELD || appt.status === APPOINTMENT_STATUS.PENDING_PAYMENT;
  if (!isHoldStatus || !appt.heldUntil) return false;
  return new Date(appt.heldUntil).getTime() > new Date(now).getTime();
}

module.exports = {
  HOLD_STATUSES,
  activeOverlapFilter,
  isBlockingAppointment,
  ALLOWED_TRANSITIONS,
  normalizeStatus,
  canTransition,
  assertTransition,
  isActiveHold,
};
