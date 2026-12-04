'use strict';

const isDate = (x) => x instanceof Date;
const norm = (x) => (isDate(x) ? x.getTime() : x === undefined ? null : x);
const equal = (a, b) => (norm(a) === null && norm(b) === null) || String(norm(a)) === String(norm(b));
const num = (x) => (isDate(x) ? x.getTime() : x);

function matchesCondition(value, cond) {
  const isOperators = cond && typeof cond === 'object' && !isDate(cond) && Object.keys(cond).some((k) => k.startsWith('$'));
  if (!isOperators) return equal(value, cond);

  return Object.entries(cond).every(([op, arg]) => {
    switch (op) {
      case '$in': return arg.some((a) => equal(value, a));
      case '$ne': return !equal(value, arg);
      case '$lt': return value != null && num(value) < num(arg);
      case '$lte': return value != null && num(value) <= num(arg);
      case '$gt': return value != null && num(value) > num(arg);
      case '$gte': return value != null && num(value) >= num(arg);
      default: throw new Error(`fakeModel: عملگر ${op} پشتیبانی نمی‌شود`);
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

function matches(doc, filter) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return cond.some((f) => matches(doc, f));
    return matchesCondition(getPath(doc, key), cond);
  });
}

function duplicateError(name) {
  const err = new Error(`E11000 duplicate key error collection index: ${name} dup key`);
  err.code = 11000;
  return err;
}

function createFakeModel({ unique = [], defaults = () => ({}), onCreate = () => {} } = {}) {
  let rows = [];
  let seq = 0;

  function assertUnique(candidate, ignore) {
    for (const index of unique) {
      if (index.when && !index.when(candidate)) continue;
      const clash = rows.some(
        (r) => r !== ignore && (!index.when || index.when(r)) && index.fields.every((f) => equal(r[f], candidate[f])),
      );
      if (clash) throw duplicateError(index.name);
    }
  }

  function wrap(doc) {
    const hidden = {
      save: async () => {
        assertUnique(doc, doc);
        return doc;
      },
      set: (changes) => Object.assign(doc, changes),
      toObject: () => ({ ...doc }),
      deleteOne: async () => {
        rows = rows.filter((r) => r !== doc);
      },
    };
    for (const [key, fn] of Object.entries(hidden)) Object.defineProperty(doc, key, { value: fn, enumerable: false, configurable: true });
    return doc;
  }

  function query(list, { single = false } = {}) {
    let items = list;
    const q = {
      select: () => q,
      lean: () => q,
      sort: (spec) => {
        const [[field, dir]] = Object.entries(spec);
        items = [...items].sort((a, b) => (num(a[field]) > num(b[field]) ? 1 : num(a[field]) < num(b[field]) ? -1 : 0) * dir);
        return q;
      },
      skip: (n) => ((items = items.slice(n)), q),
      limit: (n) => ((items = items.slice(0, n)), q),
      then: (resolve, reject) => Promise.resolve(single ? (items[0] ?? null) : items).then(resolve, reject),
    };
    return q;
  }

  const model = {
    rows: () => rows,
    reset() {
      rows = [];
      seq = 0;
    },
    async create(data) {
      const doc = wrap({ _id: String(++seq).padStart(24, '0'), createdAt: new Date(), ...defaults(), ...data });
      onCreate(doc);
      assertUnique(doc, null);
      rows.push(doc);
      return doc;
    },
    find: (filter = {}) => query(rows.filter((r) => matches(r, filter))),
    findOne: (filter = {}) => query(rows.filter((r) => matches(r, filter)), { single: true }),
    findById: (id) => query(rows.filter((r) => equal(r._id, id)), { single: true }),
    async exists(filter) {
      const found = rows.find((r) => matches(r, filter));
      return found ? { _id: found._id } : null;
    },
    async countDocuments(filter = {}) {
      return rows.filter((r) => matches(r, filter)).length;
    },
    async findOneAndUpdate(filter, update, { new: returnNew = false, upsert = false } = {}) {
      let doc = rows.find((r) => matches(r, filter));
      if (!doc) {
        if (!upsert) return null;
        const seed = Object.fromEntries(Object.entries(filter).filter(([k, v]) => !k.startsWith('$') && (v === null || typeof v !== 'object' || isDate(v))));
        doc = await model.create(seed);
      }
      const before = wrap({ ...doc });
      const original = JSON.parse(JSON.stringify(doc));
      const { $inc, $set, ...plain } = update;
      for (const [key, value] of Object.entries({ ...plain, ...$set })) setPath(doc, key, value);
      for (const [key, by] of Object.entries($inc ?? {})) setPath(doc, key, (getPath(doc, key) ?? 0) + by);
      try {
        assertUnique(doc, doc);
      } catch (err) {
        Object.assign(doc, original);
        throw err;
      }
      return returnNew ? doc : before;
    },
  };
  return model;
}

module.exports = { createFakeModel };
