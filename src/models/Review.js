'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const replySchema = new Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 400 },
    repliedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    repliedAt: { type: Date, required: true },
  },
  { _id: false },
);

const reviewSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, immutable: true },
    barberId: { type: Schema.Types.ObjectId, ref: 'Barber', required: true, immutable: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true, immutable: true },
    appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true, immutable: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
    reply: { type: replySchema, default: null },
  },
  { collection: 'reviews', timestamps: true, versionKey: false },
);

reviewSchema.index({ appointmentId: 1 }, { unique: true });
reviewSchema.index({ shopId: 1, createdAt: -1 });
reviewSchema.index({ barberId: 1, createdAt: -1 });

module.exports = mongoose.models.Review || mongoose.model('Review', reviewSchema);
