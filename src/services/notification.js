'use strict';

const Notification = require('../models/Notification');
const User = require('../models/User');
const { isMongoReady } = require('../db/mongo');
const { config } = require('../config');
const { logger } = require('../helpers/logger');
const { AppError } = require('../helpers/AppError');
const sms = require('./sms');

function isNotificationStoreReady() {
  if (isMongoReady()) return true;
  return typeof Notification.create === 'function' && !Notification.schema;
}

function formatTehranClock(date) {
  const tehranMs = new Date(date).getTime() + 210 * 60 * 1000;
  const d = new Date(tehranMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

async function notify(
  userId,
  {
    type,
    title,
    message,
    appointmentId = null,
    shopId = null,
    meta = {},
    sendSms = false,
  },
) {
  if (!userId || !isNotificationStoreReady()) return null;

  const doc = await Notification.create({
    userId,
    type,
    title,
    message,
    appointmentId: appointmentId ?? null,
    shopId: shopId ?? null,
    meta: meta ?? {},
  });

  if (sendSms && config.smsEnabled) {
    try {
      const user = await User.findById(userId);
      if (user?.mobile) {
        await sms.sendText(user.mobile, `${title}\n${message}`);
      }
    } catch (err) {
      logger.warn({ userId, type, err: err.message }, 'notification sms dispatch failed');
    }
  }

  return doc;
}

async function notifySafe(userId, payload) {
  try {
    return await notify(userId, payload);
  } catch (err) {
    logger.warn({ userId, type: payload?.type, err: err.message }, 'notification creation skipped');
    return null;
  }
}

async function listForUser(userId, { page = 1, limit = 20, unreadOnly = false } = {}) {
  const filter = { userId };
  if (unreadOnly) filter.isRead = false;

  const [items, total, unreadCount] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId, isRead: false }),
  ]);

  return { items, total, unreadCount, page, limit };
}

async function markRead(userId, notificationId) {
  const updated = await Notification.findOneAndUpdate(
    { _id: notificationId, userId },
    { $set: { isRead: true, readAt: new Date() } },
    { new: true },
  );
  if (!updated) throw AppError.notFound('اعلان یافت نشد');
  return updated;
}

async function markAllRead(userId) {
  const res = await Notification.updateMany(
    { userId, isRead: false },
    { $set: { isRead: true, readAt: new Date() } },
  );
  return { updatedCount: res?.modifiedCount ?? 0 };
}

module.exports = {
  isNotificationStoreReady,
  formatTehranClock,
  notify,
  notifySafe,
  listForUser,
  markRead,
  markAllRead,
};
