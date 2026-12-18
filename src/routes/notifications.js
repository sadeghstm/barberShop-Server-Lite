'use strict';

const router = require('express').Router();
const { authenticate } = require('../middlewares/auth');
const notificationController = require('../controllers/notification');

router.get('/', authenticate, notificationController.listMine);
router.post('/read-all', authenticate, notificationController.markAllRead);
router.patch('/:id/read', authenticate, notificationController.markRead);

module.exports = router;
