'use strict';

const router = require('express').Router();
const { ROLES } = require('../constants/roles');
const { authenticate, optionalAuthenticate, requireRole, requireShopAccess } = require('../middlewares/auth');
const shopController = require('../controllers/shop');
const barberController = require('../controllers/barber');
const barberServiceController = require('../controllers/barberService');
const appointmentController = require('../controllers/appointment');
const reportController = require('../controllers/report');
const auditController = require('../controllers/audit');
const reviewController = require('../controllers/review');
const barberLeaveController = require('../controllers/barberLeave');

const adminOnly = [authenticate, requireRole(ROLES.ADMIN, ROLES.SUPER_ADMIN)];
const ownerOrAdmin = [authenticate, requireRole(ROLES.SHOP_OWNER, ROLES.ADMIN, ROLES.SUPER_ADMIN), requireShopAccess()];
const shopStaff = [authenticate, requireRole(ROLES.BARBER, ROLES.SHOP_OWNER, ROLES.ADMIN, ROLES.SUPER_ADMIN), requireShopAccess()];

router.get('/', optionalAuthenticate, shopController.list);
router.post('/', adminOnly, shopController.create);
router.get('/:shopId', optionalAuthenticate, shopController.get);
router.patch('/:shopId', ownerOrAdmin, shopController.update);
router.patch('/:shopId/activate', adminOnly, shopController.activate);
router.patch('/:shopId/owner', adminOnly, shopController.transferOwner);
router.delete('/:shopId', adminOnly, shopController.remove);
router.get('/:shopId/reports/summary', ownerOrAdmin, reportController.shopSummary);
router.get('/:shopId/audit-logs', ownerOrAdmin, auditController.listForShop);

router.get('/:shopId/reviews', reviewController.listForShop);
router.post('/:shopId/reviews/:reviewId/reply', ownerOrAdmin, reviewController.reply);

router.get('/:shopId/barbers', optionalAuthenticate, barberController.list);
router.post('/:shopId/barbers', ownerOrAdmin, barberController.create);
router.patch('/:shopId/barbers/:barberId', ownerOrAdmin, barberController.update);
router.patch('/:shopId/barbers/:barberId/activate', ownerOrAdmin, barberController.activate);
router.delete('/:shopId/barbers/:barberId', ownerOrAdmin, barberController.remove);

router.get('/:shopId/barbers/:barberId/services', optionalAuthenticate, barberServiceController.list);
router.get('/:shopId/barbers/:barberId/slots', optionalAuthenticate, appointmentController.availableSlots);
router.get('/:shopId/barbers/:barberId/queue-status', appointmentController.queueStatus);
router.get('/:shopId/barbers/:barberId/leaves', optionalAuthenticate, barberLeaveController.list);
router.post('/:shopId/barbers/:barberId/leaves', shopStaff, barberLeaveController.create);
router.delete('/:shopId/barbers/:barberId/leaves/:leaveId', shopStaff, barberLeaveController.remove);
router.put('/:shopId/barbers/:barberId/services/:serviceId', ownerOrAdmin, barberServiceController.set);
router.delete('/:shopId/barbers/:barberId/services/:serviceId', ownerOrAdmin, barberServiceController.remove);

router.get('/:shopId/appointments', shopStaff, appointmentController.listForShop);
router.post('/:shopId/appointments/walk-in', shopStaff, appointmentController.createWalkIn);
router.post('/:shopId/appointments/:id/arrive', shopStaff, appointmentController.arrive);
router.post('/:shopId/appointments/:id/start', shopStaff, appointmentController.startVisit);
router.post('/:shopId/appointments/:id/finish', shopStaff, appointmentController.finishVisit);
router.patch('/:shopId/appointments/:id/no-show-hold', shopStaff, appointmentController.toggleNoShowHold);
router.post('/:shopId/appointments/:id/no-show', shopStaff, appointmentController.markNoShow);
router.post('/:shopId/appointments/:id/revert-no-show', ownerOrAdmin, appointmentController.revertNoShow);
router.post('/:shopId/appointments/:id/cancel-request', shopStaff, appointmentController.requestCancel);
router.delete('/:shopId/appointments/:id/cancel-request', shopStaff, appointmentController.withdrawCancelRequest);
router.post('/:shopId/appointments/:id/emergency-cancel', ownerOrAdmin, appointmentController.emergencyCancel);
router.patch('/:shopId/appointments/:id/status', shopStaff, appointmentController.changeStatus);

module.exports = router;

