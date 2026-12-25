'use strict';

const v = require('../helpers/validate');
const reportService = require('../services/report');

exports.shopSummary = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const barberId = req.query.barberId ? v.objectId(req.query.barberId, 'barberId') : undefined;
  const date = typeof req.query.date === 'string' ? req.query.date : undefined;
  const from = typeof req.query.from === 'string' ? req.query.from : undefined;
  const to = typeof req.query.to === 'string' ? req.query.to : undefined;

  const summary = await reportService.getShopSummary(shopId, {
    date,
    from,
    to,
    barberId,
  });

  res.json(summary);
};

exports.adminOverview = async (req, res) => {
  const date = typeof req.query.date === 'string' ? req.query.date : undefined;
  const from = typeof req.query.from === 'string' ? req.query.from : undefined;
  const to = typeof req.query.to === 'string' ? req.query.to : undefined;

  const overview = await reportService.getPlatformOverview({ date, from, to });
  res.json(overview);
};
