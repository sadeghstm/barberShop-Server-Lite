'use strict';

const v = require('../helpers/validate');
const shopService = require('../services/shop');
const barberService = require('../services/barber');
const offerService = require('../services/barberService');

const view = (o, priceVisible = true) => ({
  serviceId: o.serviceId?._id ?? o.serviceId,
  title: o.serviceId?.title,
  durationMinutes: o.durationMinutes,
  isActive: o.isActive,
  priceHidden: !priceVisible,
  ...(priceVisible && { price: o.price }),
});

const barberOf = (req) => barberService.getInShopOrThrow(v.objectId(req.params.shopId, 'shopId'), v.objectId(req.params.barberId, 'barberId'));

exports.list = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const shop = await shopService.getActiveOrThrow(shopId);
  const barber = await barberService.getInShopOrThrow(shopId, v.objectId(req.params.barberId, 'barberId'));
  const items = await offerService.list(barber._id);
  const priceVisible = shop.priceVisibility === 'public' || Boolean(req.auth || req.user);
  res.json({
    priceVisible,
    items: items.map((o) => view(o, priceVisible)),
  });
};

exports.set = async (req, res) => {
  const barber = await barberOf(req);
  const serviceId = v.objectId(req.params.serviceId, 'serviceId');
  const offer = await offerService.set(barber, serviceId, {
    price: v.int(req.body?.price, 'price', { min: 0 }),
    durationMinutes: v.int(req.body?.durationMinutes, 'durationMinutes', { min: 5, max: 480, multipleOf: 5 }),
  });
  await req.audit({ action: 'barberService.set', entityType: 'barberServices', entityId: offer._id, after: offer });
  res.json({ service: view(offer, true) });
};

exports.remove = async (req, res) => {
  const barber = await barberOf(req);
  const forceCancel = req.query.forceCancel === 'true' || req.body?.forceCancel === true;
  const cancelReason = req.body?.cancelReason ?? req.query.cancelReason;
  const { offer, cancelledAppointments, refundedCount, totalRefundAmount } = await offerService.remove(
    barber._id,
    v.objectId(req.params.serviceId, 'serviceId'),
    {
      forceCancel,
      cancelReason,
      actorRole: req.auth?.roles,
    },
  );
  await req.audit({
    action: 'barberService.remove',
    entityType: 'barberServices',
    entityId: offer._id,
    after: offer,
    meta: { forceCancel, cancelReason, cancelledAppointments, refundedCount, totalRefundAmount },
  });
  res.json({
    service: view(offer, true),
    cancelledAppointments,
    ...(cancelledAppointments > 0 && { refundedCount, totalRefundAmount }),
  });
};

