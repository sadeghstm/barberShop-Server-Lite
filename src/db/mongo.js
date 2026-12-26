'use strict';

const mongoose = require('mongoose');
const { config } = require('../config');
const { logger } = require('../helpers/logger');

mongoose.set('strictQuery', true);
mongoose.set('bufferCommands', false); // CRITICAL: fail fast, don't hang

let isMockActive = false;

const isDate = (x) => x instanceof Date;
const isRegExp = (x) => x instanceof RegExp;
const norm = (x) => (isDate(x) ? x.getTime() : x === undefined ? null : x);
const equal = (a, b) => (norm(a) === null && norm(b) === null) || String(norm(a)) === String(norm(b));
const num = (x) => (isDate(x) ? x.getTime() : x);

function matchesCondition(value, cond) {
  if (isRegExp(cond)) return typeof value === 'string' && cond.test(value);
  const isOperators =
    cond && typeof cond === 'object' && !isDate(cond) && !isRegExp(cond) && Object.keys(cond).some((k) => k.startsWith('$'));
  if (!isOperators) {
    if (Array.isArray(value)) return value.some((v) => equal(v, cond));
    return equal(value, cond);
  }

  return Object.entries(cond).every(([op, arg]) => {
    switch (op) {
      case '$in':
        return Array.isArray(value) ? value.some((v) => arg.some((a) => equal(v, a))) : arg.some((a) => equal(value, a));
      case '$ne':
        return !equal(value, arg);
      case '$lt':
        return value != null && num(value) < num(arg);
      case '$lte':
        return value != null && num(value) <= num(arg);
      case '$gt':
        return value != null && num(value) > num(arg);
      case '$gte':
        return value != null && num(value) >= num(arg);
      default:
        return true;
    }
  });
}

const getPath = (doc, path) => path.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), doc);

function setPath(doc, path, value) {
  const parts = path.split('.');
  const last = parts.pop();
  const target = parts.reduce((acc, part) => (acc[part] = acc[part] && typeof acc[part] === 'object' ? acc[part] : {}), doc);
  target[last] = value;
}

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return Array.isArray(cond) && cond.some((f) => matches(doc, f));
    if (key === '$and') return Array.isArray(cond) && cond.every((f) => matches(doc, f));
    return matchesCondition(getPath(doc, key), cond);
  });
}

function duplicateError(name, fields = {}) {
  const err = new Error(`E11000 duplicate key error collection index: ${name} dup key`);
  err.code = 11000;
  err.keyPattern = fields;
  return err;
}

