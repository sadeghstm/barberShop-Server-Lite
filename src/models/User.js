'use strict';

const mongoose = require('mongoose');
const { ROLES } = require('../constants/roles');

const { Schema } = mongoose;

const MOBILE_PATTERN = /^09\d{9}$/;

const userSchema = new Schema(
  {
    mobile: { type: String, required: true, match: MOBILE_PATTERN, immutable: true },
    name: { type: String, trim: true, maxlength: 80, default: '' },
    roles: { type: [{ type: String, enum: Object.values(ROLES) }], default: [ROLES.CUSTOMER] },
    walletBalance: { type: Number, min: 0, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { collection: 'users', timestamps: true, versionKey: false },
);

userSchema.index({ mobile: 1 }, { unique: true });

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
module.exports.MOBILE_PATTERN = MOBILE_PATTERN;
