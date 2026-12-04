'use strict';

const { config } = require('../config');
const { logger } = require('../helpers/logger');
const { AppError } = require('../helpers/AppError');

function normalizeError(err) {
  if (err instanceof AppError) return err;

  if (!(err instanceof Error)) {
    return new AppError('خطای داخلی سرور', { statusCode: 500, isOperational: false, cause: new Error(String(err)) });
  }

  if (err.type === 'entity.parse.failed') {
    return AppError.badRequest('بدنه درخواست JSON معتبر نیست');
  }
  if (err.type === 'entity.too.large') {
    return new AppError('حجم درخواست بیش از حد مجاز است', { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });
  }

  if (err.name === 'ValidationError' && err.errors && typeof err.errors === 'object') {
    const details = Object.entries(err.errors).map(([field, e]) => ({ field, message: e.message }));
    return new AppError('داده‌های ورودی معتبر نیستند', { statusCode: 422, code: 'VALIDATION_ERROR', details, cause: err });
  }
  if (err.name === 'CastError') {
    return new AppError(`مقدار نامعتبر برای ${err.path ?? 'فیلد'}`, { statusCode: 400, code: 'BAD_REQUEST', cause: err });
  }
  if (err.code === 11000) {
    return new AppError('مقدار تکراری است', {
      statusCode: 409,
      code: 'CONFLICT',
      details: { fields: Object.keys(err.keyPattern ?? {}) },
      cause: err,
    });
  }

  return new AppError('خطای داخلی سرور', { statusCode: 500, isOperational: false, cause: err });
}

function notFoundHandler(req, res, next) {
  next(AppError.notFound(`مسیر ${req.method} ${req.path} یافت نشد`));
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const normalized = normalizeError(err);

  if (normalized.statusCode >= 500) {
    logger.error({ err: normalized.cause ?? normalized, code: normalized.code, status: normalized.statusCode }, 'unhandled error');
  } else {
    const warnMeta = { code: normalized.code, status: normalized.statusCode };
    if (normalized.details !== undefined) warnMeta.details = normalized.details;
    if (!config.isProd) warnMeta.err = normalized.cause ?? normalized;
    logger.warn(warnMeta, normalized.message);
  }

  const body = {
    error: { code: normalized.code, message: normalized.message, requestId: req.id },
  };
  if (normalized.details !== undefined) body.error.details = normalized.details;
  if (!config.isProd && !normalized.isOperational) {
    body.error.stack = (normalized.cause ?? normalized).stack;
  }

  res.status(normalized.statusCode).json(body);
}

module.exports = { normalizeError, notFoundHandler, errorHandler };
