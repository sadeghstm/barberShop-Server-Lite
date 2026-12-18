'use strict';

const router = require('express').Router();
const { authenticate } = require('../middlewares/auth');
const reviewController = require('../controllers/review');

router.delete('/:id', authenticate, reviewController.remove);

module.exports = router;
