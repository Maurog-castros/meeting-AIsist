'use strict';
// "Iniciar sesión" in the desktop app: the user signs in on the website (in
// the system browser, with their Google account) and the app receives their
// license and access keys — nobody has to edit claves.env by hand.
//
//   1. listen on http://127.0.0.1:<random port>/callback
//   2. open <site>/desktop_login.php?port&state&challenge  (challenge = sha256(verifier))
//   3. the site redirects back to /callback?code&state after the user confirms
//   4. POST code + verifier to <site>/desktop_token.php -> { email, license_key, env… }
// The verifier never leaves the app until step 4, so a code seen by anyone
// else (browser history, another local program) is useless on its own.

const http = require('http');
const crypto = require('crypto');

const SITE = 'https://asistente.maurocastro.cl';
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const ENV_KEY = /^[A-Z][A-Z0-9_]{1,63}$/;

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function newPkce() {
  const verifier = b64url(crypto.randomBytes(32));
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('hex'), state: b64url(crypto.randomBytes(18)) };
}

function loginUrl(site, port, pkce) {
  const q = new URLSearchParams({ port: String(port), state: pkce.state, challenge: pkce.challenge });
  return `${site}/desktop_login.php?${q}`;
}

// claves.env text from the env map the site returns (safe keys/values only).
function envFileText(env, account) {
  const lines = [
    '# claves.env · meeting-AIsist',
    `# Asignadas al iniciar sesión${account ? ' como ' + String(account).replace(/[\r\n]/g, ' ') : ''}. No compartas este archivo.`,
  ];
  for (const [k, v] of Object.entries(env || {})) {
    const val = String(v == null ? '' : v);
    if (ENV_KEY.test(k) && val && !/[\r\n]/.test(val)) lines.push(`${k}=${val}`);
  }
  return lines.join('\n') + '\n';
}

const PAGE = (title, text) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#fafafa;color:#18181b}
main{background:#fff;border:1px solid #e7e7ea;border-radius:20px;padding:36px 32px;max-width:380px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{color:#71717a;margin:0}</style></head>
<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

async function exchange(site, code, verifier, fetchImpl) {
  const body = new URLSearchParams({ code, verifier });
  const res = await (fetchImpl || fetch)(`${site}/desktop_token.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  let data = {};
  try { data = await res.json(); } catch (_) {}
  if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

// -> { promise, cancel }. promise resolves to the site's answer
// ({ email, name, plan, plan_code, license_key, env, keys_denied }) or rejects.
function startLogin(opts) {
  const o = opts || {};
  const site = o.site || SITE;
  const pkce = o.pkce || newPkce();
  let server = null;
  let timer = null;
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  let done = false;
  const finish = (err, value) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (server) server.close();
    if (err) settle.reject(err); else settle.resolve(value);
  };

  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
    const code = url.searchParams.get('code') || '';
    if (url.searchParams.get('state') !== pkce.state || !/^[0-9a-f]{64}$/.test(code)) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGE('Enlace inválido', 'Vuelve a la app y pulsa «Iniciar sesión» otra vez.'));
      return;
    }
    exchange(site, code, pkce.verifier, o.fetch).then((data) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGE('✓ App conectada', 'Ya puedes cerrar esta pestaña y volver a meeting-AIsist.'));
      finish(null, data);
    }, (err) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGE('No se pudo conectar', String(err.message || err).replace(/[<>&]/g, '')));
      finish(err);
    });
  });
  server.on('error', (err) => finish(err));
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    timer = setTimeout(() => finish(new Error('se acabó el tiempo para iniciar sesión')), o.timeoutMs || LOGIN_TIMEOUT_MS);
    Promise.resolve()
      .then(() => (o.openExternal || (() => {}))(loginUrl(site, port, pkce)))
      .catch((err) => finish(err));
  });

  return { promise, cancel: () => finish(new Error('cancelado')) };
}

module.exports = { startLogin, exchange, envFileText, loginUrl, newPkce, SITE };
