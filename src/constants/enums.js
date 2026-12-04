'use strict';

const APPOINTMENT_STATUS = Object.freeze({
  PENDING_PAYMENT: 'pendingPayment',
  BOOKED: 'booked',
  IN_PROGRESS: 'inProgress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

const ACTIVE_APPOINTMENT_STATUSES = Object.freeze([
  APPOINTMENT_STATUS.PENDING_PAYMENT,
  APPOINTMENT_STATUS.BOOKED,
  APPOINTMENT_STATUS.IN_PROGRESS,
]);

const PAYMENT_STATUS = Object.freeze({
  UNPAID: 'unpaid',
  PAID: 'paid',
  FAILED: 'failed',
  REFUNDED: 'refunded',
});

const APPOINTMENT_SOURCE = Object.freeze({
  ONLINE: 'online',
  WALK_IN: 'walkIn',
});

module.exports = {
  APPOINTMENT_STATUS,
  APPOINTMENT_STATUSES: Object.values(APPOINTMENT_STATUS),
  ACTIVE_APPOINTMENT_STATUSES,
  PAYMENT_STATUS,
  PAYMENT_STATUSES: Object.values(PAYMENT_STATUS),
  APPOINTMENT_SOURCE,
  APPOINTMENT_SOURCES: Object.values(APPOINTMENT_SOURCE),
};
