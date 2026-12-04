'use strict';

const ROLES = Object.freeze({
  SUPER_ADMIN: 'superAdmin',
  ADMIN: 'admin',
  SHOP_OWNER: 'shopOwner',
  BARBER: 'barber',
  CUSTOMER: 'customer',
});

const SYSTEM_ACTOR = 'system';

const GLOBAL_ROLES = Object.freeze([ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.CUSTOMER]);

const ROLE_PRIORITY = Object.freeze([ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.SHOP_OWNER, ROLES.BARBER, ROLES.CUSTOMER]);

const USER_ROLES = Object.freeze(Object.values(ROLES));
const ALL_ACTOR_ROLES = Object.freeze([...USER_ROLES, SYSTEM_ACTOR]);

module.exports = { ROLES, GLOBAL_ROLES, ROLE_PRIORITY, SYSTEM_ACTOR, USER_ROLES, ALL_ACTOR_ROLES };
