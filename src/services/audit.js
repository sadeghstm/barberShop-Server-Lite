'use strict';

const AuditLog = require('../models/AuditLog');
const { logger } = require('../helpers/logger');
const { buildEntry } = require('../helpers/auditEntry');

async function record(entry) {
  const doc = buildEntry(entry);
  try {
    return await AuditLog.create(doc);
  } catch (err) {
    logger.error({ err, action: doc.action, entityType: doc.entityType }, 'audit write failed');
    throw err;
  }
}

module.exports = { record };
