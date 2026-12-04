'use strict';

const router = require('express').Router();
const { ROLES } = require('../constants/roles');
const { authenticate, optionalAuthenticate, requireRole } = require('../middlewares/auth');
const serviceController = require('../controllers/service');

const adminOnly = [authenticate, requireRole(ROLES.ADMIN, ROLES.SUPER_ADMIN)];

router.get('/', optionalAuthenticate, serviceController.list);
router.post('/', adminOnly, serviceController.create);
router.patch('/:id', adminOnly, serviceController.update);
router.delete('/:id', adminOnly, serviceController.remove);

module.exports = router;
