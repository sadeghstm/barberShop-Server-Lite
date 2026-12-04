'use strict';

const { TEHRAN_OFFSET_MINUTES } = require('../constants/time');

const DAY_MS = 24 * 60 * 60 * 1000;
const OFFSET_MS = TEHRAN_OFFSET_MINUTES * 60 * 1000;

function dayRange(dayKey) {
  const from = new Date(Date.parse(`${dayKey}T00:00:00Z`) - OFFSET_MS);
  return { from, to: new Date(from.getTime() + DAY_MS) };
}

function dayKeyOfTehran(date = new Date()) {
  const shifted = new Date(new Date(date).getTime() + OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

module.exports = { dayRange, dayKeyOfTehran };
