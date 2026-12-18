'use strict';

const mongoose = require('mongoose');
const { WEEKDAYS, PRICE_VISIBILITIES, defaultWorkingHours } = require('../helpers/schedule');

const { Schema } = mongoose;

const intervalSchema = new Schema(
  {
    start: { type: String, required: true, trim: true },
    end: { type: String, required: true, trim: true },
  },
  { _id: false },
);

const workingDaySchema = new Schema(
  {
    day: { type: String, enum: WEEKDAYS, required: true },
    isOpen: { type: Boolean, default: true },
    intervals: {
      type: [intervalSchema],
      default: function defaultIntervals() {
        return this.day === 'fri' ? [] : [{ start: '09:00', end: '21:00' }];
      },
    },
  },
  { _id: false },
);

const holidaySchema = new Schema(
  {
    date: { type: String, required: true, trim: true },
    reason: { type: String, trim: true, maxlength: 120, default: '' },
  },
  { _id: false },
);

const shopSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    slug: { type: String, required: true, trim: true, lowercase: true, match: /^[a-z0-9][a-z0-9-]{1,60}$/ },
    province: { type: String, trim: true, maxlength: 60, default: '' },
    city: { type: String, trim: true, maxlength: 60, default: '' },
    address: { type: String, trim: true, maxlength: 300, default: '' },
    phone: { type: String, trim: true, maxlength: 20, default: '' },
    workingHours: { type: [workingDaySchema], default: defaultWorkingHours },
    holidays: { type: [holidaySchema], default: () => [] },
    priceVisibility: { type: String, enum: PRICE_VISIBILITIES, default: 'loggedInOnly' },
    ratingAverage: { type: Number, min: 0, max: 5, default: 0 },
    ratingCount: { type: Number, min: 0, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { collection: 'shops', timestamps: true, versionKey: false },
);

shopSchema.index({ slug: 1 }, { unique: true });
shopSchema.index({ province: 1, city: 1, isActive: 1 });
shopSchema.index({ city: 1, isActive: 1 });

const Shop = mongoose.models.Shop || mongoose.model('Shop', shopSchema);
Shop.defaultWorkingHours = defaultWorkingHours;
Shop.WEEKDAYS = WEEKDAYS;
Shop.PRICE_VISIBILITIES = PRICE_VISIBILITIES;

module.exports = Shop;

