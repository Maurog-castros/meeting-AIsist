'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validate, buildScript, updatedFrom, psQuote } = require('../src/selfUpdate');
const { pickAppZip, fetchLatest } = require('../src/updateCheck');

function staged(pkg, withMain = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'su-test-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
  if (withMain) { fs.mkdirSync(path.join(dir, 'src')); fs.writeFileSync(path.join(dir, 'src', 'main.js'), ''); }
  return dir;
}

test('validate accepts a matching package', () => {
  const d = staged({ version: '0.1.3', main: 'src/main.js', devDependencies: { electron: '^33.2.1' } });
  assert.strictEqual(validate(d, '0.1.3', '33.4.0'), null);
});

test('validate rejects wrong version, missing entry, Electron major bump', () => {
  assert.match(validate(staged({ version: '0.1.2', main: 'src/main.js' }), '0.1.3', '33.0.0'), /versión/);
  assert.match(validate(staged({ version: '0.1.3', main: 'src/main.js' }, false), '0.1.3', '33.0.0'), /falta/);
  assert.match(validate(staged({ version: '0.1.3', main: 'src/main.js', devDependencies: { electron: '^34.0.0' } }), '0.1.3', '33.4.0'), /Electron 34/);
});

test('buildScript waits for the pid, keeps user files, relaunches with --updated-from', () => {
  const s = buildScript({ pid: 4242, stagedDir: "C:/T/it's/app", appDir: 'C:/P/resources/app', exePath: 'C:/P/meeting-AIsist.exe', fromVersion: '0.1.2', logFile: 'C:/U/update.log', workDir: 'C:/T' });
  assert.match(s, /Wait-Process -Id 4242/);
  assert.match(s, /\/MIR \/XF '\.env' 'claves\.env' 'asistente\.conf'/);
  assert.match(s, /'--updated-from=0\.1\.2'/);
  assert.ok(s.includes("'C:/T/it''s/app'"));
  assert.ok(s.includes("'C:/P/resources/app.bak'"));
});

test('updatedFrom / psQuote', () => {
  assert.strictEqual(updatedFrom(['x.exe', '--updated-from=0.1.2']), '0.1.2');
  assert.strictEqual(updatedFrom(['x.exe']), null);
  assert.strictEqual(psQuote("a'b"), "'a''b'");
});

test('fetchLatest exposes the in-place update zip for the platform', async () => {
  const rel = { tag_name: 'v0.1.3', html_url: 'page', body: '', assets: [
    { name: 'meeting-AIsist-Setup.exe', browser_download_url: 'exe' },
    { name: 'meeting-AIsist-win-app.zip', browser_download_url: 'zip' },
  ] };
  const f = async () => ({ ok: true, status: 200, json: async () => rel });
  assert.strictEqual((await fetchLatest({ repo: 'o/r', fetchImpl: f, platform: 'win32', arch: 'x64' })).appZip, 'zip');
  assert.strictEqual((await fetchLatest({ repo: 'o/r', fetchImpl: f, platform: 'darwin', arch: 'arm64' })).appZip, undefined); // no mac zip in this release
  assert.strictEqual(pickAppZip(rel.assets, 'linux'), null);
});
