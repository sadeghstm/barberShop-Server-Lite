'use strict';

const v = require('../helpers/validate');
const { isPlatformStaff } = require('../helpers/roles');
const serviceService = require('../services/service');

const view = (s) => ({ id: s._id, title: s.title, description: s.description, isActive: s.isActive });

exports.list = async (req, res) => {
  const staff = Boolean(req.auth && isPlatformStaff(req.auth.roles));
  const includeInactive = staff && req.query.includeInactive === 'true';
  const items = await serviceService.list({ includeInactive });
  res.json({ items: items.map(view) });
};

exports.create = async (req, res) => {
  const service = await serviceService.create({
    title: v.string(req.body?.title, 'title', { min: 2, max: 80 }),
    description: v.string(req.body?.description, 'description', { min: 0, max: 500, optional: true }) ?? '',
  });
  await req.audit({ action: 'service.create', entityType: 'services', entityId: service._id, after: service });
  res.status(201).json({ service: view(service) });
};

exports.update = async (req, res) => {
  const b = req.body ?? {};
  const service = await serviceService.getOrThrow(v.objectId(req.params.id, 'id'));
  const before = view(service);
  const changes = {};
  if (b.title !== undefined) changes.title = v.string(b.title, 'title', { min: 2, max: 80 });
  if (b.description !== undefined) changes.description = v.string(b.description, 'description', { min: 0, max: 500 });
  if (b.isActive !== undefined) changes.isActive = v.boolean(b.isActive, 'isActive');
  await serviceService.update(service, changes);
  await req.audit({ action: 'service.update', entityType: 'services', entityId: service._id, before, after: view(service) });
  res.json({ service: view(service) });
};

exports.remove = async (req, res) => {
  const service = await serviceService.getOrThrow(v.objectId(req.params.id, 'id'));
  const before = view(service);
  await serviceService.deactivate(service);
  await req.audit({ action: 'service.deactivate', entityType: 'services', entityId: service._id, before, after: view(service) });
  res.json({ service: view(service) });
};
