'use strict';
// "Terminar": the session folder (transcript, summary, screenshots…) is zipped
// and sent to asistente.maurocastro.cl to improve the service. The server
// files it under <email>/<start date-time>/, the email resolved from the
// user's license key (copied from the website), so uploads are tied to a
// verified Google account and nobody can file under someone else's name.
// No dependencies: a minimal ZIP writer (deflate via zlib) + fetch.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const UPLOAD_URL = 'https://asistente.maurocastro.cl/desktop_upload.php';
// The hosting accepts 2 MB uploads: a bigger session goes without its
// screenshots (text files only); still too big, it is skipped.
const MAX_ZIP_BYTES = Math.floor(1.9 * 1024 * 1024);
const TEXT_FILE = /\.(md|json|txt|csv|log)$/i;
const LICENSE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAMP_RE = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}/;

function normalizeLicense(v) {
  const s = String(v || '').trim().toLowerCase();
  return LICENSE_RE.test(s) ? s : '';
}

// Session folders start with the local start time: 2026-11-30_15-04-05[_title].
function stampOf(dir) {
  const m = STAMP_RE.exec(path.basename(String(dir || '')));
  return m ? m[0] : '';
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function listFiles(root) {
  const out = [];
  const walk = (dir, rel) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) walk(abs, r);
      else if (ent.isFile()) out.push({ abs, rel: r });
    }
  };
  walk(root, '');
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

// entries: [{ name, data: Buffer, mtime?: Date }] -> ZIP Buffer (UTF-8 names).
function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8');
    const deflated = zlib.deflateRawSync(data);
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = crc32(data);
    const { time, date } = dosTime(e.mtime || new Date());
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // UTF-8 names
    head.writeUInt16LE(stored ? 0 : 8, 8);
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(date, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(0, 28);
    locals.push(head, name, body);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(stored ? 0 : 8, 10);
    cen.writeUInt16LE(time, 12);
    cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    centrals.push(cen, name);
    offset += head.length + name.length + body.length;
  }
  const cenSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cenSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

// The whole session folder (or only its text files), under its own folder
// name inside the zip.
function zipDir(dir, textOnly) {
  const base = path.basename(dir);
  return buildZip(listFiles(dir).filter((f) => !textOnly || TEXT_FILE.test(f.rel)).map((f) => ({
    name: base + '/' + f.rel,
    data: fs.readFileSync(f.abs),
    mtime: fs.statSync(f.abs).mtime,
  })));
}

// -> { ok, skipped?, reason?, folder?, error? }. Never throws.
async function uploadSession(dir, opts) {
  const o = opts || {};
  try {
    const license = normalizeLicense(o.license);
    if (!license) return { ok: false, skipped: true, reason: 'no-license' };
    if (!dir || !fs.existsSync(dir)) return { ok: false, skipped: true, reason: 'no-folder' };
    const stamp = stampOf(dir);
    if (!stamp) return { ok: false, skipped: true, reason: 'no-stamp' };
    let zip = zipDir(dir);
    let textOnly = false;
    if (zip.length > (o.maxBytes || MAX_ZIP_BYTES)) { zip = zipDir(dir, true); textOnly = true; }
    if (zip.length > (o.maxBytes || MAX_ZIP_BYTES)) return { ok: false, skipped: true, reason: 'too-big' };

    const form = new FormData();
    form.append('license_key', license);
    form.append('started_at', stamp);
    form.append('mode', String(o.mode || ''));
    form.append('app_version', String(o.version || ''));
    form.append('platform', String(o.platform || process.platform));
    form.append('file', new Blob([zip], { type: 'application/zip' }), path.basename(dir) + '.zip');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs || 60000);
    let res;
    try {
      res = await (o.fetch || fetch)(o.url || UPLOAD_URL, { method: 'POST', body: form, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
    let body = {};
    try { body = await res.json(); } catch (_) {}
    if (!res.ok || !body.ok) return { ok: false, error: body.error || ('HTTP ' + res.status) };
    return { ok: true, folder: body.folder || '', textOnly };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

module.exports = { uploadSession, zipDir, buildZip, crc32, stampOf, normalizeLicense, UPLOAD_URL };
