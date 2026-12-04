'use strict';

const { ROLES, GLOBAL_ROLES, ROLE_PRIORITY } = require('../constants/roles');

function resolveRoles(user, barber) {
  const roles = new Set(user.roles.filter((role) => GLOBAL_ROLES.includes(role)));
  if (barber) {
    roles.add(ROLES.BARBER);
    if (barber.isOwner) roles.add(ROLES.SHOP_OWNER);
  }
  return [...roles];
}

function primaryRole(roles) {
  return ROLE_PRIORITY.find((role) => roles.includes(role)) ?? ROLES.CUSTOMER;
}

function isPlatformStaff(roles) {
  return roles.includes(ROLES.SUPER_ADMIN) || roles.includes(ROLES.ADMIN);
}

module.exports = { resolveRoles, primaryRole, isPlatformStaff };
