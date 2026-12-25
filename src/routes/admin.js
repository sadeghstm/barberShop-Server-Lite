'use strict';

const router = require('express').Router();
const { ROLES } = require('../constants/roles');
const { authenticate, requireRole } = require('../middlewares/auth');
const reportController = require('../controllers/report');

const adminOnly = [authenticate, requireRole(ROLES.ADMIN, ROLES.SUPER_ADMIN)];

router.get('/overview', adminOnly, reportController.adminOverview);

module.exports = router;
