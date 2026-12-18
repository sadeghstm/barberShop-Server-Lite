'use strict';

const router = require('express').Router();
const { ROLES } = require('../constants/roles');
const { authenticate, requireRole } = require('../middlewares/auth');
const auditController = require('../controllers/audit');

const adminOnly = [authenticate, requireRole(ROLES.ADMIN, ROLES.SUPER_ADMIN)];

router.get('/', adminOnly, auditController.listAll);

module.exports = router;
