'use strict';

const mongoose = require('mongoose');
const { NOTIFICATION_TYPES } = require('../constants/enums');

const { Schema } = mongoose;

const notificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    message: { type: String, required: true, trim: true, maxlength: 500 },
    appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', default: null },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', default: null },
    meta: { type: Schema.Types.Mixed, default: () => ({}) },
    isRead: { type: Boolean, default: false },
    readAt: { type: Date, default: null },
  },
  { collection: 'notifications', timestamps: true, versionKey: false },
);

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
