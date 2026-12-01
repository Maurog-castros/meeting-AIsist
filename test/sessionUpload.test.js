'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { zipDir, crc32, stampOf, normalizeLicense, uploadSession } = require('../src/sessionUpload');

const KEY = '0a1b2c3d-4e5f-4a1b-8c2d-3e4f5a6b7c8d';

// Minimal reader: walks the central directory and inflates each entry.
function readZip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    assert.strictEqual(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.slice(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.strictEqual(crc32(data), crc, name);
    out[name] = data;
    p += 46 + nlen;
  }
  return out;
}

function tmpSession(name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upl-'));
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, 'capturas'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'transcripcion.md'), '# Reunión\n\nÁrbol — ñandú '.repeat(50));
  fs.writeFileSync(path.join(dir, 'capturas', 'a.jpg'), Buffer.from([1, 2, 3, 4, 5]));
  return dir;
}

test('crc32 matches the standard check value', () => {
  assert.strictEqual(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('zipDir packs the session folder under its own name', () => {
  const dir = tmpSession('2026-11-30_15-04-05_planificacion');
  const files = readZip(zipDir(dir));
  assert.deepStrictEqual(Object.keys(files).sort(), [
    '2026-11-30_15-04-05_planificacion/capturas/a.jpg',
    '2026-11-30_15-04-05_planificacion/transcripcion.md',
  ]);
  assert.match(files['2026-11-30_15-04-05_planificacion/transcripcion.md'].toString('utf8'), /ñandú/);
});

test('stampOf and normalizeLicense', () => {
  assert.strictEqual(stampOf('/x/2026-11-30_15-04-05_viaje'), '2026-11-30_15-04-05');
  assert.strictEqual(stampOf('/x/sin-fecha'), '');
  assert.strictEqual(normalizeLicense(' ' + KEY.toUpperCase() + ' '), KEY);
  assert.strictEqual(normalizeLicense('abc'), '');
});

test('uploadSession skips without a license and posts the zip with one', async () => {
  const dir = tmpSession('2026-11-30_15-04-05');
  assert.deepStrictEqual(await uploadSession(dir, {}), { ok: false, skipped: true, reason: 'no-license' });

  let sent = null;
  const fakeFetch = async (url, init) => {
    sent = { url, form: init.body };
    return { ok: true, status: 200, json: async () => ({ ok: true, folder: 'ana@x.cl/2026-11-30_15-04-05' }) };
  };
  const r = await uploadSession(dir, { license: KEY, mode: 'meeting', fetch: fakeFetch, url: 'https://example.test/u' });
  assert.deepStrictEqual(r, { ok: true, folder: 'ana@x.cl/2026-11-30_15-04-05', textOnly: false });
  assert.strictEqual(sent.form.get('license_key'), KEY);
  assert.strictEqual(sent.form.get('started_at'), '2026-11-30_15-04-05');
  assert.strictEqual(sent.form.get('mode'), 'meeting');
  const file = sent.form.get('file');
  assert.strictEqual(file.name, '2026-11-30_15-04-05.zip');
  const files = readZip(Buffer.from(await file.arrayBuffer()));
  assert.ok(files['2026-11-30_15-04-05/transcripcion.md']);
});

test('uploadSession reports server errors without throwing', async () => {
  const dir = tmpSession('2026-11-30_15-04-05');
  const fakeFetch = async () => ({ ok: false, status: 403, json: async () => ({ ok: false, error: 'Clave de licencia no encontrada o vencida' }) });
  assert.deepStrictEqual(await uploadSession(dir, { license: KEY, fetch: fakeFetch }),
    { ok: false, error: 'Clave de licencia no encontrada o vencida' });
  const boom = async () => { throw new Error('offline'); };
  assert.deepStrictEqual(await uploadSession(dir, { license: KEY, fetch: boom }), { ok: false, error: 'offline' });
});

test('uploadSession drops screenshots when the zip is over the limit', async () => {
  const dir = tmpSession('2026-11-30_15-04-05');
  fs.writeFileSync(path.join(dir, 'capturas', 'big.jpg'), require('crypto').randomBytes(4000));
  let file = null;
  const fakeFetch = async (_u, init) => { file = init.body.get('file'); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const r = await uploadSession(dir, { license: KEY, fetch: fakeFetch, maxBytes: 3000 });
  assert.strictEqual(r.textOnly, true);
  assert.deepStrictEqual(Object.keys(readZip(Buffer.from(await file.arrayBuffer()))), ['2026-11-30_15-04-05/transcripcion.md']);
  assert.deepStrictEqual(await uploadSession(dir, { license: KEY, fetch: fakeFetch, maxBytes: 10 }), { ok: false, skipped: true, reason: 'too-big' });
});
