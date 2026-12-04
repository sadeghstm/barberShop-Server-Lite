'use strict';

const auditService = require('../services/audit');

function attachAudit(req, res, next) {
  req.audit = (entry) =>
    auditService.record({
      ...entry,
      actor: entry.actor ?? req.auth,
      requestId: entry.requestId ?? req.id,
      ip: entry.ip ?? req.ip,
    });
  next();
}

module.exports = attachAudit;
