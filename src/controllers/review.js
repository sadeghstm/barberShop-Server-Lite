'use strict';

const v = require('../helpers/validate');
const { isPlatformStaff } = require('../helpers/roles');
const appointmentService = require('../services/appointment');
const shopService = require('../services/shop');
const reviewService = require('../services/review');

const view = (r) => ({
  id: r._id,
  shopId: r.shopId?._id ?? r.shopId,
  barberId: r.barberId?._id ?? r.barberId,
  barberName: r.barberId?.displayName ?? undefined,
  serviceId: r.serviceId?._id ?? r.serviceId,
  serviceTitle: r.serviceId?.title ?? undefined,
  appointmentId: r.appointmentId?._id ?? r.appointmentId,
  customerId: r.customerId?._id ?? r.customerId,
  customerName: r.customerId?.name || 'مشتری',
  rating: r.rating,
  comment: r.comment ?? '',
  reply: r.reply?.text
    ? {
        text: r.reply.text,
        repliedBy: r.reply.repliedBy ?? null,
        repliedAt: r.reply.repliedAt ?? null,
      }
    : null,
  createdAt: r.createdAt,
});

exports.createForAppointment = async (req, res) => {
  const appointment = await appointmentService.getOrThrow(v.objectId(req.params.id, 'id'));
  const review = await reviewService.createForAppointment(appointment, req.auth.userId, {
    rating: req.body?.rating,
    comment: req.body?.comment,
  });

  await req.audit({
    action: 'review.create',
    entityType: 'reviews',
    entityId: review._id,
    after: view(review),
    meta: { shopId: review.shopId, barberId: review.barberId, rating: review.rating },
  });

  res.status(201).json({ review: view(review) });
};

exports.listForShop = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  await shopService.getActiveOrThrow(shopId);
  const barberId = req.query.barberId ? v.objectId(req.query.barberId, 'barberId') : undefined;
  const page = v.integer(req.query.page, { fallback: 1 });
  const limit = v.integer(req.query.limit, { fallback: 20, max: 100 });

  const result = await reviewService.listForShop(shopId, { barberId, page, limit });
  res.json({
    total: result.total,
    page: result.page,
    limit: result.limit,
    averageRating: result.averageRating,
    ratingCount: result.ratingCount,
    items: result.items.map(view),
  });
};

exports.reply = async (req, res) => {
  const shopId = v.objectId(req.params.shopId, 'shopId');
  const reviewId = v.objectId(req.params.reviewId, 'reviewId');
  await shopService.getOrThrow(shopId);

  const review = await reviewService.replyToReview(shopId, reviewId, {
    actorUserId: req.auth.userId,
    text: req.body?.text,
  });

  await req.audit({
    action: 'review.reply',
    entityType: 'reviews',
    entityId: review._id,
    after: view(review),
    meta: { shopId },
  });

  res.json({ review: view(review) });
};

exports.remove = async (req, res) => {
  const reviewId = v.objectId(req.params.id, 'id');
  const isAdmin = isPlatformStaff(req.auth.roles);
  const deleted = await reviewService.removeReview(reviewId, {
    actorUserId: req.auth.userId,
    isAdmin,
  });

  await req.audit({
    action: 'review.delete',
    entityType: 'reviews',
    entityId: deleted._id,
    before: view(deleted),
    meta: { shopId: deleted.shopId },
  });

  res.json({ deleted: true, id: deleted._id });
};
