'use strict';

const path = require('node:path');
const dotenv = require('dotenv');

const NODE_ENVS = ['development', 'test', 'production'];
const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'];
const LOG_FORMATS = ['pretty', 'json'];

const DEV_DEFAULTS = {
  MONGO_URI: 'mongodb://127.0.0.1:27017/barbershop-lite',
  REDIS_URL: 'redis://127.0.0.1:6379',
};

function loadConfig(env = process.env) {
  const errors = [];

  const nodeEnv = env.NODE_ENV || 'development';
  if (!NODE_ENVS.includes(nodeEnv)) {
    errors.push(`NODE_ENV must be one of: ${NODE_ENVS.join(', ')}`);
  }
  const isProd = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';

  const int = (name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      errors.push(`${name} must be an integer between ${min} and ${max}`);
      return fallback;
    }
    return n;
  };

  const connectionString = (name) => {
    const raw = env[name];
    if (raw) return raw;
    if (isProd) {
      errors.push(`${name} is required in production`);
      return undefined;
    }
    return DEV_DEFAULTS[name];
  };

  const logLevel = env.LOG_LEVEL || (isTest ? 'silent' : isProd ? 'info' : 'debug');
  if (!LOG_LEVELS.includes(logLevel)) {
    errors.push(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}`);
  }

  const logFormat = env.LOG_FORMAT || (isTest || isProd ? 'json' : 'pretty');
  if (!LOG_FORMATS.includes(logFormat)) {
    errors.push(`LOG_FORMAT must be one of: ${LOG_FORMATS.join(', ')}`);
  }

  // SMS is only enabled when explicitly requested via SMS_ENABLED=true (prevents Render crash without Kavenegar)
  const smsEnabled = !isTest && env.SMS_ENABLED === 'true';
  if (smsEnabled && !env.KAVENEGAR_API_KEY) errors.push('KAVENEGAR_API_KEY is required when SMS is enabled');
  if (smsEnabled && !env.SMS_SENDER) errors.push('SMS_SENDER is required when SMS is enabled');

  const cookieSameSite = env.COOKIE_SAMESITE || 'lax';
  if (!['lax', 'strict', 'none'].includes(cookieSameSite)) errors.push('COOKIE_SAMESITE must be one of: lax, strict, none');
  if (cookieSameSite === 'none' && !isProd) errors.push('COOKIE_SAMESITE=none فقط در production (HTTPS) معنی دارد');

  const config = {
    env: nodeEnv,
    isProd,
    isTest,
    port: int('PORT', 3000, { min: 0, max: 65535 }),
    mongoUri: connectionString('MONGO_URI'),
    redisUrl: connectionString('REDIS_URL'),
    logLevel,
    logFormat,
    bodyLimit: env.BODY_LIMIT || '100kb',
    trustProxy: int('TRUST_PROXY', 0, { max: 10 }),
    shutdownTimeoutMs: int('SHUTDOWN_TIMEOUT_MS', 10000, { min: 1000 }),
    corsOrigin: env.CORS_ORIGIN || 'http://localhost:5173',
    sessionTtlDays: int('SESSION_TTL_DAYS', 7, { min: 1, max: 90 }),
    cookieSameSite,
    smsEnabled,
    devOtpCode: smsEnabled || isProd ? undefined : env.DEV_OTP_CODE || '12345',
    depositPercent: int('DEPOSIT_PERCENT', 15, { min: 0, max: 100 }),
    holdTtlMinutes: int('HOLD_TTL_MINUTES', 10, { min: 1, max: 60 }),
    noShowGraceMinutes: int('NO_SHOW_GRACE_MINUTES', 5, { min: 1, max: 60 }),
    delayNotifyThresholdMinutes: int('DELAY_NOTIFY_THRESHOLD_MINUTES', 10, { min: 1, max: 120 }),
    customerFreeCancelHours: int('CUSTOMER_FREE_CANCEL_HOURS', 2, { min: 0, max: 72 }),
    jobsEnabled: !isTest && env.JOBS_ENABLED !== 'false',
    iranLocationsBaseUrl: (env.IRAN_LOCATIONS_BASE_URL || 'https://iran-locations-api.ir/api/v1/fa').replace(/\/+$/, ''),
  };

  if (errors.length > 0) {
    throw new Error(`Invalid configuration:\n- ${errors.join('\n- ')}`);
  }
  return Object.freeze(config);
}

dotenv.config({
  path: path.resolve(__dirname, '..', process.env.NODE_ENV === 'test' ? '.env.test' : '.env'),
  quiet: true,
});

module.exports = { config: loadConfig(process.env), loadConfig };
