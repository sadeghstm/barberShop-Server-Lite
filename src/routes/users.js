'use strict';

const router = require('express').Router();
const { ROLES } = require('../constants/roles');
const { authenticate, requireRole } = require('../middlewares/auth');
const userController = require('../controllers/user');
const walletController = require('../controllers/wallet');

const adminOnly = [authenticate, requireRole(ROLES.ADMIN, ROLES.SUPER_ADMIN)];
const superAdminOnly = [authenticate, requireRole(ROLES.SUPER_ADMIN)];

router.patch('/me', authenticate, userController.updateMe);

router.get('/', adminOnly, userController.list);
router.get('/:id', adminOnly, userController.get);
router.patch('/:id/active', adminOnly, userController.setActive);
router.patch('/:id/roles', superAdminOnly, userController.setRoles);
router.post('/:id/wallet-adjust', adminOnly, walletController.adjustUserWallet);
router.delete('/:id', adminOnly, userController.deactivate);

module.exports = router;
