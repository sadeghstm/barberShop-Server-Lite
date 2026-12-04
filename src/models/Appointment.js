'use strict';

const mongoose = require('mongoose');
const {
  APPOINTMENT_STATUSES,
  APPOINTMENT_STATUS,
  PAYMENT_STATUSES,
  PAYMENT_STATUS,
  APPOINTMENT_SOURCES,
  APPOINTMENT_SOURCE,
} = require('../constants/enums');

const { Schema } = mongoose;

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
    price: { type: Number, required: true, min: 0 },
    durationMinutes: { type: Number, min: 5, max: 480, default: 30 },
    depositAmount: { type: Number, min: 0, default: 0 },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: PAYMENT_STATUS.UNPAID },
    paymentRef: { type: String, trim: true, maxlength: 64, default: '' },
    paidAt: { type: Date, default: null },
    status: { type: String, enum: APPOINTMENT_STATUSES, default: APPOINTMENT_STATUS.BOOKED },
  },
  { collection: 'appointments', timestamps: true, versionKey: false },
);

appointmentSchema.index({ barberId: 1, start: 1 });
appointmentSchema.index({ shopId: 1, start: 1 });
appointmentSchema.index({ customerId: 1, start: -1 });

module.exports = mongoose.models.Appointment || mongoose.model('Appointment', appointmentSchema);
