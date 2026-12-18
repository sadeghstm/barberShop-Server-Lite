'use strict';

const v = require('../helpers/validate');
const { WALLET_TX_TYPES } = require('../constants/enums');
const walletService = require('../services/wallet');

const txView = (tx) => ({
  id: tx._id,
  type: tx.type,
  amount: tx.amount,
  signedAmount: tx.signedAmount,
  balanceAfter: tx.balanceAfter,
  appointmentId: tx.appointmentId ?? null,
  description: tx.description ?? '',
  ref: tx.ref ?? '',
  createdAt: tx.createdAt,
});

exports.getMine = async (req, res) => {
  const [{ balance }, recent] = await Promise.all([
    walletService.getBalance(req.auth.userId),
    walletService.listTransactions(req.auth.userId, { page: 1, limit: 10 }),
  ]);
  res.json({
    balance,
    recentTransactions: recent.items.map(txView),
  });
};

exports.listMyTransactions = async (req, res) => {
  const page = v.integer(req.query.page, { fallback: 1 });
  const limit = v.integer(req.query.limit, { fallback: 20, max: 100 });
  const type = req.query.type ? v.oneOf(req.query.type, 'type', WALLET_TX_TYPES) : undefined;

  const result = await walletService.listTransactions(req.auth.userId, { page, limit, type });
  res.json({
    total: result.total,
    page: result.page,
    limit: result.limit,
    items: result.items.map(txView),
  });
};

exports.topUp = async (req, res) => {
  const amount = v.int(req.body?.amount, 'amount', {
    min: walletService.MIN_TOPUP_AMOUNT,
    max: walletService.MAX_TOPUP_AMOUNT,
  });

  const { balance, transaction } = await walletService.topUp(req.auth.userId, {
    amount,
    actorUserId: req.auth.userId,
  });

  await req.audit({
    action: 'wallet.topup',
    entityType: 'walletTransactions',
    entityId: transaction._id,
    after: txView(transaction),
    meta: { amount, balanceAfter: balance },
  });

  res.status(201).json({
    balance,
    transaction: txView(transaction),
  });
};

exports.adjustUserWallet = async (req, res) => {
  const targetUserId = v.objectId(req.params.id, 'id');
  const amount = req.body?.amount;
  const reason = v.string(req.body?.reason, 'reason', { min: 5, max: 200 });

  const { balance, transaction } = await walletService.adjust(targetUserId, {
    amount,
    reason,
    actorUserId: req.auth.userId,
  });

  await req.audit({
    action: 'wallet.adjust',
    entityType: 'walletTransactions',
    entityId: transaction._id,
    after: txView(transaction),
    meta: { targetUserId, amount, reason, balanceAfter: balance },
  });

  res.status(201).json({
    userId: targetUserId,
    balance,
    transaction: txView(transaction),
  });
};
