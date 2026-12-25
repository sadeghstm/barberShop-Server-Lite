'use strict';

const router = require('express').Router();
const { authenticate } = require('../middlewares/auth');
const favoriteController = require('../controllers/favorite');

router.get('/', authenticate, favoriteController.listMine);
router.post('/:shopId', authenticate, favoriteController.add);
router.delete('/:shopId', authenticate, favoriteController.remove);

module.exports = router;
