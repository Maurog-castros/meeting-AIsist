'use strict';
// In-place update for the packaged Mac app, without a new .dmg.
//
// The .app bundle is code-signed as a whole: changing any file inside it
// breaks the seal and macOS asks again in "Privacidad y seguridad" (or the
// App Management protection blocks the write). So the bundle is never
// touched. Instead each release carries meeting-AIsist-mac-app.zip with only
// package.json + src/ (pure JS, same for arm64 and x64). The app downloads it
// to ~/Library/Application Support/meeting-AIsist/app-update/<version>/ and
// src/boot.js (the bundle's entry point) loads that copy instead of the one
// inside the bundle. Files written by the app itself carry no quarantine flag,
// so Gatekeeper is not involved.
//
// Rules applied at boot (chooseOverlay):
//   - only a version newer than the one inside the bundle (a fresh .dmg wins)
//   - same Electron major as the running runtime (else: needs a new .dmg)
//   - never a version marked bad (failed to start once)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { compareVersions } = require('./updateCheck');

const DIR_NAME = 'app-update';
const POINTER = 'current.json';

function majorOf(v) {
  const m = String(v || '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

// Checks an extracted app folder. -> null if fine, else a reason string.
function validate(dir, expectedVersion, electronVersion) {
  const pkg = readJson(path.join(dir, 'package.json'));
  if (!pkg) return 'el paquete no trae package.json';
  if (expectedVersion != null && String(pkg.version) !== String(expectedVersion)) {
    return `versión del paquete ${pkg.version} ≠ ${expectedVersion}`;
  }
  if (!fs.existsSync(path.join(dir, 'src', 'main.js'))) return 'falta src/main.js';
  const want = majorOf((pkg.devDependencies || {}).electron || (pkg.dependencies || {}).electron);
  const have = majorOf(electronVersion);
  if (want != null && have != null && want !== have) return `requiere Electron ${want} (instalado ${have}): usa el instalador`;
  return null;
}

// -> { version, dir } of the overlay to load, or null to use the bundle.
function chooseOverlay(baseDir, bundledVersion, electronVersion) {
  const ptr = readJson(path.join(baseDir, POINTER));
  if (!ptr || !ptr.version) return null;
  const bad = Array.isArray(ptr.bad) ? ptr.bad : [];
  if (bad.includes(ptr.version)) return null;
  if (compareVersions(ptr.version, bundledVersion) <= 0) return null;
  const dir = path.join(baseDir, String(ptr.version));
  if (validate(dir, ptr.version, electronVersion)) return null;
  return { version: String(ptr.version), dir };
}

function markBad(baseDir, version, reason) {
  const file = path.join(baseDir, POINTER);
  const ptr = readJson(file) || {};
  const bad = new Set(Array.isArray(ptr.bad) ? ptr.bad : []);
  bad.add(String(version));
  try { fs.writeFileSync(file, JSON.stringify({ ...ptr, bad: [...bad], lastError: String(reason || '').slice(0, 300) }, null, 2)); } catch (_) {}
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 120000 }, (err, _out, stderr) => {
      if (err) reject(new Error((stderr || err.message).toString().trim().slice(0, 300)));
      else resolve();
    });
  });
}

// Downloads, validates and activates the update. The caller relaunches the
// app afterwards (app.relaunch + app.exit); nothing in the bundle changes.
async function install({ url, version, baseDir, electronVersion = process.versions.electron, fetchImpl = fetch }) {
  if (process.platform !== 'darwin') throw new Error('solo Mac');
  fs.mkdirSync(baseDir, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meeting-AIsist-update-'));
  try {
    const zip = path.join(workDir, 'app.zip');
    const staged = path.join(workDir, 'app');
    const res = await fetchImpl(url, { headers: { 'User-Agent': 'meeting-AIsist-updater' }, signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error('descarga HTTP ' + res.status);
    fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    await run('/usr/bin/ditto', ['-x', '-k', zip, staged]);

    const bad = validate(staged, version, electronVersion);
    if (bad) { const e = new Error(bad); e.needsInstaller = /Electron/.test(bad); throw e; }

    const target = path.join(baseDir, String(version));
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(staged, target, { recursive: true });
    await run('/usr/bin/xattr', ['-cr', target]).catch(() => {}); // belt and braces

    const file = path.join(baseDir, POINTER);
    const prev = readJson(file) || {};
    const ptr = {
      version: String(version),
      previous: prev.version || null,
      installedAt: new Date().toISOString(),
      bad: (Array.isArray(prev.bad) ? prev.bad : []).filter((v) => v !== String(version)),
    };
    fs.writeFileSync(file, JSON.stringify(ptr, null, 2));
    prune(baseDir, [ptr.version, ptr.previous]);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

// Keeps only the current and previous version folders.
function prune(baseDir, keep) {
  let entries = [];
  try { entries = fs.readdirSync(baseDir, { withFileTypes: true }); } catch (_) { return; }
  for (const e of entries) {
    if (e.isDirectory() && !keep.includes(e.name)) fs.rmSync(path.join(baseDir, e.name), { recursive: true, force: true });
  }
}

module.exports = { DIR_NAME, POINTER, validate, chooseOverlay, markBad, install, prune };
