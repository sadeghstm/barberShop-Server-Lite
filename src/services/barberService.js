'use strict';

const BarberService = require('../models/BarberService');
const Service = require('../models/Service');
const { AppError } = require('../helpers/AppError');

async function list(barberId) {
  const rows = await BarberService.find({ barberId, isActive: true }).populate({
    path: 'serviceId',
    match: { isActive: true },
    select: 'title',
  });
  return rows.filter((row) => row.serviceId);
}

async function set(barber, serviceId, { price, durationMinutes }) {
  const service = await Service.findById(serviceId);
  if (!service || !service.isActive) throw AppError.notFound('خدمت یافت نشد');

  const doc = await BarberService.findOneAndUpdate(
    { barberId: barber._id, serviceId },
    { $set: { price, durationMinutes, isActive: true }, $setOnInsert: { shopId: barber.shopId } },
    { upsert: true, new: true, runValidators: true },
  );
  return doc.populate('serviceId', 'title');
}

async function remove(barberId, serviceId) {
  const row = await BarberService.findOneAndUpdate({ barberId, serviceId }, { isActive: false }, { new: true });
  if (!row) throw AppError.notFound('این خدمت برای آرایشگر ثبت نشده است');
  return row;
}

module.exports = { list, set, remove };
