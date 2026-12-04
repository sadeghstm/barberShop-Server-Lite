'use strict';

const router = require('express').Router();

router.use('/health', require('./health'));
router.use('/api/auth', require('./auth'));
router.use('/api/users', require('./users'));
router.use('/api/shops', require('./shops'));
router.use('/api/services', require('./services'));
router.use('/api/appointments', require('./appointments'));
router.use('/api/locations', require('./locations'));

module.exports = router;
