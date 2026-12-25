'use strict';

const Favorite = require('../models/Favorite');
const Shop = require('../models/Shop');
const { isMongoReady } = require('../db/mongo');
const shopService = require('./shop');

const DUPLICATE_KEY = 11000;

function isFavoriteStoreReady() {
  if (isMongoReady()) return true;
  return typeof Favorite.find === 'function' && !Favorite.schema;
}

async function add(userId, shopId) {
  const shop = await shopService.getActiveOrThrow(shopId);
  try {
    await Favorite.create({ userId, shopId: shop._id });
  } catch (err) {
    if (err.code !== DUPLICATE_KEY) throw err;
  }
  return { shop, isFavorite: true };
}

async function remove(userId, shopId) {
  await Favorite.deleteOne({ userId, shopId });
  return { shopId, isFavorite: false };
}

async function listForUser(userId) {
  const favs = await Favorite.find({ userId }).sort({ createdAt: -1 });
  if (favs.length === 0) return [];
  const shopIds = favs.map((f) => f.shopId);
  const shops = await Shop.find({ _id: { $in: shopIds }, isActive: true });
  const byId = new Map(shops.map((s) => [String(s._id), s]));
  return shopIds.map((id) => byId.get(String(id))).filter(Boolean);
}

async function getFavoriteShopIds(userId) {
  if (!userId || !isFavoriteStoreReady()) return new Set();
  const favs = await Favorite.find({ userId }).select('shopId');
  return new Set(favs.map((f) => String(f.shopId?._id ?? f.shopId)));
}

module.exports = {
  isFavoriteStoreReady,
  add,
  remove,
  listForUser,
  getFavoriteShopIds,
};
