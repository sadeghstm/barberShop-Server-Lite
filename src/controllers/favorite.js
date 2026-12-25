'use strict';

const v = require('../helpers/validate');
const { PRICE_VISIBILITIES, normalizeWorkingHours } = require('../helpers/schedule');
const favoriteService = require('../services/favorite');

const shopView = (s) => ({
  id: s._id,
  name: s.name,
  slug: s.slug,
  province: s.province ?? '',
  city: s.city ?? '',
  address: s.address ?? '',
  phone: s.phone ?? '',
  priceVisibility: PRICE_VISIBILITIES.includes(s.priceVisibility) ? s.priceVisibility : 'loggedInOnly',
  workingHours: normalizeWorkingHours(s.workingHours),
  holidays: Array.isArray(s.holidays) ? s.holidays.map((h) => ({ date: h.date, reason: h.reason ?? '' })) : [],
  ratingAverage: s.ratingAverage ?? 0,
  ratingCount: s.ratingCount ?? 0,
  isActive: s.isActive,
  isFavorite: true,
});

exports.listMine = async (req, res) => {
  const shops = await favoriteService.listForUser(req.auth.userId);
  res.json({ items: shops.map(shopView) });
};

exports.add = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const { shop, isFavorite } = await favoriteService.add(req.auth.userId, shopId);
  res.status(201).json({ shop: shopView(shop), isFavorite });
};

exports.remove = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const result = await favoriteService.remove(req.auth.userId, shopId);
  res.json(result);
};
