'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { startLogin, envFileText, loginUrl, newPkce } = require('../src/desktopAuth');
const assistantConf = require('../src/assistantConf');

const CODE = 'a'.repeat(64);

// Plays the website: reads the login URL the app opens, "redirects" the
// browser to the app's loopback callback and answers the token exchange.
function fakeSite({ tokenAnswer, tamperState } = {}) {
  const calls = { exchanged: null };
  let opened;
  calls.opened = new Promise((r) => { opened = r; });
  const openExternal = async (url) => {
    const u = new URL(url);
    assert.strictEqual(u.pathname, '/desktop_login.php');
    calls.challenge = u.searchParams.get('challenge');
    const state = tamperState ? 'x'.repeat(24) : u.searchParams.get('state');
    const cb = `http://127.0.0.1:${u.searchParams.get('port')}/callback?code=${CODE}&state=${state}`;
    calls.page = fetch(cb).then((r) => r.text());
    opened();
  };
  const fetchImpl = async (url, init) => {
    assert.match(url, /\/desktop_token\.php$/);
    const body = new URLSearchParams(init.body);
    calls.exchanged = { code: body.get('code'), verifier: body.get('verifier') };
    const ans = tokenAnswer || { ok: true, email: 'ana@x.cl', license_key: 'k', env: { IAMIKO_TOKEN: 't1', STT_TOKEN: 't2' } };
    return { ok: ans.ok, status: ans.ok ? 200 : 403, json: async () => ans };
  };
  return { calls, openExternal, fetchImpl };
}

test('login: loopback callback + PKCE exchange returns the account', async () => {
  const site = fakeSite();
  const { promise } = startLogin({ site: 'https://example.test', openExternal: site.openExternal, fetch: site.fetchImpl });
  const data = await promise;
  assert.strictEqual(data.email, 'ana@x.cl');
  assert.strictEqual(site.calls.exchanged.code, CODE);
  // challenge sent to the site = sha256(verifier sent at exchange time)
  assert.strictEqual(crypto.createHash('sha256').update(site.calls.exchanged.verifier).digest('hex'), site.calls.challenge);
  assert.match(await site.calls.page, /App conectada/);
});

test('login: wrong state is rejected and never exchanged', async () => {
  const site = fakeSite({ tamperState: true });
  const login = startLogin({ site: 'https://example.test', openExternal: site.openExternal, fetch: site.fetchImpl, timeoutMs: 2000 });
  await site.calls.opened;
  assert.match(await site.calls.page, /Enlace inválido/);
  assert.strictEqual(site.calls.exchanged, null);
  login.cancel();
  await assert.rejects(login.promise, /cancelado/);
});

test('login: site error is reported', async () => {
  const site = fakeSite({ tokenAnswer: { ok: false, error: 'Código inválido o vencido' } });
  const { promise } = startLogin({ site: 'https://example.test', openExternal: site.openExternal, fetch: site.fetchImpl });
  await assert.rejects(promise, /Código inválido/);
  assert.match(await site.calls.page, /No se pudo conectar/);
});

test('login: times out', async () => {
  const { promise } = startLogin({ site: 'https://example.test', openExternal: async () => {}, timeoutMs: 50 });
  await assert.rejects(promise, /tiempo/);
});

test('envFileText keeps only safe single-line KEY=value pairs', () => {
  const txt = envFileText({ IAMIKO_TOKEN: 'abc', STT_TOKEN: 'x\ny', 'bad key': 'z', EMPTY: '' }, 'ana@x.cl');
  assert.match(txt, /^IAMIKO_TOKEN=abc$/m);
  assert.doesNotMatch(txt, /STT_TOKEN|bad key|EMPTY/);
  assert.match(txt, /ana@x\.cl/);
});

test('loginUrl and pkce shape', () => {
  const p = newPkce();
  assert.match(p.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(p.challenge, /^[0-9a-f]{64}$/);
  assert.match(loginUrl('https://s', 5000, p), /^https:\/\/s\/desktop_login\.php\?port=5000&state=[\w-]+&challenge=[0-9a-f]{64}$/);
});

test('asistente.conf keeps cuenta and licencia', () => {
  const lic = '0a1b2c3d-4e5f-4a1b-8c2d-3e4f5a6b7c8d';
  const text = assistantConf.serialize({ account: 'ana@x.cl', license: lic });
  const { values, warnings } = assistantConf.parse(text);
  assert.deepStrictEqual(warnings, []);
  assert.strictEqual(values.account, 'ana@x.cl');
  assert.strictEqual(values.license, lic);
});
