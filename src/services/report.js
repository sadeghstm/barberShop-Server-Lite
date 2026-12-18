'use strict';

const Appointment = require('../models/Appointment');
const shopService = require('./shop');
const { resolveReportDateRange, summarizeShopAppointments } = require('../helpers/reports');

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

module.exports = { getShopSummary };
