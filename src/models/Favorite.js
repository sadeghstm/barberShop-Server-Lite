'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const favoriteSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, immutable: true },
  },
  { collection: 'favorites', timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

favoriteSchema.index({ userId: 1, shopId: 1 }, { unique: true });
favoriteSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models.Favorite || mongoose.model('Favorite', favoriteSchema);
