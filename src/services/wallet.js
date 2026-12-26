'use strict';

const crypto = require('node:crypto');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const { isMongoReady } = require('../db/mongo');
const { WALLET_TX_TYPE } = require('../constants/enums');
const { AppError } = require('../helpers/AppError');
const v = require('../helpers/validate');
const lockService = require('./lock');

const MIN_TOPUP_AMOUNT = 1000;
const MAX_TOPUP_AMOUNT = 50_000_000;

function isWalletStoreReady() {
  if (isMongoReady()) return true;
  const isMockedUser = typeof User.findOneAndUpdate === 'function' && !User.schema;
  const isMockedTx = typeof WalletTransaction.create === 'function' && !WalletTransaction.schema;
  return isMockedUser && isMockedTx;
}

function makeRef(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

// MongoDB transactions require a replica set or mongos. Keep the existing standalone
// and in-memory development paths compatible, without claiming their writes are atomic.
async function withWalletTransaction(fn) {
  const connection = User.db;
  if (connection?.readyState !== 1 || WalletTransaction.db !== connection) return fn(null);
  const hello = await connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') return fn(null);
  return connection.transaction((session) => fn(session));
}

async function createLedger(entry, session) {
  if (!session) return WalletTransaction.create(entry);
  const [transaction] = await WalletTransaction.create([entry], { session });
  return transaction;
}

async function getBalance(userId, { session } = {}) {
  const user = await User.findById(userId, null, session ? { session } : undefined);
  if (!user) throw AppError.notFound('کاربر یافت نشد');
  return {
    balance: user.walletBalance ?? 0,
    user,
  };
}

async function listTransactions(userId, { page = 1, limit = 20, type } = {}) {
  const filter = { userId };
  if (type) filter.type = type;

  const [items, total] = await Promise.all([
    WalletTransaction.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    WalletTransaction.countDocuments(filter),
  ]);

  return { items, total, page, limit };
}

async function credit(
  userId,
  {
    amount,
    type = WALLET_TX_TYPE.TOPUP,
    appointmentId = null,
    description = '',
    ref = '',
    createdBy = null,
  },
) {
  const positiveAmount = v.int(amount, 'amount', { min: 1 });
  const lockKey = `lock:wallet:${userId}`;

  return lockService.withLock(lockKey, () => withWalletTransaction(async (session) => {
    // A cancellation retry after a persisted refund must not credit the wallet twice.
    if (type === WALLET_TX_TYPE.DEPOSIT_REFUND && ref && typeof WalletTransaction.findOne === 'function') {
      const existing = await WalletTransaction.findOne({ userId, type, ref }, null, session ? { session } : undefined);
      if (existing) {
        const { balance, user } = await getBalance(userId, { session });
        return { balance, transaction: existing, user };
      }
    }
    const updatedUser = await User.findOneAndUpdate(
      { _id: userId },
      { $inc: { walletBalance: positiveAmount } },
      { new: true, ...(session && { session }) },
    );
    if (!updatedUser) throw AppError.notFound('کاربر یافت نشد');

    const balanceAfter = updatedUser.walletBalance ?? positiveAmount;
    const tx = await createLedger({
      userId,
      type,
      amount: positiveAmount,
      signedAmount: positiveAmount,
      balanceAfter,
      appointmentId: appointmentId ?? null,
      description,
      ref: ref || makeRef('WLT'),
      createdBy: createdBy ?? null,
    }, session);

    return { balance: balanceAfter, transaction: tx, user: updatedUser };
  }));
}

async function debit(
  userId,
  {
    amount,
    type = WALLET_TX_TYPE.DEPOSIT_PAY,
    appointmentId = null,
    description = '',
    ref = '',
    createdBy = null,
  },
) {
  const positiveAmount = v.int(amount, 'amount', { min: 1 });
  const lockKey = `lock:wallet:${userId}`;

  return lockService.withLock(lockKey, () => withWalletTransaction(async (session) => {
    const updatedUser = await User.findOneAndUpdate(
      { _id: userId, walletBalance: { $gte: positiveAmount } },
      { $inc: { walletBalance: -positiveAmount } },
      { new: true, ...(session && { session }) },
    );

    if (!updatedUser) {
      const existing = await User.findById(userId, null, session ? { session } : undefined);
      if (!existing) throw AppError.notFound('کاربر یافت نشد');
      throw AppError.conflict(
        'موجودی کیف پول کافی نیست',
        { required: positiveAmount, available: existing.walletBalance ?? 0 },
        'INSUFFICIENT_WALLET_BALANCE',
      );
    }

    const balanceAfter = updatedUser.walletBalance ?? 0;
    const tx = await createLedger({
      userId,
      type,
      amount: positiveAmount,
      signedAmount: -positiveAmount,
      balanceAfter,
      appointmentId: appointmentId ?? null,
      description,
      ref: ref || makeRef('WLP'),
      createdBy: createdBy ?? null,
    }, session);

    return { balance: balanceAfter, transaction: tx, user: updatedUser };
  }));
}

async function topUp(userId, { amount, actorUserId }) {
  const validAmount = v.int(amount, 'amount', { min: MIN_TOPUP_AMOUNT, max: MAX_TOPUP_AMOUNT });
  return credit(userId, {
    amount: validAmount,
    type: WALLET_TX_TYPE.TOPUP,
    description: 'افزایش اعتبار کیف پول',
    ref: makeRef('TOP'),
    createdBy: actorUserId ?? userId,
  });
}

async function adjust(userId, { amount, reason, actorUserId }) {
  if (!Number.isInteger(amount) || amount === 0) {
    throw AppError.validation('مبلغ تعدیل باید عدد صحیح غیرصفر باشد', [
      { field: 'amount', message: 'مبلغ تعدیل باید عدد صحیح غیرصفر باشد' },
    ]);
  }
  const cleanReason = v.string(reason, 'reason', { min: 5, max: 200 });
  if (amount > 0) {
    return credit(userId, {
      amount,
      type: WALLET_TX_TYPE.ADJUSTMENT,
      description: cleanReason,
      ref: makeRef('ADJ'),
      createdBy: actorUserId ?? null,
    });
  }
  return debit(userId, {
    amount: Math.abs(amount),
    type: WALLET_TX_TYPE.ADJUSTMENT,
    description: cleanReason,
    ref: makeRef('ADJ'),
    createdBy: actorUserId ?? null,
  });
}

module.exports = {
  MIN_TOPUP_AMOUNT,
  MAX_TOPUP_AMOUNT,
  isWalletStoreReady,
  getBalance,
  listTransactions,
  credit,
  debit,
  topUp,
  adjust,
};
