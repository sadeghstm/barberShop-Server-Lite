'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const barberLeaveSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, immutable: true },
    barberId: { type: Schema.Types.ObjectId, ref: 'Barber', required: true, immutable: true },
    date: { type: String, required: true, trim: true }, // YYYY-MM-DD (Asia/Tehran)
    isFullDay: { type: Boolean, default: true },
    startTime: { type: String, trim: true, default: null }, // HH:mm
    endTime: { type: String, trim: true, default: null }, // HH:mm
    reason: { type: String, trim: true, maxlength: 200, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { collection: 'barberLeaves', timestamps: true, versionKey: false },
);

barberLeaveSchema.index({ barberId: 1, date: 1 });
barberLeaveSchema.index({ shopId: 1, date: 1 });

module.exports = mongoose.models.BarberLeave || mongoose.model('BarberLeave', barberLeaveSchema);
