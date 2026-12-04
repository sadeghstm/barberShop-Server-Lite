'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const shopSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    slug: { type: String, required: true, trim: true, lowercase: true, match: /^[a-z0-9][a-z0-9-]{1,60}$/ },
    province: { type: String, trim: true, maxlength: 60, default: '' },
    city: { type: String, trim: true, maxlength: 60, default: '' },
    address: { type: String, trim: true, maxlength: 300, default: '' },
    phone: { type: String, trim: true, maxlength: 20, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { collection: 'shops', timestamps: true, versionKey: false },
);

shopSchema.index({ slug: 1 }, { unique: true });
shopSchema.index({ province: 1, city: 1, isActive: 1 });
shopSchema.index({ city: 1, isActive: 1 });

module.exports = mongoose.models.Shop || mongoose.model('Shop', shopSchema);
