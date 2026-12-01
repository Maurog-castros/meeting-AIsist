'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { compareVersions, isDue, pickAsset, fetchLatest, check, DAY_MS } = require('../src/updateCheck');

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    if (!key) return { ok: false, status: 404, json: async () => ({}) };
    const v = routes[key];
    if (typeof v === 'number') return { ok: false, status: v, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => v };
  };
  fn.calls = calls;
  return fn;
}

test('compareVersions', () => {
  assert.ok(compareVersions('v0.2.0', '0.1.2') > 0);
  assert.ok(compareVersions('0.1.2', '0.1.10') < 0);
  assert.strictEqual(compareVersions('v1.0', '1.0.0'), 0);
  assert.ok(compareVersions('garbage', '0.0.1') < 0);
});

test('isDue: once per 24 h', () => {
  const now = 10 * DAY_MS;
  assert.ok(isDue(undefined, now));
  assert.ok(!isDue(now - 1000, now));
  assert.ok(isDue(now - DAY_MS, now));
  assert.ok(isDue(now + 5000, now)); // clock moved back
});

test('pickAsset per platform', () => {
  const assets = [
    { name: 'meeting-AIsist-arm64.dmg', browser_download_url: 'a' },
    { name: 'meeting-AIsist-x64.dmg', browser_download_url: 'b' },
    { name: 'meeting-AIsist-win32-x64.zip', browser_download_url: 'c' },
  ];
  assert.strictEqual(pickAsset(assets, 'darwin', 'x64').browser_download_url, 'b');
  assert.strictEqual(pickAsset(assets, 'darwin', 'arm64').browser_download_url, 'a');
  assert.strictEqual(pickAsset(assets, 'win32', 'x64').browser_download_url, 'c');
  assert.strictEqual(pickAsset([], 'win32', 'x64'), null);
});

test('fetchLatest uses latest release', async () => {
  const f = fakeFetch({ '/releases/latest': { tag_name: 'v0.3.0', html_url: 'page', body: 'notas', assets: [] } });
  const r = await fetchLatest({ repo: 'o/r', fetchImpl: f, platform: 'win32', arch: 'x64' });
  assert.deepStrictEqual(r, { version: '0.3.0', tag: 'v0.3.0', url: 'page', notes: 'notas' });
  assert.strictEqual(f.calls[0], 'https://api.github.com/repos/o/r/releases/latest');
});

test('fetchLatest falls back to highest v* tag', async () => {
  const f = fakeFetch({ '/tags?per_page=100': [{ name: 'v0.2.0' }, { name: 'v0.10.1' }, { name: 'nightly' }] });
  const r = await fetchLatest({ repo: 'o/r', fetchImpl: f });
  assert.strictEqual(r.version, '0.10.1');
  assert.strictEqual(r.url, 'https://github.com/o/r/releases/tag/v0.10.1');
});

test('fetchLatest: no releases nor tags -> null; HTTP error throws', async () => {
  assert.strictEqual(await fetchLatest({ fetchImpl: fakeFetch({}) }), null);
  await assert.rejects(fetchLatest({ fetchImpl: fakeFetch({ '/releases/latest': 403 }) }), /403/);
});

test('check: skips when not due, honours skipped version unless forced', async () => {
  const now = 5 * DAY_MS;
  const f = fakeFetch({ '/releases/latest': { tag_name: 'v0.2.0', html_url: 'p', assets: [] } });
  const notDue = await check({ current: '0.1.2', state: { lastCheck: now - 1000 }, now, fetchImpl: f });
  assert.strictEqual(notDue.checked, false);
  assert.strictEqual(f.calls.length, 0);

  const due = await check({ current: '0.1.2', state: {}, now, fetchImpl: f });
  assert.strictEqual(due.update.version, '0.2.0');
  assert.strictEqual(due.state.lastCheck, now);

  const skipped = await check({ current: '0.1.2', state: { skipped: '0.2.0' }, now, fetchImpl: f });
  assert.strictEqual(skipped.update, null);
  const forced = await check({ current: '0.1.2', state: { skipped: '0.2.0', lastCheck: now }, force: true, now, fetchImpl: f });
  assert.strictEqual(forced.update.version, '0.2.0');

  const same = await check({ current: '0.2.0', state: {}, now, fetchImpl: f });
  assert.strictEqual(same.update, null);
});
