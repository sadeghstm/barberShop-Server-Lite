'use strict';

const router = require('express').Router();
const { ROLES } = require('../constants/roles');
const { authenticate, optionalAuthenticate, requireRole, requireShopAccess } = require('../middlewares/auth');
const shopController = require('../controllers/shop');
const barberController = require('../controllers/barber');
const barberServiceController = require('../controllers/barberService');
const appointmentController = require('../controllers/appointment');

const adminOnly = [authenticate, requireRole(ROLES.ADMIN, ROLES.SUPER_ADMIN)];
const ownerOrAdmin = [authenticate, requireRole(ROLES.SHOP_OWNER, ROLES.ADMIN, ROLES.SUPER_ADMIN), requireShopAccess()];
const shopStaff = [authenticate, requireRole(ROLES.BARBER, ROLES.ADMIN, ROLES.SUPER_ADMIN), requireShopAccess()];

router.get('/', optionalAuthenticate, shopController.list);
router.post('/', adminOnly, shopController.create);
router.get('/:shopId', optionalAuthenticate, shopController.get);
router.patch('/:shopId', ownerOrAdmin, shopController.update);
router.patch('/:shopId/activate', adminOnly, shopController.activate);
router.patch('/:shopId/owner', adminOnly, shopController.transferOwner);
router.delete('/:shopId', adminOnly, shopController.remove);

router.get('/:shopId/barbers', optionalAuthenticate, barberController.list);
router.post('/:shopId/barbers', ownerOrAdmin, barberController.create);
router.patch('/:shopId/barbers/:barberId', ownerOrAdmin, barberController.update);
router.patch('/:shopId/barbers/:barberId/activate', ownerOrAdmin, barberController.activate);
router.delete('/:shopId/barbers/:barberId', ownerOrAdmin, barberController.remove);

router.get('/:shopId/barbers/:barberId/services', optionalAuthenticate, barberServiceController.list);
router.put('/:shopId/barbers/:barberId/services/:serviceId', ownerOrAdmin, barberServiceController.set);
router.delete('/:shopId/barbers/:barberId/services/:serviceId', ownerOrAdmin, barberServiceController.remove);

router.get('/:shopId/appointments', shopStaff, appointmentController.listForShop);
router.post('/:shopId/appointments/walk-in', shopStaff, appointmentController.createWalkIn);
router.patch('/:shopId/appointments/:id/status', shopStaff, appointmentController.changeStatus);

module.exports = router;
