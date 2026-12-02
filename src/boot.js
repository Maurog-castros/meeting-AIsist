'use strict';
// Entry point of the packaged Mac app (mac/package.json "main").
// Loads the newest downloaded update from userData (see overlayUpdate.js) or,
// if there is none or it is not usable, the code inside the .app bundle.
const { app } = require('electron');
const path = require('path');

let target = path.join(__dirname, 'main.js');
let overlay = null;
let baseDir = null;
try {
  const ou = require('./overlayUpdate');
  const bundled = require('../package.json').version;
  baseDir = path.join(app.getPath('userData'), ou.DIR_NAME);
  overlay = ou.chooseOverlay(baseDir, bundled, process.versions.electron);
  if (overlay) target = path.join(overlay.dir, 'src', 'main.js');
} catch (e) {
  console.log('[boot] overlay ignorado:', e.message);
  overlay = null;
}

if (overlay) console.log('[boot] usando actualización v' + overlay.version + ' de', overlay.dir);
try {
  require(target);
} catch (e) {
  if (!overlay) throw e;
  // The downloaded version does not start: mark it bad and reopen with the
  // bundled one (a clean restart, since the failed one may have half set up).
  console.log('[boot] la actualización v' + overlay.version + ' falló:', e.message);
  try { require('./overlayUpdate').markBad(baseDir, overlay.version, e.stack || e.message); } catch (_) {}
  app.relaunch();
  app.exit(0);
}
