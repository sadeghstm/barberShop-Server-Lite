'use strict';

const router = require('express').Router();
const locationsController = require('../controllers/locations');

router.get('/states', locationsController.states);
router.get('/cities', locationsController.cities);

module.exports = router;