function setupInMemoryModels() {
  const models = require('../models');
  const refMap = {
    userId: models.User,
    customerId: models.User,
    createdBy: models.User,
    shopId: models.Shop,
    barberId: models.Barber,
    serviceId: models.Service,
    appointmentId: models.Appointment,
  };

  let globalSeq = 1;
  const nextObjectId = () => (globalSeq++).toString(16).padStart(24, '0');

  function attachMockToModel(Model, { unique = [], defaults = () => ({}), onCreate = () => {} } = {}) {
    const rows = [];

    function assertUnique(candidate, ignore) {
      for (const index of unique) {
        if (index.when && !index.when(candidate)) continue;
        const clash = rows.some(
          (r) => r !== ignore && (!index.when || index.when(r)) && index.fields.every((f) => equal(r[f], candidate[f])),
        );
        if (clash) {
          const pattern = Object.fromEntries(index.fields.map((f) => [f, 1]));
          throw duplicateError(index.name, pattern);
        }
      }
    }

    async function populateDoc(doc, spec, selectStr) {
      if (!doc) return doc;
      const path = typeof spec === 'string' ? spec : spec.path;
      const matchFilter = typeof spec === 'object' ? spec.match : undefined;
      const TargetModel = refMap[path];
      if (!TargetModel) return doc;
      const rawId = doc[path]?._id ?? doc[path];
      if (!rawId) return doc;
      const found = await TargetModel.findById(rawId);
      if (!found || (matchFilter && !matches(found, matchFilter))) {
        doc[path] = null;
      } else {
        doc[path] = { ...found };
        if (selectStr || spec.select) {
          const fields = (selectStr || spec.select).split(/\s+/).filter(Boolean);
          const picked = { _id: found._id };
          for (const f of fields) picked[f] = found[f];
          doc[path] = picked;
        }
      }
      return doc;
    }

    function wrap(doc) {
      const hidden = {
        save: async () => {
          doc.updatedAt = new Date();
          assertUnique(doc, doc);
          const existing = rows.find((r) => equal(r._id, doc._id));
          if (existing && existing !== doc) Object.assign(existing, doc);
          return doc;
        },
        set: (changes) => Object.assign(doc, changes),
        toObject: () => ({ ...doc }),
        deleteOne: async () => {
          const idx = rows.findIndex((r) => equal(r._id, doc._id));
          if (idx !== -1) rows.splice(idx, 1);
        },
        populate: async (spec, selectStr) => populateDoc(doc, spec, selectStr),
      };
      for (const [key, fn] of Object.entries(hidden)) {
        Object.defineProperty(doc, key, { value: fn, enumerable: false, configurable: true, writable: true });
      }
      return doc;
    }

    function query(list, { single = false } = {}) {
      let items = [...list];
      const populates = [];
      const q = {
        select: () => q,
        lean: () => q,
        populate: (spec, selectStr) => {
          populates.push({ spec, selectStr });
          return q;
        },
        sort: (spec) => {
          const entries = Object.entries(spec);
          items.sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = num(a[field]);
              const bv = num(b[field]);
              if (av > bv) return 1 * dir;
              if (av < bv) return -1 * dir;
            }
            return 0;
          });
          return q;
        },
        skip: (n) => {
          items = items.slice(n);
          return q;
        },
        limit: (n) => {
          items = items.slice(0, n);
          return q;
        },
        then: (resolve, reject) =>
          (async () => {
            const working = items.map((item) => wrap({ ...item }));
            for (const doc of working) {
              for (const p of populates) {
                await populateDoc(doc, p.spec, p.selectStr);
              }
            }
            return single ? (working[0] ?? null) : working;
          })().then(resolve, reject),
      };
      return q;
    }

    Model.create = async (data) => {
      const now = new Date();
      const doc = wrap({ _id: nextObjectId(), createdAt: now, updatedAt: now, ...defaults(), ...data });
      onCreate(doc);
      assertUnique(doc, null);
      rows.push(doc);
      return doc;
    };
    Model.find = (filter = {}) => query(rows.filter((r) => matches(r, filter)));
    Model.findOne = (filter = {}) => query(rows.filter((r) => matches(r, filter)), { single: true });
    Model.findById = (id) => query(rows.filter((r) => equal(r._id, id)), { single: true });
    Model.exists = async (filter = {}) => {
      const found = rows.find((r) => matches(r, filter));
      return found ? { _id: found._id } : null;
    };
    Model.countDocuments = async (filter = {}) => rows.filter((r) => matches(r, filter)).length;
    Model.deleteOne = async (filter = {}) => {
      const idx = rows.findIndex((r) => matches(r, filter));
      if (idx !== -1) {
        rows.splice(idx, 1);
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    };
    Model.updateOne = async (filter, update, { upsert = false } = {}) => {
      let doc = rows.find((r) => matches(r, filter));
      if (!doc) {
        if (!upsert) return { matchedCount: 0, modifiedCount: 0 };
        const seed = Object.fromEntries(
          Object.entries(filter).filter(([k, v]) => !k.startsWith('$') && (v === null || typeof v !== 'object' || isDate(v))),
        );
        doc = await Model.create({ ...seed, ...(update.$setOnInsert ?? {}) });
        return { matchedCount: 0, modifiedCount: 0, upsertedId: doc._id };
      }
      const { $set, $setOnInsert, $inc, ...plain } = update;
      for (const [k, v] of Object.entries({ ...plain, ...$set })) setPath(doc, k, v);
      for (const [k, v] of Object.entries($inc ?? {})) {
        const cur = Number(getPath(doc, k) ?? 0);
        setPath(doc, k, cur + Number(v));
      }
      doc.updatedAt = new Date();
      return { matchedCount: 1, modifiedCount: 1 };
    };
    Model.updateMany = async (filter, update) => {
      const matched = rows.filter((r) => matches(r, filter));
      const { $set, $inc, ...plain } = update;
      for (const doc of matched) {
        for (const [k, v] of Object.entries({ ...plain, ...$set })) setPath(doc, k, v);
        for (const [k, v] of Object.entries($inc ?? {})) {
          const cur = Number(getPath(doc, k) ?? 0);
          setPath(doc, k, cur + Number(v));
        }
        doc.updatedAt = new Date();
      }
      return { matchedCount: matched.length, modifiedCount: matched.length };
    };
    Model.findOneAndUpdate = async (filter, update, { new: returnNew = false, upsert = false } = {}) => {
      let doc = rows.find((r) => matches(r, filter));
      if (!doc) {
        if (!upsert) return null;
        const seed = Object.fromEntries(
          Object.entries(filter).filter(([k, v]) => !k.startsWith('$') && (v === null || typeof v !== 'object' || isDate(v))),
        );
        doc = await Model.create({ ...seed, ...(update.$setOnInsert ?? {}) });
      }
      const before = wrap({ ...doc });
      const { $set, $setOnInsert, $addToSet, $inc, ...plain } = update;
      for (const [k, v] of Object.entries({ ...plain, ...$set })) setPath(doc, k, v);
      for (const [k, v] of Object.entries($inc ?? {})) {
        const cur = Number(getPath(doc, k) ?? 0);
        setPath(doc, k, cur + Number(v));
      }
      for (const [k, v] of Object.entries($addToSet ?? {})) {
        const arr = Array.isArray(doc[k]) ? [...doc[k]] : [];
        if (!arr.includes(v)) arr.push(v);
        doc[k] = arr;
      }
      doc.updatedAt = new Date();
      assertUnique(doc, doc);
      return returnNew ? doc : before;
    };
  }

  attachMockToModel(models.User, {
    unique: [{ name: 'mobile_1', fields: ['mobile'] }],
    defaults: () => ({ name: '', roles: ['customer'], walletBalance: 0, isActive: true }),
  });
  const { defaultWorkingHours } = require('../helpers/schedule');
  attachMockToModel(models.Shop, {
    unique: [{ name: 'slug_1', fields: ['slug'] }],
    defaults: () => ({
      province: '',
      city: '',
      address: '',
      phone: '',
      workingHours: defaultWorkingHours(),
      holidays: [],
      priceVisibility: 'loggedInOnly',
      ratingAverage: 0,
      ratingCount: 0,
      isActive: true,
    }),
  });
  attachMockToModel(models.Barber, {
    unique: [
      { name: 'userId_1', fields: ['userId'], when: (d) => Boolean(d.isActive) },
      { name: 'one_active_owner_per_shop', fields: ['shopId'], when: (d) => Boolean(d.isOwner && d.isActive) },
    ],
    defaults: () => ({ isOwner: false, isActive: true, displayName: '', ratingAverage: 0, ratingCount: 0 }),
  });
  attachMockToModel(models.Service, {
    unique: [{ name: 'title_1', fields: ['title'] }],
    defaults: () => ({ description: '', isActive: true }),
  });
  attachMockToModel(models.BarberService, {
    unique: [{ name: 'barberId_1_serviceId_1', fields: ['barberId', 'serviceId'] }],
    defaults: () => ({ isActive: true }),
  });
  attachMockToModel(models.Appointment, {
    defaults: () => ({
      customerId: null,
      walkInName: '',
      walkInMobile: '',
      source: 'online',
      notifiedStart: null,
      heldUntil: null,
      arrivedAt: null,
      startedAt: null,
      finishedAt: null,
      noShowHold: false,
      finalPrice: null,
      paidInPerson: null,
      durationMinutes: 30,
      depositAmount: 0,
      paymentStatus: 'unpaid',
      paymentMethod: 'none',
      paymentRef: '',
      paidAt: null,
      status: 'confirmed',
      cancelRequest: null,
      cancellation: null,
    }),
    onCreate: (doc) => {
      if (!doc.estimatedStart && doc.start) doc.estimatedStart = doc.start;
      if (!doc.estimatedEnd && doc.end) doc.estimatedEnd = doc.end;
    },
  });
  attachMockToModel(models.AuditLog, {
    defaults: () => ({ at: new Date() }),
  });
  attachMockToModel(models.WalletTransaction, {
    defaults: () => ({ appointmentId: null, description: '', ref: '', createdBy: null }),
  });
  attachMockToModel(models.Notification, {
    defaults: () => ({ appointmentId: null, shopId: null, meta: {}, isRead: false, readAt: null }),
  });
  attachMockToModel(models.Review, {
    unique: [{ name: 'appointmentId_1', fields: ['appointmentId'] }],
    defaults: () => ({ comment: '', reply: null }),
  });
  attachMockToModel(models.BarberLeave, {
    defaults: () => ({ isFullDay: true, startTime: null, endTime: null, reason: '', createdBy: null }),
  });
  attachMockToModel(models.Favorite, {
    unique: [{ name: 'userId_1_shopId_1', fields: ['userId', 'shopId'] }],
  });
}

