'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const barberServiceSchema = new Schema(
  {
    barberId: { type: Schema.Types.ObjectId, ref: 'Barber', required: true, immutable: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, immutable: true },
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service', required: true, immutable: true },
    price: { type: Number, required: true, min: 0 },
    durationMinutes: { type: Number, required: true, min: 5, max: 480 },
    isActive: { type: Boolean, default: true },
  },
  { collection: 'barberServices', timestamps: true, versionKey: false },
);

barberServiceSchema.index({ barberId: 1, serviceId: 1 }, { unique: true });

module.exports = mongoose.models.BarberService || mongoose.model('BarberService', barberServiceSchema);
