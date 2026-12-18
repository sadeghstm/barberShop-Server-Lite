'use strict';

const AuditLog = require('../models/AuditLog');
const Appointment = require('../models/Appointment');
const { logger } = require('../helpers/logger');
const { buildEntry } = require('../helpers/auditEntry');
const { dayRange } = require('../helpers/dayRange');

async function record(entry) {
  const doc = buildEntry(entry);
  try {
    return await AuditLog.create(doc);
  } catch (err) {
    logger.error({ err, action: doc.action, entityType: doc.entityType }, 'audit write failed');
    throw err;
  }
}

async function list({
  shopId,
  actorUserId,
  action,
  entityType,
  entityId,
  fromDate,
  toDate,
  page = 1,
  limit = 25,
} = {}) {
  const filter = {};

  if (action) filter.action = action;
  if (entityType) filter.entityType = entityType;
  if (entityId) filter.entityId = entityId;
  if (actorUserId) filter['actor.userId'] = actorUserId;

  if (fromDate || toDate) {
    filter.at = {};
    if (fromDate) filter.at.$gte = fromDate;
    if (toDate) filter.at.$lt = toDate;
  }

  if (shopId) {
    const shopAppointments = await Appointment.find({ shopId }).select('_id');
    const apptIds = shopAppointments.map((a) => a._id);
    const scopeOr = [
      { 'actor.shopId': shopId },
      { entityType: 'shops', entityId: shopId },
      ...(apptIds.length > 0 ? [{ entityType: 'appointments', entityId: { $in: apptIds } }] : []),
    ];
    filter.$or = scopeOr;
  }

  const [items, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ at: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    AuditLog.countDocuments(filter),
  ]);

  return { items, total, page, limit };
}

function parseAuditDateRange({ from, to } = {}) {
  const fromDate = from ? dayRange(from).from : undefined;
  const toDate = to ? dayRange(to).to : undefined;
  return { fromDate, toDate };
}

module.exports = { record, list, parseAuditDateRange };