async function seedDefaultData() {
  const Service = require('../models/Service');
  const defaults = ['اصلاح سر', 'اصلاح ریش', 'اصلاح سر و ریش', 'رنگ مو', 'کوتاهی با ماشین'];
  for (const title of defaults) {
    await Service.updateOne({ title }, { $setOnInsert: { title } }, { upsert: true });
  }
}

async function cleanupStaleIndexes() {
  try {
    const usersCol = mongoose.connection.collection('users');
    const indexes = await usersCol.indexes();
    if (indexes.some((idx) => idx.name === 'referralCode_1')) {
      await usersCol.dropIndex('referralCode_1');
      logger.warn('dropped stale index referralCode_1 from users collection (leftover from full version)');
    }
  } catch (err) {
    if (err.code !== 26 && err.codeName !== 'NamespaceNotFound') {
      logger.warn({ err }, 'could not inspect stale indexes on users collection');
    }
  }
}

async function connectMongo() {
  mongoose.connection.on('disconnected', () => logger.warn('mongo disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('mongo reconnected'));
  mongoose.connection.on('error', (err) => logger.error({ err }, 'mongo error'));

  try {
    await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 1500 });
    logger.info('mongo connected');
    await cleanupStaleIndexes();
  } catch (err) {
    if (config.isProd) throw err;
    console.warn('MongoDB not connected — some features may not work (using in-memory mock)');
    isMockActive = true;
    setupInMemoryModels();
    await seedDefaultData();
  }
}

async function pingMongo() {
  if (isMockActive) return true;
  if (mongoose.connection.readyState !== 1) return false;
  await mongoose.connection.db.command({ ping: 1 });
  return true;
}

async function disconnectMongo() {
  if (isMockActive) return;
  await mongoose.disconnect();
}

function isMongoReady() {
  return isMockActive || mongoose.connection.readyState === 1;
}

module.exports = { connectMongo, pingMongo, disconnectMongo, isMongoReady };

