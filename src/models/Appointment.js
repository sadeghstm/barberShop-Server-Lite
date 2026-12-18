'use strict';

const mongoose = require('mongoose');
const {
  APPOINTMENT_STATUSES,
  APPOINTMENT_STATUS,
  PAYMENT_STATUSES,
  PAYMENT_STATUS,
  APPOINTMENT_SOURCES,
  APPOINTMENT_SOURCE,
  CANCEL_REQUEST_STATUSES,
  CANCELLATION_BYS,
  PAYMENT_METHOD,
  PAYMENT_METHODS,
  REFUND_DESTINATION,
  REFUND_DESTINATIONS,
} = require('../constants/enums');

const { Schema } = mongoose;

const cancelRequestSchema = new Schema(
  {
    status: { type: String, enum: CANCEL_REQUEST_STATUSES },
    reason: { type: String, trim: true, maxlength: 300 },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    requestedAt: { type: Date },
    respondedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    respondedAt: { type: Date, default: null },
  },
  { _id: false },
);

const cancellationSchema = new Schema(
  {
    by: { type: String, enum: CANCELLATION_BYS },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    at: { type: Date },
    depositRefunded: { type: Boolean, default: false },
    refundAmount: { type: Number, min: 0, default: 0 },
    refundDestination: { type: String, enum: REFUND_DESTINATIONS, default: REFUND_DESTINATION.NONE },
  },
  { _id: false },
);

const appointmentSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, immutable: true },
    barberId: { type: Schema.Types.ObjectId, ref: 'Barber', required: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    walkInName: { type: String, trim: true, maxlength: 80, default: '' },
    walkInMobile: { type: String, trim: true, maxlength: 20, default: '' },
    source: { type: String, enum: APPOINTMENT_SOURCES, default: APPOINTMENT_SOURCE.ONLINE },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    estimatedStart: {
      type: Date,
      default: function defaultEstimatedStart() {
        return this.start;
      },
    },
    estimatedEnd: {
      type: Date,
      default: function defaultEstimatedEnd() {
        return this.end;
      },
    },
    notifiedStart: { type: Date, default: null },
    heldUntil: { type: Date, default: null },
    arrivedAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    noShowHold: { type: Boolean, default: false },
    price: { type: Number, required: true, min: 0 },
    finalPrice: { type: Number, min: 0, default: null },
    paidInPerson: { type: Number, min: 0, default: null },
    durationMinutes: { type: Number, min: 5, max: 480, default: 30 },
    depositAmount: { type: Number, min: 0, default: 0 },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: PAYMENT_STATUS.UNPAID },
    paymentMethod: { type: String, enum: PAYMENT_METHODS, default: PAYMENT_METHOD.NONE },
    paymentRef: { type: String, trim: true, maxlength: 64, default: '' },
    paidAt: { type: Date, default: null },
    status: { type: String, enum: APPOINTMENT_STATUSES, default: APPOINTMENT_STATUS.CONFIRMED },
    cancelRequest: { type: cancelRequestSchema, default: null },
    cancellation: { type: cancellationSchema, default: null },
  },
  { collection: 'appointments', timestamps: true, versionKey: false },
);

appointmentSchema.index({ barberId: 1, start: 1 });
appointmentSchema.index({ shopId: 1, start: 1 });
appointmentSchema.index({ customerId: 1, start: -1 });
appointmentSchema.index({ status: 1, heldUntil: 1 });
appointmentSchema.index({ status: 1, noShowHold: 1, estimatedStart: 1 });

module.exports = mongoose.models.Appointment || mongoose.model('Appointment', appointmentSchema);

