'use strict';

const v = require('../helpers/validate');
const barberService = require('../services/barber');
const offerService = require('../services/barberService');

const view = (o, includePrice = true) => ({
  serviceId: o.serviceId?._id ?? o.serviceId,
  title: o.serviceId?.title,
  price: includePrice ? o.price : null,
  durationMinutes: o.durationMinutes,
  isActive: o.isActive,
});

const barberOf = (req) => barberService.getInShopOrThrow(v.objectId(req.params.shopId, 'shopId'), v.objectId(req.params.barberId, 'barberId'));

exports.list = async (req, res) => {
  const barber = await barberOf(req);
  const items = await offerService.list(barber._id);
  const isAuthenticated = Boolean(req.auth || req.user);
  res.json({ items: items.map((o) => view(o, isAuthenticated)) });
};

exports.set = async (req, res) => {
  const barber = await barberOf(req);
  const serviceId = v.objectId(req.params.serviceId, 'serviceId');
  const offer = await offerService.set(barber, serviceId, {
    price: v.int(req.body?.price, 'price', { min: 0 }),
    durationMinutes: v.int(req.body?.durationMinutes, 'durationMinutes', { min: 5, max: 480, multipleOf: 5 }),
  });
  await req.audit({ action: 'barberService.set', entityType: 'barberServices', entityId: offer._id, after: offer });
  res.json({ service: view(offer) });
};

exports.remove = async (req, res) => {
  const barber = await barberOf(req);
  const offer = await offerService.remove(barber._id, v.objectId(req.params.serviceId, 'serviceId'));
  await req.audit({ action: 'barberService.remove', entityType: 'barberServices', entityId: offer._id, after: offer });
  res.json({ service: view(offer) });
};
