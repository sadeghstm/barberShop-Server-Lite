'use strict';

const Service = require('../models/Service');
const { AppError } = require('../helpers/AppError');

const DUPLICATE_KEY = 11000;

async function getOrThrow(id) {
  const service = await Service.findById(id);
  if (!service) throw AppError.notFound('خدمت یافت نشد');
  return service;
}

async function list({ includeInactive = false } = {}) {
  return Service.find(includeInactive ? {} : { isActive: true }).sort({ title: 1 });
}

async function create({ title, description }) {
  try {
    return await Service.create({ title, description });
  } catch (err) {
    if (err.code === DUPLICATE_KEY) throw AppError.conflict('این خدمت قبلاً تعریف شده است');
    throw err;
  }
}

async function update(service, changes) {
  Object.assign(service, changes);
  return service.save();
}

async function deactivate(service) {
  service.isActive = false;
  return service.save();
}

module.exports = { getOrThrow, list, create, update, deactivate };
