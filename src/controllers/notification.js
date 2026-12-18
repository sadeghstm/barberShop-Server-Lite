'use strict';

const v = require('../helpers/validate');
const notificationService = require('../services/notification');

const view = (n) => ({
  id: n._id,
  type: n.type,
  title: n.title,
  message: n.message,
  appointmentId: n.appointmentId ?? null,
  shopId: n.shopId ?? null,
  meta: n.meta ?? {},
  isRead: Boolean(n.isRead),
  readAt: n.readAt ?? null,
  createdAt: n.createdAt,
});

exports.listMine = async (req, res) => {
  const page = v.integer(req.query.page, { fallback: 1 });
  const limit = v.integer(req.query.limit, { fallback: 20, max: 100 });
  const unreadOnly = req.query.unreadOnly === 'true';

  const result = await notificationService.listForUser(req.auth.userId, { page, limit, unreadOnly });
  res.json({
    total: result.total,
    unreadCount: result.unreadCount,
    page: result.page,
    limit: result.limit,
    items: result.items.map(view),
  });
};

exports.markRead = async (req, res) => {
  const id = v.objectId(req.params.id, 'id');
  const notification = await notificationService.markRead(req.auth.userId, id);
  res.json({ notification: view(notification) });
};

exports.markAllRead = async (req, res) => {
  const { updatedCount } = await notificationService.markAllRead(req.auth.userId);
  res.json({ updatedCount });
};
