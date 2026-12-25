'use strict';

const Appointment = require('../models/Appointment');
const Shop = require('../models/Shop');
const Barber = require('../models/Barber');
const User = require('../models/User');
const Review = require('../models/Review');
const shopService = require('./shop');
const { resolveReportDateRange, summarizeShopAppointments } = require('../helpers/reports');
const { summarizeRatings } = require('./review');

async function getShopSummary(shopId, { date, from, to, barberId, now = new Date() } = {}) {
  const shop = await shopService.getOrThrow(shopId);
  const { fromKey, toKey, fromDate, toDate } = resolveReportDateRange({ date, from, to, now });

  const filter = {
    shopId: shop._id,
    start: { $gte: fromDate, $lt: toDate },
  };
  if (barberId) filter.barberId = barberId;

  let q = Appointment.find(filter);
  if (q && typeof q.populate === 'function') {
    q = q.populate('barberId', 'displayName').populate('serviceId', 'title');
  }
  const appointments = await q;
  const summary = summarizeShopAppointments(appointments);

  return {
    shopId: shop._id,
    shopName: shop.name,
    from: fromKey,
    to: toKey,
    ...summary,
  };
}

async function getPlatformOverview({ date, from, to, now = new Date() } = {}) {
  const { fromKey, toKey, fromDate, toDate } = resolveReportDateRange({ date, from, to, now });

  const [
    totalShops,
    activeShops,
    totalBarbers,
    activeBarbers,
    totalUsers,
    activeUsers,
    allReviews,
    rangeAppointments,
  ] = await Promise.all([
    Shop.countDocuments({}),
    Shop.countDocuments({ isActive: true }),
    Barber.countDocuments({}),
    Barber.countDocuments({ isActive: true }),
    User.countDocuments({}),
    User.countDocuments({ isActive: true }),
    Review.find({}).select('rating'),
    Appointment.find({ start: { $gte: fromDate, $lt: toDate } }),
  ]);

  const ratingStats = summarizeRatings(allReviews);
  const { counts, revenue } = summarizeShopAppointments(rangeAppointments);

  // Aggregate top shops inside range
  const byShopMap = new Map();
  for (const a of rangeAppointments) {
    if (!a) continue;
    const sId = String(a.shopId?._id ?? a.shopId ?? '');
    if (!sId) continue;
    if (!byShopMap.has(sId)) {
      byShopMap.set(sId, []);
    }
    byShopMap.get(sId).push(a);
  }

  const shopIds = [...byShopMap.keys()];
  const shopDocs = shopIds.length > 0 ? await Shop.find({ _id: { $in: shopIds } }).select('name city province') : [];
  const shopById = new Map(shopDocs.map((s) => [String(s._id), s]));

  const topShops = [...byShopMap.entries()]
    .map(([sId, list]) => {
      const stats = summarizeShopAppointments(list);
      const doc = shopById.get(sId);
      return {
        shopId: doc?._id ?? sId,
        shopName: doc?.name ?? '',
        city: doc?.city ?? '',
        completedCount: stats.counts.completed,
        totalAppointments: stats.counts.total,
        grossCompleted: stats.revenue.grossCompleted,
        totalCollected: stats.revenue.totalCollected,
      };
    })
    .sort((a, b) => b.totalCollected - a.totalCollected || b.completedCount - a.completedCount)
    .slice(0, 5);

  return {
    range: { from: fromKey, to: toKey },
    totals: {
      shops: {
        total: totalShops,
        active: activeShops,
        inactive: Math.max(0, totalShops - activeShops),
      },
      barbers: {
        total: totalBarbers,
        active: activeBarbers,
      },
      users: {
        total: totalUsers,
        active: activeUsers,
      },
      reviews: {
        total: ratingStats.count,
        averageRating: ratingStats.average,
      },
    },
    counts,
    revenue,
    topShops,
  };
}

module.exports = { getShopSummary, getPlatformOverview };
