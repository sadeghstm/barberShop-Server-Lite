'use strict';

const { config } = require('../config');
const { normalizePersian } = require('../helpers/text');
const { logger } = require('../helpers/logger');
const localProvincesRaw = require('../data/provinces.json');
const localCountiesRaw = require('../data/counties.json');

const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const UPSTREAM_COOLDOWN_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;

const cache = new Map();
let upstreamBlockedUntil = 0;

function searchKey(value) {
  return normalizePersian(value)
    .replace(/آ/g, 'ا')
    .replace(/ئ/g, 'ی')
    .replace(/[\u200C\s-]+/g, '');
}

const LOCAL_STATES = Object.freeze(
  localProvincesRaw
    .map((p) => ({
      id: p.id,
      name: normalizePersian(p.name),
      center: normalizePersian(p.center),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fa')),
);

const LOCAL_STATE_BY_ID = new Map(LOCAL_STATES.map((s) => [String(s.id), s]));
const LOCAL_STATE_BY_KEY = new Map(LOCAL_STATES.map((s) => [searchKey(s.name), s]));

const LOCAL_CITIES = Object.freeze(
  localCountiesRaw
    .map((c) => {
      const st = LOCAL_STATE_BY_ID.get(String(c.province_id));
      return {
        id: c.id,
        name: normalizePersian(c.name),
        stateId: c.province_id,
        stateName: st ? st.name : '',
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'fa')),
);

function readCache(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function writeCache(key, value) {
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

function clearCache() {
  cache.clear();
  upstreamBlockedUntil = 0;
}

function isUpstreamCoolingDown() {
  return Date.now() < upstreamBlockedUntil;
}

function markUpstreamFailed(err, context) {
  upstreamBlockedUntil = Date.now() + UPSTREAM_COOLDOWN_MS;
  logger.warn({ err: err?.message ?? String(err), context }, 'locations upstream failed; falling back to local list');
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function unwrapArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.data)) return payload.data;
  if (payload && Array.isArray(payload.cities)) return payload.cities;
  if (payload && typeof payload === 'object') return [payload];
  return [];
}

function normalizeStates(raw) {
  return unwrapArray(raw)
    .filter((s) => s && (s.name || s.state))
    .map((s) => ({
      id: s.id ?? s.state_id ?? null,
      name: normalizePersian(s.name ?? s.state),
      center: s.center ? normalizePersian(s.center) : '',
    }));
}

function normalizeCities(raw, fallbackState = {}) {
  const out = [];
  for (const item of unwrapArray(raw)) {
    if (!item || typeof item !== 'object') continue;
    if (Array.isArray(item.cities)) {
      const stId = item.id ?? item.state_id ?? fallbackState.id ?? null;
      const stName = normalizePersian(item.name ?? item.state ?? fallbackState.name ?? '');
      for (const c of item.cities) {
        if (!c || !c.name) continue;
        out.push({
          id: c.id ?? null,
          name: normalizePersian(c.name),
          stateId: c.state_id ?? stId,
          stateName: normalizePersian(c.state ?? stName),
        });
      }
    } else if (item.name) {
      out.push({
        id: item.id ?? null,
        name: normalizePersian(item.name),
        stateId: item.state_id ?? item.stateId ?? fallbackState.id ?? null,
        stateName: normalizePersian(item.state ?? item.state_name ?? fallbackState.name ?? ''),
      });
    }
  }
  return out;
}

function filterByQuery(list, q) {
  if (!q) return list;
  const key = searchKey(q);
  return list.filter((item) => searchKey(item.name).includes(key));
}

function fallbackStates(q) {
  return filterByQuery(LOCAL_STATES, q);
}

function resolveLocalState({ stateId, state }) {
  if (stateId !== undefined && stateId !== '') {
    const direct = LOCAL_STATE_BY_ID.get(String(stateId));
    if (direct) return direct;

    // If stateId came from an earlier upstream /states response, resolve its name via cache
    const cachedStates = readCache('states:all');
    const upstreamHit = cachedStates?.find((s) => String(s.id) === String(stateId));
    if (upstreamHit) {
      const byCachedName = LOCAL_STATE_BY_KEY.get(searchKey(upstreamHit.name));
      if (byCachedName) return byCachedName;
    }
  }

  if (state) {
    const key = searchKey(state);
    const exact = LOCAL_STATE_BY_KEY.get(key);
    if (exact) return exact;
    const partial = LOCAL_STATES.find((s) => searchKey(s.name).includes(key));
    if (partial) return partial;
  }

  return null;
}

function fallbackCities({ stateId, state, city }) {
  let pool = LOCAL_CITIES;
  if ((stateId !== undefined && stateId !== '') || state) {
    const localState = resolveLocalState({ stateId, state });
    if (!localState) return [];
    pool = LOCAL_CITIES.filter((c) => c.stateId === localState.id);
  }
  return filterByQuery(pool, city);
}

async function listStates({ state } = {}) {
  const q = normalizePersian(state);
  const allKey = 'states:all';
  let states = readCache(allKey);

  if (!states && !isUpstreamCoolingDown()) {
    try {
      const raw = await fetchJson(`${config.iranLocationsBaseUrl}/states`);
      const parsed = normalizeStates(raw);
      if (parsed.length > 0) states = writeCache(allKey, parsed);
    } catch (err) {
      markUpstreamFailed(err, 'states');
    }
  }

  if (!states) return fallbackStates(q);
  if (!q) return states;

  const matched = filterByQuery(states, q);
  if (matched.length > 0) return matched;

  if (!isUpstreamCoolingDown()) {
    try {
      const raw = await fetchJson(`${config.iranLocationsBaseUrl}/states?state=${encodeURIComponent(q)}`);
      const parsed = normalizeStates(raw);
      if (parsed.length > 0) return parsed;
    } catch (err) {
      markUpstreamFailed(err, 'states:search');
    }
  }

  return fallbackStates(q);
}

async function listCities({ stateId, state, city } = {}) {
  const qState = normalizePersian(state);
  const qCity = normalizePersian(city);

  // If stateId is already one of our local province IDs (100..130), serve directly from local list
  if (stateId !== undefined && stateId !== '' && LOCAL_STATE_BY_ID.has(String(stateId))) {
    return fallbackCities({ stateId, state: qState, city: qCity });
  }

  if (stateId !== undefined && stateId !== '') {
    const key = `cities:stateId:${stateId}`;
    let cities = readCache(key);
    if (!cities && !isUpstreamCoolingDown()) {
      try {
        const raw = await fetchJson(`${config.iranLocationsBaseUrl}/cities?state_id=${encodeURIComponent(stateId)}`);
        const parsed = normalizeCities(raw, { id: Number(stateId) || stateId, name: qState });
        if (parsed.length > 0) cities = writeCache(key, parsed);
      } catch (err) {
        markUpstreamFailed(err, `cities:state_id:${stateId}`);
      }
    }
    if (!cities) return fallbackCities({ stateId, state: qState, city: qCity });
    return filterByQuery(cities, qCity);
  }

  if (qState) {
    const key = `cities:state:${qState}`;
    let cities = readCache(key);
    if (!cities && !isUpstreamCoolingDown()) {
      try {
        const raw = await fetchJson(`${config.iranLocationsBaseUrl}/cities?state=${encodeURIComponent(qState)}`);
        const parsed = normalizeCities(raw, { name: qState });
        if (parsed.length > 0) cities = writeCache(key, parsed);
      } catch (err) {
        markUpstreamFailed(err, `cities:state:${qState}`);
      }
    }
    if (!cities) return fallbackCities({ state: qState, city: qCity });
    return filterByQuery(cities, qCity);
  }

  const allKey = 'cities:all';
  let allCities = readCache(allKey);
  if (!allCities && !isUpstreamCoolingDown()) {
    try {
      const raw = await fetchJson(`${config.iranLocationsBaseUrl}/cities`);
      const parsed = normalizeCities(raw);
      if (parsed.length > 0) allCities = writeCache(allKey, parsed);
    } catch (err) {
      markUpstreamFailed(err, 'cities:all');
    }
  }

  if (!allCities) return fallbackCities({ city: qCity });
  if (!qCity) return allCities;

  const matched = filterByQuery(allCities, qCity);
  if (matched.length > 0) return matched;

  if (!isUpstreamCoolingDown()) {
    try {
      const raw = await fetchJson(`${config.iranLocationsBaseUrl}/cities?city=${encodeURIComponent(qCity)}`);
      const parsed = normalizeCities(raw);
      if (parsed.length > 0) return parsed;
    } catch (err) {
      markUpstreamFailed(err, `cities:search:${qCity}`);
    }
  }

  return fallbackCities({ city: qCity });
}

module.exports = { listStates, listCities, clearCache, LOCAL_STATES, LOCAL_CITIES };
