'use strict';

const Review = require('../models/Review');
const Shop = require('../models/Shop');
const Barber = require('../models/Barber');
const { isMongoReady } = require('../db/mongo');
const { APPOINTMENT_STATUS, NOTIFICATION_TYPE } = require('../constants/enums');
const { AppError } = require('../helpers/AppError');
const v = require('../helpers/validate');
const notificationService = require('./notification');

const DUPLICATE_KEY = 11000;

function isReviewStoreReady() {
  if (isMongoReady()) return true;
  return typeof Review.find === 'function' && !Review.schema;
}

function summarizeRatings(reviews = []) {
  const count = reviews.length;
  if (count === 0) return { average: 0, count: 0 };
  const sum = reviews.reduce((acc, r) => acc + Number(r.rating || 0), 0);
  return {
    average: Math.round((sum / count) * 10) / 10,
    count,
  };
}

async function recomputeRatings(shopId, barberId) {
  if (!isReviewStoreReady()) return;

  const [shopReviews, barberReviews] = await Promise.all([
    Review.find({ shopId }),
    Review.find({ barberId }),
  ]);

  const shopStats = summarizeRatings(shopReviews);
  const barberStats = summarizeRatings(barberReviews);

  await Promise.all([
    Shop.updateOne(
      { _id: shopId },
      { $set: { ratingAverage: shopStats.average, ratingCount: shopStats.count } },
    ),
    Barber.updateOne(
      { _id: barberId },
      { $set: { ratingAverage: barberStats.average, ratingCount: barberStats.count } },
    ),
  ]);
}

async function createForAppointment(appointment, customerId, { rating, comment = '' }) {
  const ownerId = appointment.customerId?._id ?? appointment.customerId;
  if (!ownerId || String(ownerId) !== String(customerId)) {
    throw AppError.forbidden('فقط صاحب نوبت می‌تواند نظر ثبت کند');
  }
  if (appointment.status !== APPOINTMENT_STATUS.COMPLETED) {
    throw AppError.conflict(
      'ثبت امتیاز و نظر فقط پس از اتمام خدمت امکان‌پذیر است',
      { status: appointment.status },
      'APPOINTMENT_NOT_COMPLETED',
    );
  }

  const cleanRating = v.int(rating, 'rating', { min: 1, max: 5 });
  const cleanComment =
    comment !== undefined && comment !== null && String(comment).trim() !== ''
      ? v.string(comment, 'comment', { min: 0, max: 500 })
      : '';

  const existing = await Review.findOne({ appointmentId: appointment._id });
  if (existing) {
    throw AppError.conflict('برای این نوبت قبلاً نظر ثبت شده است', undefined, 'REVIEW_ALREADY_EXISTS');
  }

  const shopId = appointment.shopId?._id ?? appointment.shopId;
  const barberId = appointment.barberId?._id ?? appointment.barberId;
  const serviceId = appointment.serviceId?._id ?? appointment.serviceId;

  let review;
  try {
    review = await Review.create({
      shopId,
      barberId,
      serviceId,
      appointmentId: appointment._id,
      customerId: ownerId,
      rating: cleanRating,
      comment: cleanComment,
    });
  } catch (err) {
    if (err.code === DUPLICATE_KEY) {
      throw AppError.conflict('برای این نوبت قبلاً نظر ثبت شده است', undefined, 'REVIEW_ALREADY_EXISTS');
    }
    throw err;
  }

  await recomputeRatings(shopId, barberId);
  return review;
}

async function listForShop(shopId, { barberId, page = 1, limit = 20 } = {}) {
  const filter = { shopId };
  if (barberId) filter.barberId = barberId;

  const [items, total, allMatching] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('customerId', 'name')
      .populate('barberId', 'displayName')
      .populate('serviceId', 'title'),
    Review.countDocuments(filter),
    Review.find(filter),
  ]);

  const stats = summarizeRatings(allMatching);
  return {
    items,
    total,
    page,
    limit,
    averageRating: stats.average,
    ratingCount: stats.count,
  };
}

async function replyToReview(shopId, reviewId, { actorUserId, text }) {
  const review = await Review.findOne({ _id: reviewId, shopId });
  if (!review) throw AppError.notFound('نظر یافت نشد');

  const cleanText = v.string(text, 'text', { min: 2, max: 400 });
  review.reply = {
    text: cleanText,
    repliedBy: actorUserId,
    repliedAt: new Date(),
  };
  await review.save();

  const customerId = review.customerId?._id ?? review.customerId;
  await notificationService.notifySafe(customerId, {
    type: NOTIFICATION_TYPE.REVIEW_REPLIED,
    title: 'پاسخ آرایشگاه به نظر شما',
    message: cleanText,
    appointmentId: review.appointmentId,
    shopId,
    meta: { reviewId: review._id },
  });

  return review;
}

async function removeReview(reviewId, { actorUserId, isAdmin = false }) {
  const review = await Review.findById(reviewId);
  if (!review) throw AppError.notFound('نظر یافت نشد');

  const ownerId = review.customerId?._id ?? review.customerId;
  if (!isAdmin && String(ownerId) !== String(actorUserId)) {
    throw AppError.forbidden('شما مجاز به حذف این نظر نیستید');
  }

  const { shopId, barberId } = review;
  await Review.deleteOne({ _id: review._id });
  await recomputeRatings(shopId, barberId);
  return review;
}

module.exports = {
  isReviewStoreReady,
  summarizeRatings,
  recomputeRatings,
  createForAppointment,
  listForShop,
  replyToReview,
  removeReview,
};
