'use strict';

const router = require('express').Router();
const { authenticate } = require('../middlewares/auth');
const walletController = require('../controllers/wallet');

router.get('/', authenticate, walletController.getMine);
router.get('/transactions', authenticate, walletController.listMyTransactions);
router.post('/topup', authenticate, walletController.topUp);

module.exports = router;
