'use strict';

const crypto = require('node:crypto');
const { config } = require('../config');
const { redis } = require('../db/redis');
const { ROLES } = require('../constants/roles');

const keyOf = (token) => `session:${crypto.createHash('sha256').update(token).digest('hex')}`;

const ttlSeconds = () => config.sessionTtlDays * 24 * 60 * 60;

function parseSession(raw) {
  if (!raw) return null;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.userId) {
        return { userId: String(parsed.userId), activeRole: parsed.activeRole || ROLES.CUSTOMER };
      }
    } catch {
      return null;
    }
  }
  return { userId: String(raw), activeRole: ROLES.CUSTOMER };
}

async function create(userId, activeRole = ROLES.CUSTOMER) {
  const token = crypto.randomBytes(32).toString('hex');
  const payload = JSON.stringify({ userId: String(userId), activeRole });
  await redis.set(keyOf(token), payload, 'EX', ttlSeconds());
  return token;
}

async function getSession(token) {
  if (typeof token !== 'string' || token === '') return null;
  return parseSession(await redis.get(keyOf(token)));
}

async function getUserId(token) {
  const session = await getSession(token);
  return session ? session.userId : null;
}

async function setActiveRole(token, activeRole) {
  if (typeof token !== 'string' || token === '') return null;
  const key = keyOf(token);
  const current = parseSession(await redis.get(key));
  if (!current) return null;
  const remaining = await redis.ttl(key);
  const ttl = remaining > 0 ? remaining : ttlSeconds();
  const next = { userId: current.userId, activeRole };
  await redis.set(key, JSON.stringify(next), 'EX', ttl);
  return next;
}

async function destroy(token) {
  if (typeof token === 'string' && token !== '') await redis.del(keyOf(token));
}

module.exports = { create, getSession, getUserId, setActiveRole, destroy, ttlSeconds };
