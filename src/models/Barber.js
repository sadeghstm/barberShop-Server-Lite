'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const barberSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, immutable: true },
    isOwner: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    displayName: { type: String, trim: true, maxlength: 80, default: '' },
    ratingAverage: { type: Number, min: 0, max: 5, default: 0 },
    ratingCount: { type: Number, min: 0, default: 0 },
  },
  { collection: 'barbers', timestamps: true, versionKey: false },
);

barberSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { isActive: true } });
barberSchema.index({ shopId: 1 }, { unique: true, partialFilterExpression: { isOwner: true, isActive: true }, name: 'one_active_owner_per_shop' });
barberSchema.index({ shopId: 1, isActive: 1 });

module.exports = mongoose.models.Barber || mongoose.model('Barber', barberSchema);
