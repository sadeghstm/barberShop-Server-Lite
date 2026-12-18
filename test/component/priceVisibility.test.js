'use strict';

const assert = require('node:assert/strict');
const { createFakeReq, createFakeRes, isolateModules } = require('../helpers/fakes');

const SHOP_ID = '64b7f0c2a1b2c3d4e5f60718';
const BARBER_ID = '64b7f0c2a1b2c3d4e5f60719';
const SERVICE_ID = '64b7f0c2a1b2c3d4e5f60720';

describe('سیاست نمایش قیمت خدمات آرایشگر (priceVisibility)', () => {
  let restore;
  let barberServiceController;
  let currentPolicy = 'loggedInOnly';

  before(() => {
    restore = isolateModules({
      'services/shop.js': {
        getActiveOrThrow: async (id) => ({ _id: id, isActive: true, priceVisibility: currentPolicy }),
      },
      'services/barber.js': {
        getInShopOrThrow: async (shopId, barberId) => ({ _id: barberId, shopId }),
      },
      'services/barberService.js': {
        list: async () => [
          {
            serviceId: { _id: SERVICE_ID, title: 'اصلاح سر و ریش' },
            price: 250000,
            durationMinutes: 30,
            isActive: true,
          },
        ],
      },
    });
    barberServiceController = require('../../src/controllers/barberService');
  });

  after(() => {
    restore?.();
  });

  it('سیاست loggedInOnly: برای کاربر مهمان فیلد price کاملاً حذف می‌شود و priceHidden: true است', async () => {
    currentPolicy = 'loggedInOnly';
    const res = createFakeRes();
    await barberServiceController.list(createFakeReq({ params: { shopId: SHOP_ID, barberId: BARBER_ID } }), res);

    assert.equal(res.body.priceVisible, false);
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].priceHidden, true);
    assert.equal('price' in res.body.items[0], false);
  });

  it('سیاست loggedInOnly: برای کاربر لاگین‌شده قیمت برگردانده می‌شود و priceHidden: false است', async () => {
    currentPolicy = 'loggedInOnly';
    const res = createFakeRes();
    await barberServiceController.list(
      createFakeReq({ params: { shopId: SHOP_ID, barberId: BARBER_ID }, auth: { userId: 'u1', role: 'customer' } }),
      res,
    );

    assert.equal(res.body.priceVisible, true);
    assert.equal(res.body.items[0].priceHidden, false);
    assert.equal(res.body.items[0].price, 250000);
  });

  it('سیاست public: حتی برای کاربر مهمان هم قیمت نمایش داده می‌شود', async () => {
    currentPolicy = 'public';
    const guestRes = createFakeRes();
    await barberServiceController.list(createFakeReq({ params: { shopId: SHOP_ID, barberId: BARBER_ID } }), guestRes);

    assert.equal(guestRes.body.priceVisible, true);
    assert.equal(guestRes.body.items[0].priceHidden, false);
    assert.equal(guestRes.body.items[0].price, 250000);

    const authRes = createFakeRes();
    await barberServiceController.list(
      createFakeReq({ params: { shopId: SHOP_ID, barberId: BARBER_ID }, auth: { userId: 'u1', role: 'customer' } }),
      authRes,
    );
    assert.equal(authRes.body.priceVisible, true);
    assert.equal(authRes.body.items[0].priceHidden, false);
    assert.equal(authRes.body.items[0].price, 250000);
  });
});
