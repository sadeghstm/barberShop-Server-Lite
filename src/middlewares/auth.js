'use strict';

const { ROLES } = require('../constants/roles');
const { AppError } = require('../helpers/AppError');
const { resolveRoles, primaryRole, isPlatformStaff } = require('../helpers/roles');
const sessionService = require('../services/session');
const User = require('../models/User');
const Barber = require('../models/Barber');

const COOKIE_NAME = 'token';

async function buildAuthContext(user, activeRoleHint = ROLES.CUSTOMER) {
  const barber = await Barber.findOne({ userId: user._id, isActive: true });
  const roles = resolveRoles(user, barber);
  const defaultRole = roles.includes(ROLES.CUSTOMER) ? ROLES.CUSTOMER : primaryRole(roles);
  const activeRole = activeRoleHint && roles.includes(activeRoleHint) ? activeRoleHint : defaultRole;

  return {
    userId: user._id,
    mobile: user.mobile,
    name: user.name,
    walletBalance: user.walletBalance ?? 0,
    role: primaryRole(roles),
    activeRole,
    roles,
    canSwitchRole: roles.length > 1,
    shopId: barber ? barber.shopId : null,
    barberId: barber ? barber._id : null,
  };
}

async function loadAuth(req) {
  const token = req.cookies?.[COOKIE_NAME];
  const session = await sessionService.getSession(token);
  if (!session) return null;

  const user = await User.findById(session.userId);
  if (!user || !user.isActive) return null;

  return buildAuthContext(user, session.activeRole);
}

async function authenticate(req, res, next) {
  const auth = await loadAuth(req);
  if (!auth) throw AppError.unauthorized();
  req.auth = auth;
  next();
}

async function optionalAuthenticate(req, res, next) {
  const auth = await loadAuth(req);
  if (auth) req.auth = auth;
  next();
}

function requireRole(...allowed) {
  return (req, res, next) => {
    if (!req.auth.roles.some((role) => allowed.includes(role))) throw AppError.forbidden();
    next();
  };
}

function requireShopAccess(paramName = 'shopId') {
  return (req, res, next) => {
    const isMemberOfShop = req.auth.shopId && String(req.auth.shopId) === req.params[paramName];
    if (!isPlatformStaff(req.auth.roles) && !isMemberOfShop) throw AppError.forbidden();
    next();
  };
}

module.exports = { COOKIE_NAME, buildAuthContext, authenticate, optionalAuthenticate, requireRole, requireShopAccess };
