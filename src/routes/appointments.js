'use strict';

const router = require('express').Router();
const { authenticate } = require('../middlewares/auth');
const appointmentController = require('../controllers/appointment');

router.post('/', authenticate, appointmentController.create);
router.get('/', authenticate, appointmentController.listMine);
router.get('/:id', authenticate, appointmentController.get);
router.post('/:id/pay', authenticate, appointmentController.pay);
router.patch('/:id', authenticate, appointmentController.update);
router.patch('/:id/cancel', authenticate, appointmentController.cancel);

module.exports = router;
