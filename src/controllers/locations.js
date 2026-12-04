'use strict';

const locationsService = require('../services/locations');

exports.states = async (req, res) => {
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;
  const items = await locationsService.listStates({ state });
  res.json({ items });
};

exports.cities = async (req, res) => {
  const stateId = typeof req.query.state_id === 'string' ? req.query.state_id.trim() : undefined;
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;
  const city = typeof req.query.city === 'string' ? req.query.city : undefined;
  const items = await locationsService.listCities({ stateId, state, city });
  res.json({ items });
};
