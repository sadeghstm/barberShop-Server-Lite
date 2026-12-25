'use strict';

const router = require('express').Router();

router.get('/', (req, res) => res.json({ status: 'ok', service: 'barbershop-api' }));
router.get('/favicon.ico', (req, res) => res.status(204).end());

router.use('/health', require('./health'));
router.use('/api/auth', require('./auth'));
router.use('/api/users', require('./users'));
router.use('/api/shops', require('./shops'));
router.use('/api/services', require('./services'));
router.use('/api/appointments', require('./appointments'));
router.use('/api/locations', require('./locations'));
router.use('/api/wallet', require('./wallet'));
router.use('/api/audit-logs', require('./audit'));
router.use('/api/notifications', require('./notifications'));
router.use('/api/reviews', require('./reviews'));
router.use('/api/favorites', require('./favorites'));
router.use('/api/admin', require('./admin'));

module.exports = router;
