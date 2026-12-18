'use strict';

const router = require('express').Router();
const { authenticate } = require('../middlewares/auth');
const appointmentController = require('../controllers/appointment');

router.post('/', authenticate, appointmentController.create);
router.get('/', authenticate, appointmentController.listMine);
router.get('/:id', authenticate, appointmentController.get);
router.get('/:id/cancel-preview', authenticate, appointmentController.cancelPreview);
router.post('/:id/pay', authenticate, appointmentController.pay);
router.post('/:id/release', authenticate, appointmentController.release);
router.patch('/:id', authenticate, appointmentController.update);
router.patch('/:id/cancel', authenticate, appointmentController.cancel);
router.post('/:id/cancel-request/respond', authenticate, appointmentController.respondCancelRequest);

module.exports = router;

