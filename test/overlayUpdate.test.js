'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validate, chooseOverlay, markBad, prune, POINTER } = require('../src/overlayUpdate');
const { pickAppZip, cleanNotes } = require('../src/updateCheck');

function base() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ov-test-')); }
function addVersion(dir, version, electron = '45.2.3', withMain = true) {
  const d = path.join(dir, version);
  fs.mkdirSync(path.join(d, 'src'), { recursive: true });
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ version, main: 'src/boot.js', devDependencies: { electron } }));
  if (withMain) fs.writeFileSync(path.join(d, 'src', 'main.js'), '');
  return d;
}
function point(dir, ptr) { fs.writeFileSync(path.join(dir, POINTER), JSON.stringify(ptr)); }

test('chooseOverlay picks a newer, valid, same-Electron version', () => {
  const b = base();
  addVersion(b, '0.1.5');
  point(b, { version: '0.1.5' });
  assert.deepStrictEqual(chooseOverlay(b, '0.1.4', '45.0.1'), { version: '0.1.5', dir: path.join(b, '0.1.5') });
});

test('chooseOverlay falls back to the bundle', () => {
  const b = base();
  assert.strictEqual(chooseOverlay(b, '0.1.4', '45.0.1'), null); // no pointer
  addVersion(b, '0.1.5');
  point(b, { version: '0.1.5' });
  assert.strictEqual(chooseOverlay(b, '0.1.5', '45.0.1'), null); // bundle same version (fresh .dmg)
  assert.strictEqual(chooseOverlay(b, '0.1.6', '45.0.1'), null); // bundle newer
  assert.strictEqual(chooseOverlay(b, '0.1.4', '46.0.0'), null); // Electron major changed
  markBad(b, '0.1.5', 'boom');
  assert.strictEqual(chooseOverlay(b, '0.1.4', '45.0.1'), null); // marked bad
  const b2 = base();
  addVersion(b2, '0.1.5', '45.2.3', false);
  point(b2, { version: '0.1.5' });
  assert.strictEqual(chooseOverlay(b2, '0.1.4', '45.0.1'), null); // incomplete
});

test('validate checks version, entry point and Electron major', () => {
  const b = base();
  const d = addVersion(b, '0.1.5');
  assert.strictEqual(validate(d, '0.1.5', '45.1.0'), null);
  assert.match(validate(d, '0.1.6', '45.1.0'), /versión/);
  assert.match(validate(d, '0.1.5', '33.0.0'), /Electron 45/);
});

test('prune keeps only current and previous', () => {
  const b = base();
  ['0.1.3', '0.1.4', '0.1.5'].forEach((v) => addVersion(b, v));
  prune(b, ['0.1.5', '0.1.4']);
  assert.deepStrictEqual(fs.readdirSync(b).sort(), ['0.1.4', '0.1.5']);
});

test('pickAppZip: Mac and Windows packages', () => {
  const assets = [{ name: 'meeting-AIsist-win-app.zip' }, { name: 'meeting-AIsist-mac-app.zip' }];
  assert.strictEqual(pickAppZip(assets, 'darwin').name, 'meeting-AIsist-mac-app.zip');
  assert.strictEqual(pickAppZip(assets, 'win32').name, 'meeting-AIsist-win-app.zip');
});

test('cleanNotes strips markdown and the Full Changelog link', () => {
  assert.strictEqual(cleanNotes("## What's Changed\r\n* feat: x\n- **fix** y\n\n**Full Changelog**: https://x"), "What's Changed\n• feat: x\n• fix y");
});

test('mac/package.json version matches the root package.json and boots via boot.js', () => {
  const root = require('../package.json');
  const mac = require('../mac/package.json');
  assert.strictEqual(mac.version, root.version);
  assert.strictEqual(mac.main, 'src/boot.js');
});
