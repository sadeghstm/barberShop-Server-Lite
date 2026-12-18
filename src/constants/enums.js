'use strict';

const APPOINTMENT_STATUS = Object.freeze({
  HELD: 'held',
  CONFIRMED: 'confirmed',
  ARRIVED: 'arrived',
  IN_PROGRESS: 'inProgress',
  COMPLETED: 'completed',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
  NO_SHOW: 'noShow',
  // Legacy compatibility aliases
  PENDING_PAYMENT: 'pendingPayment',
  BOOKED: 'booked',
});

const LIVE_QUEUE_STATUSES = Object.freeze([
  APPOINTMENT_STATUS.CONFIRMED,
  APPOINTMENT_STATUS.ARRIVED,
  APPOINTMENT_STATUS.IN_PROGRESS,
  APPOINTMENT_STATUS.BOOKED,
]);

const BLOCKING_STATUSES = Object.freeze([
  APPOINTMENT_STATUS.HELD,
  APPOINTMENT_STATUS.PENDING_PAYMENT,
  APPOINTMENT_STATUS.CONFIRMED,
  APPOINTMENT_STATUS.ARRIVED,
  APPOINTMENT_STATUS.IN_PROGRESS,
  APPOINTMENT_STATUS.BOOKED,
]);

const ACTIVE_APPOINTMENT_STATUSES = BLOCKING_STATUSES;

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

const CANCEL_REQUEST_STATUS = Object.freeze({
  PENDING: 'pending',
  ACCEPTED: 'accepted',
  REJECTED: 'rejected',
  WITHDRAWN: 'withdrawn',
});

const CANCELLATION_BY = Object.freeze({
  CUSTOMER: 'customer',
  SHOP_REQUEST: 'shopRequest',
  SHOP_EMERGENCY: 'shopEmergency',
  ADMIN: 'admin',
  SYSTEM: 'system',
});

const PAYMENT_METHOD = Object.freeze({
  NONE: 'none',
  GATEWAY: 'gateway',
  WALLET: 'wallet',
});

const REFUND_DESTINATION = Object.freeze({
  NONE: 'none',
  GATEWAY: 'gateway',
  WALLET: 'wallet',
});

const WALLET_TX_TYPE = Object.freeze({
  TOPUP: 'topup',
  DEPOSIT_PAY: 'depositPay',
  DEPOSIT_REFUND: 'depositRefund',
  ADJUSTMENT: 'adjustment',
});

const NOTIFICATION_TYPE = Object.freeze({
  APPOINTMENT_CONFIRMED: 'appointment.confirmed',
  APPOINTMENT_DELAYED: 'appointment.delayed',
  CANCEL_REQUEST_RECEIVED: 'cancelRequest.received',
  CANCEL_REQUEST_RESPONDED: 'cancelRequest.responded',
  APPOINTMENT_EMERGENCY_CANCELLED: 'appointment.emergencyCancelled',
  APPOINTMENT_NO_SHOW: 'appointment.noShow',
  APPOINTMENT_NO_SHOW_REVERTED: 'appointment.noShowReverted',
  REVIEW_REPLIED: 'review.replied',
});

module.exports = {
  APPOINTMENT_STATUS,
  APPOINTMENT_STATUSES: Object.freeze([...new Set(Object.values(APPOINTMENT_STATUS))]),
  LIVE_QUEUE_STATUSES,
  BLOCKING_STATUSES,
  ACTIVE_APPOINTMENT_STATUSES,
  PAYMENT_STATUS,
  PAYMENT_STATUSES: Object.values(PAYMENT_STATUS),
  APPOINTMENT_SOURCE,
  APPOINTMENT_SOURCES: Object.values(APPOINTMENT_SOURCE),
  CANCEL_REQUEST_STATUS,
  CANCEL_REQUEST_STATUSES: Object.values(CANCEL_REQUEST_STATUS),
  CANCELLATION_BY,
  CANCELLATION_BYS: Object.values(CANCELLATION_BY),
  PAYMENT_METHOD,
  PAYMENT_METHODS: Object.values(PAYMENT_METHOD),
  REFUND_DESTINATION,
  REFUND_DESTINATIONS: Object.values(REFUND_DESTINATION),
  WALLET_TX_TYPE,
  WALLET_TX_TYPES: Object.values(WALLET_TX_TYPE),
  NOTIFICATION_TYPE,
  NOTIFICATION_TYPES: Object.values(NOTIFICATION_TYPE),
};

