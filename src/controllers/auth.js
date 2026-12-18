'use strict';

const { ROLES, USER_ROLES } = require('../constants/roles');
const { AppError } = require('../helpers/AppError');
const { normalizeMobile, toEnglishDigits } = require('../helpers/mobile');
const v = require('../helpers/validate');
const { config } = require('../config');
const otpService = require('../services/otp');
const sessionService = require('../services/session');
const userService = require('../services/user');
const { COOKIE_NAME, buildAuthContext } = require('../middlewares/auth');

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: config.cookieSameSite,
    secure: config.isProd,
    maxAge: sessionService.ttlSeconds() * 1000,
    path: '/',
  };
}

function requireMobile(value) {
  const mobile = normalizeMobile(value);
  if (!mobile) throw AppError.validation('شماره موبایل معتبر نیست');
  return mobile;
}

const authView = (a) => ({
  id: a.userId,
  mobile: a.mobile,
  name: a.name,
  walletBalance: a.walletBalance ?? 0,
  role: a.role,
  activeRole: a.activeRole,
  roles: a.roles,
  canSwitchRole: a.canSwitchRole,
  shopId: a.shopId,
  barberId: a.barberId,
});

exports.sendOtp = async (req, res) => {
  const mobile = requireMobile(req.body?.mobile);
  const { expiresInSeconds } = await otpService.send(mobile);
  res.json({ message: 'کد تایید ارسال شد', expiresInSeconds });
};

exports.verify = async (req, res) => {
  const mobile = requireMobile(req.body?.mobile);
  const code = toEnglishDigits(req.body?.code).trim();
  if (!/^\d{5}$/.test(code)) throw AppError.validation('کد تایید باید ۵ رقم باشد');

  await otpService.verify(mobile, code);

  const { user, isNew } = await userService.findOrCreateByMobile(mobile);
  if (!user.isActive) throw AppError.forbidden('حساب شما غیرفعال است');

  if (isNew) {
    await req.audit({
      actor: { userId: user._id, role: ROLES.CUSTOMER },
      action: 'user.register',
      entityType: 'users',
      entityId: user._id,
      after: user,
    });
  }

  // Always start session in customer role; UI shows role switcher if user has other roles
  const authContext = await buildAuthContext(user, ROLES.CUSTOMER);
  const token = await sessionService.create(user._id, authContext.activeRole);
  res.cookie(COOKIE_NAME, token, cookieOptions());
  res.json({ user: authView(authContext), isNew });
};

exports.logout = async (req, res) => {
  await sessionService.destroy(req.cookies?.[COOKIE_NAME]);
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
  res.json({ message: 'خارج شدید' });
};

exports.me = (req, res) => {
  res.json({ user: authView(req.auth) });
};

exports.switchRole = async (req, res) => {
  const role = v.oneOf(req.body?.role, 'role', USER_ROLES);
  if (!req.auth.roles.includes(role)) {
    throw AppError.forbidden('شما این نقش را در حساب خود ندارید');
  }
  const before = { activeRole: req.auth.activeRole };
  await sessionService.setActiveRole(req.cookies?.[COOKIE_NAME], role);
  const updated = { ...req.auth, activeRole: role };
  await req.audit({
    action: 'auth.switchRole',
    entityType: 'users',
    entityId: req.auth.userId,
    before,
    after: { activeRole: role },
  });
  res.json({ user: authView(updated) });
};
