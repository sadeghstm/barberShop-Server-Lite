'use strict';

const mongoose = require('mongoose');
const { WALLET_TX_TYPES } = require('../constants/enums');

const { Schema } = mongoose;

const walletTransactionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    type: { type: String, enum: WALLET_TX_TYPES, required: true, immutable: true },
    amount: { type: Number, required: true, min: 1, immutable: true },
    signedAmount: { type: Number, required: true, immutable: true },
    balanceAfter: { type: Number, required: true, min: 0, immutable: true },
    appointmentId: { type: Schema.Types.ObjectId, ref: 'Appointment', default: null, immutable: true },
    description: { type: String, trim: true, maxlength: 200, default: '', immutable: true },
    ref: { type: String, trim: true, maxlength: 64, default: '', immutable: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
  },
  { collection: 'walletTransactions', timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

walletTransactionSchema.index({ userId: 1, createdAt: -1 });
walletTransactionSchema.index({ appointmentId: 1 });

module.exports =
  mongoose.models.WalletTransaction || mongoose.model('WalletTransaction', walletTransactionSchema);
