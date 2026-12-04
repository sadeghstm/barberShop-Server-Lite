'use strict';

const mongoose = require('mongoose');

const { Schema } = mongoose;

const serviceSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { collection: 'services', timestamps: true, versionKey: false },
);

serviceSchema.index({ title: 1 }, { unique: true });

module.exports = mongoose.models.Service || mongoose.model('Service', serviceSchema);
