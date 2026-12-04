'use strict';

const assert = require('node:assert/strict');
const { mockLogger } = require('../helpers/fakes');

mockLogger();
const locations = require('../../src/services/locations');

describe('سرویس استان‌ها و شهرها (با fallback لوکال)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    locations.clearCache();
  });

  it('وقتی API بیرونی خطا دهد، همه ۳۱ استان از لیست لوکال برگردانده می‌شوند', async () => {
    global.fetch = async () => {
      throw new Error('network down');
    };
    const states = await locations.listStates();
    assert.equal(states.length, 31);
    assert.ok(states.some((s) => s.name === 'تهران' && s.id === 123));
  });

  it('وقتی API بیرونی خطا دهد، جستجوی استان و لیست شهرهای آن استان از لیست لوکال کار می‌کند', async () => {
    global.fetch = async () => ({ ok: false, status: 503 });

    const states = await locations.listStates({ state: 'فارس' });
    assert.equal(states.length, 1);
    assert.equal(states[0].name, 'فارس');

    const cities = await locations.listCities({ stateId: String(states[0].id) });
    assert.ok(cities.some((c) => c.name === 'شیراز' && c.stateName === 'فارس'));
  });

  it('وقتی استان از API بیرونی آمده باشد ولی دریافت شهرها خطا بخورد، با تطبیق نام استان از لیست لوکال شهرها را برمی‌گرداند', async () => {
    let calls = 0;
    global.fetch = async (url) => {
      calls += 1;
      if (url.endsWith('/states')) {
        return { ok: true, json: async () => [{ id: 8, name: 'تهران', center: 'تهران' }] };
      }
      throw new Error('upstream cities timeout');
    };

    const states = await locations.listStates();
    assert.equal(states[0].id, 8);

    const cities = await locations.listCities({ stateId: '8' });
    assert.ok(calls >= 2);
    assert.ok(cities.some((c) => c.name === 'تهران' && c.stateName === 'تهران'));
    assert.ok(cities.some((c) => c.name === 'شهریار'));
  });

  it('جستجوی شهر از لیست لوکال اختلاف نگارشی (مثل قائم/قایم و نیم‌فاصله) را هم پیدا می‌کند', async () => {
    global.fetch = async () => {
      throw new Error('offline');
    };

    const ghaem = await locations.listCities({ city: 'قائم شهر' });
    assert.ok(ghaem.some((c) => c.name === 'قایم شهر' && c.stateName === 'مازندران'));

    const robat = await locations.listCities({ city: 'رباط کریم' });
    assert.ok(robat.some((c) => c.name.includes('رباط') && c.stateName === 'تهران'));
  });
});
