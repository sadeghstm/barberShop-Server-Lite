'use strict';

const v = require('../helpers/validate');
const { AppError } = require('../helpers/AppError');
const auditService = require('../services/audit');
const shopService = require('../services/shop');

const view = (log) => ({
  id: log._id,
  actor: log.actor,
  action: log.action,
  entityType: log.entityType,
  entityId: log.entityId ?? null,
  before: log.before ?? null,
  after: log.after ?? null,
  meta: log.meta ?? null,
  requestId: log.requestId ?? null,
  ip: log.ip ?? null,
  at: log.at,
});

function parseQueryFilters(req) {
  const page = v.integer(req.query.page, { fallback: 1 });
  const limit = v.integer(req.query.limit, { fallback: 25, max: 100 });
  const action = req.query.action ? v.string(req.query.action, 'action', { min: 1, max: 100 }) : undefined;
  const entityType = req.query.entityType
    ? v.string(req.query.entityType, 'entityType', { min: 1, max: 60 })
    : undefined;
  const entityId = req.query.entityId ? v.objectId(req.query.entityId, 'entityId') : undefined;
  const actorUserId = req.query.actorUserId ? v.objectId(req.query.actorUserId, 'actorUserId') : undefined;
  const from = req.query.from ? v.dayKey(req.query.from, 'from') : undefined;
  const to = req.query.to ? v.dayKey(req.query.to, 'to') : undefined;

  if (from && to && from > to) {
    throw AppError.validation('تاریخ شروع نمی‌تواند بعد از تاریخ پایان باشد');
  }

  const { fromDate, toDate } = auditService.parseAuditDateRange({ from, to });
  return { page, limit, action, entityType, entityId, actorUserId, fromDate, toDate };
}

exports.listAll = async (req, res) => {
  const filters = parseQueryFilters(req);
  const shopId = req.query.shopId ? v.objectId(req.query.shopId, 'shopId') : undefined;
  const result = await auditService.list({ ...filters, shopId });
  res.json({
    total: result.total,
    page: result.page,
    limit: result.limit,
    items: result.items.map(view),
  });
};

exports.listForShop = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  await shopService.getOrThrow(shopId);
  const filters = parseQueryFilters(req);
  const result = await auditService.list({ ...filters, shopId });
  res.json({
    total: result.total,
    page: result.page,
    limit: result.limit,
    items: result.items.map(view),
  });
};
