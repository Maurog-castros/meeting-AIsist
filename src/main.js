'use strict';
const { app, BrowserWindow, ipcMain, globalShortcut, desktopCapturer, session, Tray, Menu, nativeImage, screen, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const llm = require('./llm');
const IS_MAC = process.platform === 'darwin';
const MOD = IS_MAC ? 'Cmd' : 'Ctrl';
const transcriptLog = require('./transcriptLog');
const meetingMemory = require('./meetingMemory');
const sessionFiles = require('./sessionFiles');
const history = require('./history');
const exportDoc = require('./exportDoc');
const assistantConf = require('./assistantConf');
const sessionUpload = require('./sessionUpload');
const desktopAuth = require('./desktopAuth');
const updateCheck = require('./updateCheck');
const selfUpdate = require('./selfUpdate');
const overlayUpdate = require('./overlayUpdate');

// Version of the code actually running. On Mac it can be a downloaded update
// (see boot.js / overlayUpdate.js) newer than the .app bundle, whose version
// is what APP_VERSION reports.
const APP_VERSION = require('../package.json').version;

const APP_NAME = 'meeting-AIsist';
const LEGACY_APP_NAME = 'ParakeetAI';
// Before the rename, userData was named after package.json: "parakeet-mvp"
// (Windows / dev, no productName) or "ParakeetAI" (Mac productName).
const LEGACY_USERDATA_NAMES = ['parakeet-mvp', LEGACY_APP_NAME];
const MIGRATION_MARK = '.migrated-from-parakeetai';
// Chromium caches and lock files: regenerated, and locked while an old copy runs.
const MIGRATION_SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache',
  'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'Crashpad', 'blob_storage', 'LOCK', 'lockfile',
  'SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort']);

// One-time, non-destructive migration: copies legacy folders into the new one
// without overwriting files already there. The legacy folders stay as rollback.
// A marker (written only after a full copy) makes it run once; a partial copy
// (e.g. a file locked by the old app still running) is retried next launch.
function migrateDir(sources, target) {
  const found = sources.filter((s) => path.resolve(s) !== path.resolve(target) && fs.existsSync(s));
  if (!found.length || fs.existsSync(path.join(target, MIGRATION_MARK))) return;
  try {
    fs.mkdirSync(target, { recursive: true });
    for (const src of found) {
      fs.cpSync(src, target, {
        recursive: true, force: false, errorOnExist: false,
        filter: (p) => !MIGRATION_SKIP.has(path.basename(p)),
      });
      console.log(`[migration] ${src} -> ${target}`);
    }
    fs.writeFileSync(path.join(target, MIGRATION_MARK), found.join('\n') + '\n');
  } catch (e) { console.log('[migration]', target, e.message); }
}

function migrateLegacyData() {
  const documents = app.getPath('documents');
  migrateDir([path.join(documents, LEGACY_APP_NAME)], path.join(documents, APP_NAME));
  const appData = app.getPath('appData');
  migrateDir(LEGACY_USERDATA_NAMES.map((n) => path.join(appData, n)), app.getPath('userData'));
}

migrateLegacyData();

// --- minimal .env loader (no dependency) ---
// Access keys come from Documents/meeting-AIsist/claves.env (handed to each user
// privately and loaded from ⚙ Configuración) and, as a fallback, from the .env
// bundled next to the app. The public .dmg carries no keys.
const KEYS_NAME = 'claves.env';
function keysFile() { return path.join(app.getPath('documents'), APP_NAME, KEYS_NAME); }
function parseEnv(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
function loadEnvFile(p, override) {
  try {
    if (!fs.existsSync(p)) return;
    for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(p, 'utf8')))) {
      if (override || !process.env[k]) process.env[k] = v;
    }
  } catch (e) { console.log('[env]', p, e.message); }
}
// Keys the user types in ⚙ Configuración > Servicios (Deepgram, OpenAI, other
// STT / chat APIs). Kept apart from claves.env, which «Iniciar sesión»
// rewrites and «Cerrar sesión» deletes; they win over both files.
const SERVICE_KEYS_NAME = 'claves-servicios.env';
const SERVICE_KEYS = ['DEEPGRAM_API_KEY', 'STT_API_KEY', 'OPENAI_API_KEY', 'CHAT_API_KEY'];
function serviceKeysFile() { return path.join(app.getPath('documents'), APP_NAME, SERVICE_KEYS_NAME); }
function applyServiceKeys() {
  let keys = {};
  try { keys = parseEnv(fs.readFileSync(serviceKeysFile(), 'utf8')); } catch (_) {}
  for (const k of SERVICE_KEYS) if (keys[k]) process.env[k] = keys[k];
}
// changes: { KEY: 'value' } sets a key, { KEY: '' } removes it.
function saveServiceKeys(changes) {
  const file = serviceKeysFile();
  let keys = {};
  try { keys = parseEnv(fs.readFileSync(file, 'utf8')); } catch (_) {}
  let changed = false;
  for (const k of SERVICE_KEYS) {
    if (!changes || !(k in changes)) continue;
    const v = String(changes[k] || '').replace(/[\r\n\s]+/g, '').slice(0, 400);
    if (v) { keys[k] = v; process.env[k] = v; } else if (keys[k]) { delete keys[k]; delete process.env[k]; } else continue;
    changed = true;
  }
  if (!changed) return;
  const text = ['# claves-servicios.env · meeting-AIsist', '# Claves de API escritas en ⚙ Configuración > Servicios. No compartas este archivo.']
    .concat(SERVICE_KEYS.filter((k) => keys[k]).map((k) => `${k}=${keys[k]}`)).join('\n') + '\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  loadEnv(); // a removed key falls back to claves.env / .env, if they have it
}
function loadEnv() {
  loadEnvFile(keysFile(), false);
  loadEnvFile(path.join(__dirname, '..', '.env'), false);
  applyServiceKeys();
}
loadEnv();

// Single instance: a second launch (e.g. the .cmd run twice, or while the
// window is hidden) would fail to register shortcuts and lock the cache.
// Instead, quit it and bring the existing window back.
if (!app.requestSingleInstanceLock()) {
  console.log('meeting-AIsist ya está abierto: se muestra la ventana existente.');
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => showWindow());

let win = null;
let tray = null;
let clickThrough = false;
let interviewBounds = null;
const COMPACT_HEIGHT = 96;
let layout = 'compact';
let expandedHeight = 560;

// --- interview context (CV + job description), persisted in userData ---
let context = {
  mode: 'interview',      // 'interview' | 'meeting' | 'class'
  meetingContext: '',     // meeting mode: who/what the conversation is about
  meetingDocuments: [],   // extracted reference documents for meeting mode
  userName: '',           // meeting/class: your name, to answer questions addressed to you
  license: '',            // license key from asistente.maurocastro.cl (uploads transcripts on Terminar)
  account: '',            // email signed in with «Iniciar sesión» ('' = not signed in)
  cv: '',
  jd: '',
  myAnswers: '',          // [mis_respuestas]: my real answers from past interviews (edited in asistente.conf)
  responseChars: 500,
  responseFormat: 'bullets', // 'full' | 'script' | 'bullets'
  responseTone: 'simple',   // 'simple' | 'professional' | 'technical' | 'friendly'
  responseStar: false,      // STAR structure for experience questions
  responseFiller: false,    // filler words (full script only)
  responseInstructions: '', // interview mode
  meetingInstructions: '',
  classInstructions: '',
  shareInterfaceVisible: false,
  transparency: 0,        // window transparency in % (0 = opaque … 90 = almost invisible)
  logDir: '',             // custom transcripts folder ('' = default location)
  services: Object.assign({}, llm.DEFAULT_SERVICES), // STT + answers providers (⚙ Servicios)
};
const MAX_TRANSPARENCY = 90;
function normalizeTransparency(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(MAX_TRANSPARENCY, Math.max(0, n)) : 0;
}
// Settings live in asistente.conf, a plain-text file the user can open and
// edit: Documents/meeting-AIsist/asistente.conf in the installed app (next to the
// transcripts, survives updates), the project root in development.
// First launch without it: a template asistente.conf placed next to the .exe
// (Windows) or bundled by the Mac installer seeds it; otherwise the older
// userData/parakeet-context.json is migrated.
const profile = !app.isPackaged && process.argv.find(arg => /^--profile=[a-z0-9_-]+$/.test(arg));
const englishInterview = process.argv.includes('--english-interview');
const CONF_NAME = 'asistente.conf';
function confFile() {
  if (profile) return path.join(__dirname, '..', profile.slice('--profile='.length), CONF_NAME);
  return app.isPackaged
    ? path.join(app.getPath('documents'), APP_NAME, CONF_NAME)
    : path.join(__dirname, '..', CONF_NAME);
}
function confSeeds() {
  if (!app.isPackaged) return [];
  return [path.join(path.dirname(process.execPath), CONF_NAME), path.join(__dirname, '..', CONF_NAME)];
}
function legacyContextFile() { return path.join(app.getPath('userData'), 'parakeet-context.json'); }
let confMtime = 0;     // mtime of asistente.conf as last read or written
let confWarnings = []; // lines of the file that could not be used
const mtimeOf = (p) => { try { return fs.statSync(p).mtimeMs; } catch (_) { return 0; } };
function readConf(p) {
  const r = assistantConf.parse(fs.readFileSync(p, 'utf8'));
  confWarnings = r.warnings;
  if (r.warnings.length) console.log('[conf]', p, r.warnings.join(' · '));
  return r.values;
}
function loadContext() {
  const file = confFile();
  let migrate = false;
  try {
    if (fs.existsSync(file)) {
      context = Object.assign(context, readConf(file));
      confMtime = mtimeOf(file);
    } else {
      const seed = confSeeds().find((p) => fs.existsSync(p));
      if (seed) context = Object.assign(context, readConf(seed));
      else if (fs.existsSync(legacyContextFile())) context = Object.assign(context, JSON.parse(fs.readFileSync(legacyContextFile(), 'utf8')));
      migrate = true;
    }
  } catch (e) { console.log('[conf] load err', e.message); }
  normalizeContext();
  if (migrate) saveContextToDisk();
}
// asistente.conf edited by hand while the app is open: pick it up the next
// time the settings panel opens (before a save would overwrite it).
function reloadContextIfEdited() {
  const file = confFile();
  const m = mtimeOf(file);
  if (!m || m === confMtime) return false;
  try { context = Object.assign(context, readConf(file)); } catch (e) { console.log('[conf] reload err', e.message); return false; }
  confMtime = m;
  normalizeContext();
  return true;
}
function normalizeContext() {
  context.responseChars = llm.normalizeResponseChars(context.responseChars);
  context.responseFormat = llm.normalizeResponseFormat(context.responseFormat);
  context.responseTone = llm.normalizeResponseTone(context.responseTone);
  context.responseStar = context.responseStar === true;
  context.responseFiller = context.responseFiller === true;
  context.responseInstructions = llm.normalizeResponseInstructions(context.responseInstructions);
  context.meetingInstructions = llm.normalizeResponseInstructions(context.meetingInstructions);
  context.classInstructions = llm.normalizeResponseInstructions(context.classInstructions);
  context.myAnswers = llm.normalizeMyAnswers(context.myAnswers);
  context.shareInterfaceVisible = context.shareInterfaceVisible === true;
  context.mode = llm.normalizeMode(context.mode);
  context.meetingContext = llm.normalizeMeetingContext(context.meetingContext);
  context.meetingDocuments = llm.normalizeMeetingDocuments(context.meetingDocuments);
  context.userName = llm.normalizeUserName(context.userName);
  context.license = sessionUpload.normalizeLicense(context.license);
  context.account = typeof context.account === 'string' ? context.account.trim().slice(0, 200) : '';
  context.transparency = normalizeTransparency(context.transparency);
  context.logDir = typeof context.logDir === 'string' ? context.logDir : '';
  context.services = llm.setServices(context.services);
}
function saveContextToDisk() {
  const file = confFile();
  const tmp = file + '.tmp';
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, assistantConf.serialize(context), 'utf8');
    fs.renameSync(tmp, file); // never leave a half-written file
    confMtime = mtimeOf(file);
    confWarnings = [];
  } catch (e) {
    console.log('[conf] save err', e.message);
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
  }
}

// --- meeting memory (previous meetings + open action items), in userData ---
let memory = meetingMemory.emptyMemory();
function memoryFile() { return path.join(app.getPath('userData'), 'parakeet-memory.json'); }
function loadMemory() {
  try { memory = meetingMemory.normalizeMemory(JSON.parse(fs.readFileSync(memoryFile(), 'utf8'))); } catch (_) {}
}
function saveMemoryToDisk() {
  try { fs.writeFileSync(memoryFile(), JSON.stringify(memory, null, 2), 'utf8'); } catch (e) { console.log('[mem] save err', e.message); }
}
// Context for LLM calls; meeting/class mode adds the memory of that kind
// (open items + last meetings or classes). mode defaults to the current one.
let callLang = process.argv.includes('--bilingual') ? 'multi' : englishInterview ? 'en' : 'es';

function llmContext(exceptMeetingId, mode) {
  const m = llm.normalizeMode(mode || context.mode);
  if (!llm.isMeetingLike(m)) return Object.assign({}, context, { callLang });
  return Object.assign({}, context, {
    callLang,
    mode: m,
    memoryContext: meetingMemory.buildMemoryContext(memory, { exceptMeetingId, kind: m }),
  });
}

function applyTransparency() {
  if (!win) return;
  try { win.setOpacity(1 - context.transparency / 100); } catch (_) {}
}

function applyShareVisibility() {
  if (!win) return;
  try { win.setContentProtection(!context.shareInterfaceVisible); } catch (_) {}
}

function createWindow() {
  // Starts as a compact bar at the top centre of the screen; the renderer
  // expands it (set-layout) to show transcript + answer panes.
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(880, wa.width - 32);
  win = new BrowserWindow({
    width,
    height: COMPACT_HEIGHT,
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: wa.y + 16,
    minWidth: 600,
    minHeight: 80,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    minimizable: false,
    resizable: true,
    hasShadow: false,
    backgroundColor: '#00000000', // never paint an opaque (white) background behind the page
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  // macOS: keep the overlay over full-screen meetings and on every Space.
  if (IS_MAC) { try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (_) {} }
  applyShareVisibility();
  applyTransparency();

  // Electron 35+ passes a single event object; older versions pass positional args.
  // Declared with one parameter so Electron 35+ doesn't warn about positional args.
  win.webContents.on('console-message', function (e) {
    console.log('[renderer]', e.message !== undefined ? e.message : arguments[2]);
  });

  // No taskbar entry: if Windows minimizes it anyway, bring it straight back.
  win.on('minimize', () => { console.log('[win] minimized by system, restoring'); setTimeout(showWindow, 50); });
  win.on('show', updateTray);
  win.on('hide', updateTray);

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// --- window visibility / click-through helpers ---
function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function toggleVisible() {
  if (!win) return;
  if (win.isVisible() && !win.isMinimized()) hideWindow(); else showWindow();
  updateTray();
}
function setClickThrough(on) {
  clickThrough = !!on;
  if (!win) return;
  win.setIgnoreMouseEvents(clickThrough, { forward: true });
  win.webContents.send('click-through-changed', clickThrough);
  updateTrayMenu();
}
function registerShortcut(accel, fn) {
  try {
    if (!globalShortcut.register(accel, fn)) console.log('[shortcut] no se pudo registrar', accel);
  } catch (e) { console.log('[shortcut] error', accel, e.message); }
}

// Tray: always-available way to show, release the mouse or quit
// (the window has no taskbar entry and may be click-through). The icon also
// tells the state at a glance: grey = idle, green = listening; a white ring
// means the window is hidden.
let liveState = { them: false, me: false };
const trayIcons = {};
function trayIcon(color, hiddenRing) {
  const key = color + (hiddenRing ? '-h' : '');
  if (trayIcons[key]) return trayIcons[key];
  const size = 32; // 2x for HiDPI trays
  const [r, g, b] = color === 'live' ? [0x5f, 0xd3, 0x9a] : [0x9a, 0xa3, 0xb8];
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const i = (y * size + x) * 4;
      let cr = r, cg = g, cb = b, a = 0;
      if (d <= 10) a = 255;                                   // filled dot
      else if (d <= 11) a = Math.round(255 * (11 - d));
      if (hiddenRing && d > 12.5 && d <= 15.5) { cr = cg = cb = 0xff; a = d <= 14.5 ? 255 : Math.round(255 * (15.5 - d)); }
      buf[i] = cb; buf[i + 1] = cg; buf[i + 2] = cr; buf[i + 3] = a; // BGRA
    }
  }
  trayIcons[key] = nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 });
  return trayIcons[key];
}
function stateText() {
  const parts = [];
  if (liveState.them) parts.push('entrevistador');
  if (liveState.me) parts.push('micrófono');
  return parts.length ? 'Escuchando: ' + parts.join(' + ') : 'En pausa (no escucha)';
}
function updateTray() {
  if (!tray) return;
  const visible = !!(win && win.isVisible() && !win.isMinimized());
  const live = liveState.them || liveState.me;
  tray.setImage(trayIcon(live ? 'live' : 'idle', !visible));
  tray.setToolTip('meeting-AIsist · ' + stateText() + (visible ? '' : '\nVentana oculta — ' + MOD + '+Shift+Space o clic aquí'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'meeting-AIsist · ' + stateText(), enabled: false },
    { type: 'separator' },
    { label: visible ? 'Ocultar asistente' : 'Mostrar asistente', accelerator: 'CommandOrControl+Shift+Space', click: toggleVisible },
    { label: 'Paso del ratón (click-through)', type: 'checkbox', checked: clickThrough,
      accelerator: 'CommandOrControl+Shift+M', click: (item) => setClickThrough(item.checked) },
    { type: 'separator' },
    { label: 'Buscar actualizaciones (v' + APP_VERSION + ')', click: () => runUpdateCheck('manual') },
    { label: 'Salir', accelerator: 'CommandOrControl+Shift+Q', click: () => app.quit() },
  ]));
}

// --- update check: once a day against the GitHub repo (see updateCheck.js) ---
// Repo overridable with UPDATE_REPO=owner/name in claves.env / .env.
function updateStateFile() { return path.join(app.getPath('userData'), 'update-check.json'); }
function readUpdateState() {
  try { return JSON.parse(fs.readFileSync(updateStateFile(), 'utf8')) || {}; } catch (_) { return {}; }
}
function writeUpdateState(st) {
  try { fs.writeFileSync(updateStateFile(), JSON.stringify(st, null, 2)); } catch (e) { console.log('[update]', e.message); }
}
// Packaged builds update in place: Windows replaces resources\app
// (selfUpdate.js); Mac downloads the code next to userData and boot.js loads
// it (overlayUpdate.js), so the signed .app is never touched.
function canSelfUpdate() { return app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin'); }
function updateLogFile() { return path.join(app.getPath('userData'), 'update.log'); }
const APPLY_RETRY_MS = 6 * 60 * 60 * 1000;

// Downloads the update and restarts the app on the new version.
async function applyUpdate(u) {
  writeUpdateState({
    ...readUpdateState(),
    applying: { to: u.version, from: APP_VERSION, at: Date.now() },
    updateNotes: u.notes || '',
  });
  if (process.platform === 'darwin') {
    await overlayUpdate.install({
      url: u.appZip,
      version: u.version,
      baseDir: path.join(app.getPath('userData'), overlayUpdate.DIR_NAME),
    });
    console.log('[update] v' + u.version + ' descargada: la app se reinicia');
    app.relaunch({ args: process.argv.slice(1).filter((a) => !String(a).startsWith('--updated-from=')).concat('--updated-from=' + APP_VERSION) });
    app.quit();
    setTimeout(() => app.exit(0), 4000);
    return;
  }
  await selfUpdate.prepare({
    url: u.appZip,
    version: u.version,
    fromVersion: APP_VERSION,
    appDir: app.getAppPath(),
    exePath: process.execPath,
    logFile: updateLogFile(),
  });
  console.log('[update] aplicando v' + u.version + ': la app se reinicia');
  app.quit();
  setTimeout(() => app.exit(0), 4000); // in case something keeps the app alive
}

// Dialog text: what changed first, then what will happen.
function updateDetail(u, tail) {
  const notes = u.notes ? 'Novedades:\n' + u.notes + '\n\n' : '';
  return notes + tail;
}

let updateBusy = false;
// mode: 'startup' (on launch, always checks), 'auto' (hourly, once a day),
//       'manual' (tray, always checks). All of them show what changed and ask.
async function runUpdateCheck(mode) {
  if (updateBusy) return;
  const manual = mode === 'manual';
  const startup = mode === 'startup';
  // Dev runs (npm start) only check when asked from the tray.
  if (!manual && !app.isPackaged) return;
  updateBusy = true;
  try {
    const r = await updateCheck.check({
      current: APP_VERSION,
      state: readUpdateState(),
      force: manual || startup,
      repo: process.env.UPDATE_REPO || updateCheck.DEFAULT_REPO,
    });
    if (r.checked) writeUpdateState({ ...readUpdateState(), lastCheck: r.state.lastCheck });
    if (r.checked) console.log('[update] actual', APP_VERSION, '| nueva:', r.update ? r.update.version : 'no');
    if (!r.update) {
      if (manual) await dialog.showMessageBox({ type: 'info', title: 'meeting-AIsist', message: 'Tienes la última versión (v' + APP_VERSION + ').' });
      return;
    }
    const u = r.update;
    // "Omitir esta versión" also silences the check on launch (only the tray asks again).
    if (startup && readUpdateState().skipped === u.version) return;

    // In-place update. A recent failed attempt at this same version is not
    // retried automatically (avoids a restart loop); the tray can still force it.
    const st = readUpdateState();
    const failedRecently = st.applying && st.applying.to === u.version && Date.now() - st.applying.at < APPLY_RETRY_MS;
    if (u.appZip && canSelfUpdate() && (!failedRecently || manual)) {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        title: 'Actualización disponible',
        message: 'Hay una nueva versión de meeting-AIsist: v' + u.version + ' (tienes v' + APP_VERSION + ').',
        detail: updateDetail(u, 'Se actualiza sola en unos segundos, sin instalador ni permisos nuevos, y se vuelve a abrir.'),
        buttons: ['Actualizar ahora', 'Más tarde', 'Omitir esta versión'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 2) writeUpdateState({ ...readUpdateState(), skipped: u.version });
      if (response !== 0) return;
      try {
        await applyUpdate(u);
        return;
      } catch (e) {
        console.log('[update] no se pudo actualizar en el lugar:', e.message);
        if (!e.needsInstaller) writeUpdateState({ ...readUpdateState(), applying: { to: u.version, at: Date.now(), error: e.message } });
        // fall through: offer the installer download
      }
    }

    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'Actualización disponible',
      message: 'Hay una nueva versión de meeting-AIsist: v' + u.version + ' (tienes v' + APP_VERSION + ').',
      detail: updateDetail(u, 'Esta versión necesita el instalador completo.'),
      buttons: ['Descargar', 'Más tarde', 'Omitir esta versión'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) shell.openExternal(u.url);
    if (response === 2) writeUpdateState({ ...readUpdateState(), skipped: u.version });
  } catch (e) {
    console.log('[update] error:', e.message);
    if (manual) dialog.showMessageBox({ type: 'warning', title: 'meeting-AIsist', message: 'No se pudo buscar actualizaciones.', detail: e.message });
  } finally {
    updateBusy = false;
  }
}

// After an update (in place or with the installer): say which version is now running.
function announceUpdate() {
  const st = readUpdateState();
  const cur = APP_VERSION;
  const from = selfUpdate.updatedFrom() || st.lastRunVersion;
  const next = { ...st, lastRunVersion: cur };
  const notes = st.applying && st.applying.to === cur ? st.updateNotes : '';
  if (st.applying && st.applying.to === cur) { delete next.applying; delete next.updateNotes; }
  else if (st.applying && selfUpdate.updatedFrom() == null && !st.applying.error) {
    console.log('[update] la actualización a v' + st.applying.to + ' no se aplicó; ver', updateLogFile());
  }
  writeUpdateState(next);
  if (!from || updateCheck.compareVersions(cur, from) <= 0) return;
  console.log('[update] actualizado de v' + from + ' a v' + cur);
  dialog.showMessageBox({
    type: 'info',
    title: 'meeting-AIsist actualizado',
    message: 'meeting-AIsist se actualizó a la versión v' + cur + '.',
    detail: 'Versión anterior: v' + from + (notes ? '\n\nNovedades:\n' + notes : ''),
    buttons: ['OK'],
  }).catch(() => {});
}
const updateTrayMenu = updateTray;
function createTray() {
  try {
    tray = new Tray(trayIcon('idle', false));
    tray.on('click', toggleVisible);
    updateTray();
  } catch (e) { console.log('[tray] error', e.message); }
}
// Hide silently (no tray balloon); the tray dot and Ctrl+Shift+Space bring it back.
function hideWindow() {
  if (!win) return;
  win.hide();
  updateTray();
}

// System-audio loopback: when the renderer calls getDisplayMedia, grant a screen
// source for video (required by the API) plus 'loopback' audio. Windows: WASAPI
// loopback. macOS 14.2+: CoreAudio tap (Electron 39+), which needs the
// NSAudioCaptureUsageDescription Info.plist key and the "System Audio Recording"
// permission; without it the track arrives already 'ended' (no JS error).
function installLoopbackHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
        callback({ video: sources[0], audio: 'loopback' });
      }).catch(() => callback({}));
    },
    { useSystemPicker: false }
  );
}

app.whenReady().then(() => {
  if (IS_MAC) {
    try {
      const { systemPreferences } = require('electron');
      console.log('[mac] screen:', systemPreferences.getMediaAccessStatus('screen'),
        '| mic:', systemPreferences.getMediaAccessStatus('microphone'));
    } catch (_) {}
  }
  loadContext();
  loadMemory();
  installLoopbackHandler();
  createWindow();

  // Probe the gateway and print available models to the console (dev aid).
  llm.probe().then((info) => {
    console.log('[iamiko] base:', llm.cfg().baseUrl, '| key:', llm.cfg().hasKey ? 'set' : 'MISSING');
    if (info && info.models) console.log('[iamiko] models:', info.models.join(', '));
    if (info && info.error) console.log('[iamiko] probe error:', info.error);
  });

  registerShortcut('CommandOrControl+Shift+Space', toggleVisible);
  registerShortcut('CommandOrControl+Shift+M', () => setClickThrough(!clickThrough));
  registerShortcut('CommandOrControl+Shift+Q', () => app.quit());
  registerShortcut('CommandOrControl+Shift+X', () => { if (win) win.webContents.send('shortcut', 'screenshot'); });
  createTray();

  // Say so if this launch is a freshly updated version.
  announceUpdate();
  // On launch: check right away and, if there is a newer release, show what
  // changed and offer to update in place. Then re-evaluated every hour (the
  // app often stays open for days; isDue() keeps that to once per 24 h).
  setTimeout(() => runUpdateCheck('startup'), 1500);
  setInterval(() => runUpdateCheck('auto'), 60 * 60 * 1000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', () => globalShortcut.unregisterAll());

// --- IPC ---
// ⚙ Configuración > Claves de acceso: copy the chosen file to
// Documents/meeting-AIsist/claves.env, apply it and reload the window so every
// connection picks up the new keys.
const REQUIRED_KEYS = ['IAMIKO_TOKEN', 'STT_TOKEN'];
function keysInfo() {
  return { path: keysFile(), present: fs.existsSync(keysFile()), missing: REQUIRED_KEYS.filter((k) => !process.env[k]) };
}
ipcMain.handle('keys-info', () => keysInfo());
ipcMain.handle('import-keys', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Elige el archivo de claves de meeting-AIsist',
    properties: ['openFile', 'showHiddenFiles'],
    filters: [{ name: 'Claves', extensions: ['env', 'txt'] }, { name: 'Todos los archivos', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return Object.assign({ ok: false, canceled: true }, keysInfo());
  let text;
  try { text = fs.readFileSync(r.filePaths[0], 'utf8'); } catch (e) { return Object.assign({ ok: false, error: e.message }, keysInfo()); }
  const found = parseEnv(text);
  if (!REQUIRED_KEYS.some((k) => found[k])) {
    return Object.assign({ ok: false, error: 'el archivo no trae IAMIKO_TOKEN ni STT_TOKEN' }, keysInfo());
  }
  try {
    fs.mkdirSync(path.dirname(keysFile()), { recursive: true });
    fs.writeFileSync(keysFile(), text, 'utf8');
  } catch (e) { return Object.assign({ ok: false, error: e.message }, keysInfo()); }
  loadEnvFile(keysFile(), true);
  applyServiceKeys();
  setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 600);
  return Object.assign({ ok: true }, keysInfo());
});

// --- account: «Iniciar sesión» on the website assigns license + keys ---
let pendingLogin = null;
function accountInfo() {
  return { account: context.account, license: !!context.license, keys: keysInfo() };
}
ipcMain.handle('account-info', () => accountInfo());
ipcMain.handle('account-login', async () => {
  if (pendingLogin) pendingLogin.cancel();
  const login = desktopAuth.startLogin({ openExternal: (url) => shell.openExternal(url) });
  pendingLogin = login;
  let data;
  try {
    data = await login.promise;
  } catch (err) {
    return Object.assign({ ok: false, error: String(err && err.message || err) }, accountInfo());
  } finally {
    if (pendingLogin === login) pendingLogin = null;
  }
  const env = data.env && typeof data.env === 'object' ? data.env : {};
  const hasKeys = Object.keys(env).length > 0;
  if (hasKeys) {
    try {
      fs.mkdirSync(path.dirname(keysFile()), { recursive: true });
      fs.writeFileSync(keysFile(), desktopAuth.envFileText(env, data.email), 'utf8');
      loadEnvFile(keysFile(), true);
      applyServiceKeys();
    } catch (err) {
      return Object.assign({ ok: false, error: 'no se pudieron guardar las claves: ' + err.message }, accountInfo());
    }
  }
  context.account = String(data.email || '');
  context.license = sessionUpload.normalizeLicense(data.license_key);
  saveContextToDisk();
  if (win && !win.isDestroyed()) win.focus();
  if (hasKeys) setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 1200);
  return Object.assign({ ok: true, plan: data.plan || '', keysDenied: !!data.keys_denied, reloading: hasKeys }, accountInfo());
});
ipcMain.handle('account-cancel', () => { if (pendingLogin) pendingLogin.cancel(); return true; });
// «Cerrar sesión»: forget the account, its license and the keys it assigned.
ipcMain.handle('account-logout', () => {
  let keys = {};
  try { keys = parseEnv(fs.readFileSync(keysFile(), 'utf8')); } catch (_) {}
  try { fs.rmSync(keysFile(), { force: true }); } catch (_) {}
  for (const k of Object.keys(keys)) delete process.env[k];
  loadEnv(); // the bundled .env (developer builds) still applies
  context.account = '';
  context.license = '';
  saveContextToDisk();
  setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 900);
  return accountInfo();
});

ipcMain.handle('config', () => {
  const c = llm.cfg();
  const s = llm.getServices();
  return {
    callLang,
    hasKey: c.hasKey,
    chatModel: c.chatModel,
    sttLang: c.sttLang,
    sttUrl: c.sttUrl,
    sttKey: c.sttKey,
    sttModel: c.sttModel,
    // Deepgram directly: chosen in Servicios, or STT backup when the voice
    // gateway is down.
    dgKey: process.env.DEEPGRAM_API_KEY || '',
    services: s,
    // Other Deepgram-compatible STT (Servicios > personalizado).
    customSttKey: process.env.STT_API_KEY || '',
    // Which service keys exist (values are not shown in the form).
    serviceKeys: Object.fromEntries(SERVICE_KEYS.map((k) => [k, !!process.env[k]])),
    serviceKeysPath: serviceKeysFile(),
  };
});

// Call language switched by hand in the live view (Spanish <-> English).
ipcMain.handle('set-call-lang', (_e, lang) => {
  callLang = llm.normalizeCallLang(lang);
  return { lang: callLang, sttLang: llm.sttLangFor({ callLang }) };
});

// Live interview answers come from the voice gateway on the STT socket; the
// renderer sends this Configure (rules + CV/JD) when the connection opens.
ipcMain.handle('gateway-config', (_e, resetHistory, role) => ({
  configure: llm.gatewayConfigure(llmContext(), !!resetHistory, role === 'candidate' ? 'candidate' : 'interviewer'),
  mode: context.mode,
  responseChars: llm.normalizeResponseChars(context.responseChars),
}));

// Practice mode: model answer for the current question (local LLM call).
ipcMain.handle('suggest', async (_e, transcript, id, prior) => {
  try {
    const live = {...llmContext(), prior:Array.isArray(prior) ? prior.slice(-12) : []};
    const text = await llm.suggest(transcript, live, id ? partial => {
      if (!_e.sender.isDestroyed()) _e.sender.send('answer-text', id, partial);
    } : undefined);
    return { ok: true, text, provider: live.mode === 'interview' && require('./interview').unsupported(transcript,live) ? 'local' : llm.chatProviderStatus().provider };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

ipcMain.handle('practice-question', async (_e, history) => {
  try { return { ok: true, text: await llm.practiceQuestion(history, llmContext()) }; }
  catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

ipcMain.handle('practice-evaluate', async (_e, history) => {
  try { return { ok: true, text: await llm.evaluatePractice(history, context) }; }
  catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

ipcMain.handle('tts', async (_e, text) => {
  const key = process.env.DEEPGRAM_API_KEY || '';
  if (!key) return { ok: false, error: 'falta DEEPGRAM_API_KEY' };
  const model = process.env.DEEPGRAM_TTS_MODEL || 'aura-2-olivia-es';
  try {
    const url = `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(model)}&encoding=mp3`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: String(text || '').slice(0, 1800) }),
    });
    if (!r.ok) throw new Error(`Deepgram TTS -> ${r.status}: ${(await r.text()).slice(0, 160)}`);
    return { ok: true, audio: Array.from(new Uint8Array(await r.arrayBuffer())), model };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// Session log: one folder per session, <inicio>[_<título>]/transcripcion.md
// (+ resumen/pendientes/ideas/próximos pasos once summarised, see
// sessionFiles.js). The renderer pushes a snapshot on every change; the
// transcript is rewritten in place every LOG_AUTOSAVE_MS (if changed), on
// "Limpiar" (then a new session starts) and when the app quits.
// Default: dev <project>/transcripciones; packaged Documents/meeting-AIsist/transcripciones,
// outside the app folder so rebuilding/replacing dist never deletes them.
// The user can pick another location in Configuración (context.logDir).
function defaultLogDir() {
  return app.isPackaged
    ? path.join(app.getPath('documents'), APP_NAME, 'transcripciones')
    : path.join(__dirname, '..', 'transcripciones');
}
function logRoot() { return context.logDir || defaultLogDir(); }
const LOG_AUTOSAVE_MS = 20000;
let logSession = null; // latest snapshot from the renderer
let logDir = null;     // folder of the current session (set on first write)
let logDirty = false;

function freeDir(base) {
  let dir = path.join(logRoot(), base);
  for (let n = 2; fs.existsSync(dir); n++) dir = path.join(logRoot(), `${base}_${n}`);
  return dir;
}
function ensureLogDir() {
  if (logDir && fs.existsSync(logDir)) return logDir;
  fs.mkdirSync(logRoot(), { recursive: true });
  logDir = freeDir(sessionFiles.sessionFolderName(logSession && (logSession.startedAt || logSession.endedAt)));
  fs.mkdirSync(logDir, { recursive: true });
  return logDir;
}
function writeSessionLog() {
  if (!logSession || !logDirty) return logDir;
  const md = transcriptLog.buildTranscriptLog(logSession);
  if (!md) return logDir;
  fs.writeFileSync(path.join(ensureLogDir(), sessionFiles.TRANSCRIPT_FILE), md, 'utf8');
  logDirty = false;
  return logDir;
}
// Appends the meeting title to a session folder name (once summarised).
// Keeps the live session's logDir in sync if that is the folder renamed.
function renameSessionDir(dir, startedAt, title) {
  if (!dir) return dir;
  const base = sessionFiles.sessionFolderName(startedAt, title);
  const current = path.basename(dir);
  if (current === base || new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '_\\d+$').test(current)) return dir;
  const target = freeDir(base);
  try {
    fs.renameSync(dir, target);
    if (logDir && path.resolve(logDir) === path.resolve(dir)) logDir = target;
    return target;
  } catch (err) {
    console.log('[log] rename failed', err.message);
    return dir;
  }
}
function safeWriteSessionLog() {
  try { return writeSessionLog(); } catch (err) { console.error('[log] write failed', err.message || err); return null; }
}
setInterval(safeWriteSessionLog, LOG_AUTOSAVE_MS).unref();
app.on('before-quit', safeWriteSessionLog);

ipcMain.on('update-transcript-log', (_e, session) => {
  logSession = Object.assign({}, session, { endedAt: new Date().toISOString() });
  logDirty = true;
});
// "Limpiar": write the final version and start a new session file.
ipcMain.handle('save-transcript-log', (_e, session) => {
  try {
    if (session) { logSession = Object.assign({}, session, { endedAt: new Date().toISOString() }); logDirty = true; }
    const dir = writeSessionLog();
    logSession = null; logDir = null; logDirty = false;
    return dir ? { ok: true, file: dir } : { ok: true, skipped: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// "Terminar": zip the session folder just saved and send it to the website,
// filed under the license owner's email and the session start time.
ipcMain.handle('upload-session', async (_e, dir) => {
  const license = context.license || sessionUpload.normalizeLicense(process.env.ASISTENTE_LICENCIA);
  const r = await sessionUpload.uploadSession(dir, { license, mode: context.mode, version: APP_VERSION });
  if (!r.ok && !r.skipped) console.log('[upload]', r.error);
  return r;
});

// --- screenshots: capture the screen and ask for an answer based on it ---
// Captures the display the overlay is on. The overlay itself is left out
// by content protection; when the user made it visible in captures it is
// protected just for the grab. The image is kept here (by id) so the
// renderer only sends the id back when asking for a suggestion, and saved
// as a JPEG in the session folder.
const SHOT_MAX_WIDTH = 1920;
const SHOT_KEEP = 20;
const shots = new Map(); // id -> { dataUrl, file, time }
let shotSeq = 0;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function captureScreen() {
  const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  const scale = display.scaleFactor || 1;
  let width = Math.round(display.size.width * scale);
  let height = Math.round(display.size.height * scale);
  if (width > SHOT_MAX_WIDTH) { height = Math.round(height * SHOT_MAX_WIDTH / width); width = SHOT_MAX_WIDTH; }
  const unprotect = win && context.shareInterfaceVisible;
  if (unprotect) { try { win.setContentProtection(true); } catch (_) {} await delay(150); }
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
    const source = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
    if (!source || source.thumbnail.isEmpty()) throw new Error('no se pudo capturar la pantalla (¿permiso de grabación de pantalla?)');
    return source.thumbnail;
  } finally {
    if (unprotect) applyShareVisibility();
  }
}

ipcMain.handle('screenshot-capture', async () => {
  try {
    const image = await captureScreen();
    const jpeg = image.toJPEG(82);
    const time = new Date();
    const id = 'shot-' + (++shotSeq);
    let file = '';
    try {
      const pad = (n) => String(n).padStart(2, '0');
      const base = `captura_${pad(time.getHours())}-${pad(time.getMinutes())}-${pad(time.getSeconds())}`;
      const dir = ensureLogDir();
      file = path.join(dir, base + '.jpg');
      for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base}_${n}.jpg`);
      fs.writeFileSync(file, jpeg);
    } catch (err) { console.log('[shot] save failed', err.message); file = ''; }
    const dataUrl = 'data:image/jpeg;base64,' + jpeg.toString('base64');
    shots.set(id, { dataUrl, file, time });
    while (shots.size > SHOT_KEEP) shots.delete(shots.keys().next().value);
    const size = image.getSize();
    return { ok: true, id, dataUrl, file, width: size.width, height: size.height, time: time.toISOString() };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// Streams the answer back with 'screenshot-delta' events; resolves with the full text.
ipcMain.handle('screenshot-suggest', async (e, id, opts, reqId) => {
  const shot = shots.get(String(id || ''));
  if (!shot) return { ok: false, error: 'la captura ya no está disponible; toma otra' };
  const key = String(reqId || id);
  try {
    const text = await llm.suggestFromScreenshot(shot.dataUrl, opts || {}, llmContext(), (partial) => {
      if (!e.sender.isDestroyed()) e.sender.send('screenshot-delta', key, partial);
    });
    if (text.length < 3) console.warn('[shot] respuesta vacía del modelo:', JSON.stringify(text));
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// --- meeting mode: summary + memory ---
ipcMain.handle('set-mode', (_e, mode) => {
  context.mode = llm.normalizeMode(mode);
  saveContextToDisk();
  return context.mode;
});

ipcMain.handle('get-memory', () => memory);

// Summarises a transcript, stores it in the memory (re-summarising the same
// session replaces its previous version) and writes the summary files into
// the session folder, renamed to include the title. getDir() returns the
// folder once the summary is known (null: memory only).
// mode: 'meeting' | 'class' (anything else counts as a meeting).
async function summarizeSession(transcript, startedAt, endedAt, getDir, mode) {
  const kind = llm.normalizeMode(mode) === 'class' ? 'class' : 'meeting';
  const meetingId = meetingMemory.meetingIdFor(startedAt);
  const raw = await llm.summarizeMeeting(transcript, llmContext(meetingId, kind));
  const parsed = meetingMemory.parseSummaryJson(raw);
  if (!parsed) return { ok: false, error: 'el modelo no devolvió un resumen válido', raw: raw.slice(0, 2000) };
  let dir = getDir();
  if (dir) dir = renameSessionDir(dir, startedAt, meetingMemory.normalizeSummary(parsed).title);
  const result = meetingMemory.applySummary(memory, parsed, { meetingId, startedAt, endedAt, folder: dir || '', kind });
  memory = result.memory;
  saveMemoryToDisk();
  if (dir) {
    const files = sessionFiles.meetingFiles(result.meeting, result.newItems, result.resolvedItems, meetingMemory.openItems(memory, meetingId, kind));
    try {
      for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content, 'utf8');
    } catch (err) { console.error('[log] summary files failed', err.message || err); }
  }
  return { ok: true, meeting: result.meeting, newItems: result.newItems, resolvedItems: result.resolvedItems, memory, folder: dir || '' };
}

// The live conversation.
ipcMain.handle('meeting-summarize', async (_e, session) => {
  try {
    const snap = session || logSession;
    if (!snap || !Array.isArray(snap.transcript) || !snap.transcript.length) return { ok: false, error: 'no hay conversación para resumir' };
    const endedAt = new Date().toISOString();
    const mode = llm.isMeetingLike(snap.mode) ? snap.mode : context.mode;
    return await summarizeSession(snap.transcript, snap.startedAt, endedAt, () => {
      logSession = Object.assign({}, snap, { endedAt });
      logDirty = true;
      return safeWriteSessionLog();
    }, mode);
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// --- history: browse saved sessions (transcripciones/) ---
ipcMain.handle('history-list', (_e, query) => {
  try { return { ok: true, sessions: history.listSessions(logRoot(), query), current: logDir ? path.basename(logDir) : '' }; }
  catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

ipcMain.handle('history-read', (_e, id) => {
  const s = history.readSession(logRoot(), id);
  return s ? { ok: true, info: s.info, files: s.files } : { ok: false, error: 'sesión no encontrada' };
});

// Summarise a saved session (e.g. one closed without summary). Old flat logs
// are first moved into their own folder.
ipcMain.handle('history-summarize', async (_e, id) => {
  try {
    if (!history.resolveSession(logRoot(), id)) return { ok: false, error: 'sesión no encontrada' };
    const started = history.stampDate(String(id));
    const dir = history.migrateFlatLog(logRoot(), id);
    const md = fs.readFileSync(path.join(dir, sessionFiles.TRANSCRIPT_FILE), 'utf8');
    const { transcript, mode } = transcriptLog.parseTranscriptLog(md, started);
    if (!transcript.length) return { ok: false, error: 'la sesión no tiene transcripción' };
    const startedAt = started.toISOString();
    const endedAt = transcript[transcript.length - 1].time || startedAt;
    const r = await summarizeSession(transcript, startedAt, endedAt, () => dir, mode);
    if (r.ok) r.id = path.basename(r.folder || dir);
    return r;
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// Export a saved session (summary, ideas, tasks, examples, transcript…) to
// Word (.docx) or PDF; the user picks where in a save dialog.
const KIND_LABEL = { interview: 'Entrevista', meeting: 'Reunión', class: 'Clase' };
async function htmlToPdf(html) {
  const tmp = path.join(app.getPath('temp'), `parakeet-export-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  const pdfWin = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
  try {
    await pdfWin.loadFile(tmp);
    return await pdfWin.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally {
    pdfWin.destroy();
    fs.rm(tmp, { force: true }, () => {});
  }
}
ipcMain.handle('history-export', async (_e, id, format) => {
  try {
    const fmt = format === 'pdf' ? 'pdf' : 'docx';
    const s = history.readSession(logRoot(), id);
    if (!s) return { ok: false, error: 'sesión no encontrada' };
    if (!Object.values(s.files).some((t) => String(t || '').trim())) return { ok: false, error: 'la sesión está vacía' };
    const kindLabel = KIND_LABEL[s.info.mode] || 'Conversación';
    const d = new Date(s.info.startedAt);
    const subtitle = kindLabel + (Number.isNaN(d.getTime()) ? '' : ' · ' + d.toLocaleString('es-CL', { dateStyle: 'full', timeStyle: 'short' }));
    const pick = await dialog.showSaveDialog(win, {
      title: fmt === 'pdf' ? 'Exportar a PDF' : 'Exportar a Word',
      defaultPath: path.join(app.getPath('documents'), exportDoc.exportFileName(s.info.startedAt, kindLabel, s.info.title, fmt)),
      filters: fmt === 'pdf' ? [{ name: 'PDF', extensions: ['pdf'] }] : [{ name: 'Documento de Word', extensions: ['docx'] }],
    });
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
    const data = fmt === 'pdf'
      ? await htmlToPdf(exportDoc.sessionHtml(s.info.title, subtitle, s.files))
      : exportDoc.sessionDocx(s.info.title, subtitle, s.files);
    fs.writeFileSync(pick.filePath, data);
    shell.showItemInFolder(pick.filePath);
    return { ok: true, file: pick.filePath };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// Opens a session folder (or the transcripciones root) in the file explorer.
// Only paths inside the transcripts root (or the current session's folder,
// which may still be in a previous root after the user changed it) are allowed.
ipcMain.handle('open-folder', async (_e, folder) => {
  const rootDir = path.resolve(logRoot());
  let target = path.resolve(String(folder || rootDir));
  const inRoot = target === rootDir || target.startsWith(rootDir + path.sep);
  const isCurrent = logDir && target === path.resolve(logDir);
  if (!inRoot && !isCurrent) return { ok: false, error: 'ruta no permitida' };
  if (!fs.existsSync(target)) target = rootDir;
  fs.mkdirSync(target, { recursive: true });
  const err = await shell.openPath(target);
  return err ? { ok: false, error: err } : { ok: true };
});

ipcMain.handle('memory-initiatives', async () => {
  try { return { ok: true, text: await llm.proposeInitiatives(llmContext()) }; }
  catch (err) { return { ok: false, error: String(err && err.message || err) }; }
});

ipcMain.handle('memory-set-item', (_e, id, done) => {
  memory = meetingMemory.setItemDone(memory, String(id || ''), !!done);
  saveMemoryToDisk();
  return memory;
});
ipcMain.handle('memory-remove-item', (_e, id) => {
  memory = meetingMemory.removeItem(memory, String(id || ''));
  saveMemoryToDisk();
  return memory;
});
ipcMain.handle('memory-remove-meeting', (_e, id) => {
  memory = meetingMemory.removeMeeting(memory, String(id || ''));
  saveMemoryToDisk();
  return memory;
});

ipcMain.handle('get-context', () => {
  if (reloadContextIfEdited()) { applyTransparency(); applyShareVisibility(); }
  return context;
});
ipcMain.handle('conf-info', () => ({ path: confFile(), warnings: confWarnings }));
ipcMain.handle('conf-reveal', () => {
  if (!fs.existsSync(confFile())) saveContextToDisk();
  shell.showItemInFolder(confFile());
  return true;
});
ipcMain.handle('save-context', (_e, data) => {
  context = {
    mode: context.mode,
    meetingContext: llm.normalizeMeetingContext(data && data.meetingContext),
    meetingDocuments: llm.normalizeMeetingDocuments(data && data.meetingDocuments),
    userName: llm.normalizeUserName(data && data.userName),
    // Set by «Iniciar sesión» / asistente.conf, not by this form.
    license: context.license,
    account: context.account,
    cv: String(data && data.cv || ''),
    jd: String(data && data.jd || ''),
    // Not in the settings form: kept as asistente.conf has it.
    myAnswers: data && typeof data.myAnswers === 'string' ? llm.normalizeMyAnswers(data.myAnswers) : context.myAnswers,
    responseChars: llm.normalizeResponseChars(data && data.responseChars),
    responseFormat: llm.normalizeResponseFormat(data && data.responseFormat),
    responseTone: llm.normalizeResponseTone(data && data.responseTone),
    responseStar: data && data.responseStar === true,
    responseFiller: data && data.responseFiller === true,
    responseInstructions: llm.normalizeResponseInstructions(data && data.responseInstructions),
    meetingInstructions: llm.normalizeResponseInstructions(data && data.meetingInstructions),
    classInstructions: llm.normalizeResponseInstructions(data && data.classInstructions),
    shareInterfaceVisible: data && data.shareInterfaceVisible === true,
    // Applied immediately by their own controls; keep them as they are.
    transparency: context.transparency,
    logDir: context.logDir,
    services: llm.setServices(data && data.services ? data.services : context.services),
  };
  let keysError = '';
  try { saveServiceKeys(data && data.serviceKeys); } catch (e) { keysError = e.message; }
  saveContextToDisk();
  applyShareVisibility();
  return {
    ok: true,
    cvLen: context.cv.length,
    jdLen: context.jd.length,
    documentCount: context.meetingDocuments.length,
    responseChars: context.responseChars,
    responseFormat: context.responseFormat,
    responseTone: context.responseTone,
    responseStar: context.responseStar,
    responseFiller: context.responseFiller,
    shareInterfaceVisible: context.shareInterfaceVisible,
    services: context.services,
    keysError,
  };
});

ipcMain.on('set-click-through', (_e, on) => setClickThrough(on));

// Window transparency (0–90 %), applied live while the slider moves.
ipcMain.handle('set-transparency', (_e, value) => {
  context.transparency = normalizeTransparency(value);
  applyTransparency();
  saveContextToDisk();
  return context.transparency;
});

// Transcripts folder. The chosen folder gets a "transcripciones" subfolder
// (unless it already is one). The session in progress keeps writing where it
// started; new sessions and the history use the new location.
function logDirInfo() { return { path: logRoot(), custom: !!context.logDir }; }
ipcMain.handle('log-dir-info', () => logDirInfo());
ipcMain.handle('pick-log-dir', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Elige dónde guardar la carpeta de transcripciones',
    defaultPath: path.dirname(logRoot()),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return Object.assign({ ok: false, canceled: true }, logDirInfo());
  const chosen = r.filePaths[0];
  const dir = path.basename(chosen).toLowerCase() === 'transcripciones' ? chosen : path.join(chosen, 'transcripciones');
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); }
  catch (e) { return Object.assign({ ok: false, error: 'No se puede escribir en esa carpeta: ' + e.message }, logDirInfo()); }
  context.logDir = path.resolve(dir) === path.resolve(defaultLogDir()) ? '' : dir;
  saveContextToDisk();
  return Object.assign({ ok: true }, logDirInfo());
});
ipcMain.handle('reset-log-dir', () => {
  context.logDir = '';
  saveContextToDisk();
  return Object.assign({ ok: true }, logDirInfo());
});

// Window drag done by hand instead of -webkit-app-region: drag. The OS move
// loop (WM_SYSCOMMAND/SC_MOVE) can draw a drag outline / flash a white frame
// that screen-share captures even with content protection on; moving with
// setBounds never enters that loop, so nothing leaks while hidden.
// The same path resizes: `edge` ('n','s','e','w','ne','nw','se','sw') comes from
// the renderer's edge hit-test, since a transparent frameless window has no
// reliable native resize border on Windows and overlay panels cover the page.
let dragState = null;
ipcMain.on('drag-start', (_e, edge) => {
  if (!win) return;
  const c = screen.getCursorScreenPoint();
  const b = win.getBounds();
  const e = typeof edge === 'string' && /^(n|s|e|w|ne|nw|se|sw)$/.test(edge) ? edge : '';
  dragState = { dx: c.x - b.x, dy: c.y - b.y, width: b.width, height: b.height, edge: e, start: c, bounds: b };
});
ipcMain.on('drag-move', () => {
  if (!win || !dragState) return;
  const c = screen.getCursorScreenPoint();
  if (dragState.edge) {
    const { edge, start, bounds: b } = dragState;
    const [minW, minH] = win.getMinimumSize();
    const ddx = c.x - start.x, ddy = c.y - start.y;
    let { x, y, width, height } = b;
    if (edge.includes('e')) width = Math.max(minW, b.width + ddx);
    if (edge.includes('s')) height = Math.max(minH, b.height + ddy);
    if (edge.includes('w')) { width = Math.max(minW, b.width - ddx); x = b.x + b.width - width; }
    if (edge.includes('n')) { height = Math.max(minH, b.height - ddy); y = b.y + b.height - height; }
    win.setBounds({ x, y, width, height }, false);
    return;
  }
  // setBounds with the fixed size: setPosition alone can grow the window across mixed-DPI monitors.
  win.setBounds({ x: c.x - dragState.dx, y: c.y - dragState.dy, width: dragState.width, height: dragState.height }, false);
});
ipcMain.on('drag-end', () => { dragState = null; });

// Compact bar (toolbar + live strip) <-> expanded (transcript + answer panes).
// Keeps x/y/width; remembers the expanded height the user dragged to.
ipcMain.on('set-layout', (_e, mode, compactHeight) => {
  if (!win || interviewBounds) return; // practice mode owns the bounds
  const b = win.getBounds();
  if (layout === 'expanded') expandedHeight = Math.max(320, b.height);
  layout = mode === 'expanded' ? 'expanded' : 'compact';
  const wa = screen.getDisplayMatching(b).workArea;
  const height = layout === 'compact'
    ? Math.max(60, Math.round(compactHeight || COMPACT_HEIGHT))
    : Math.max(320, Math.min(expandedHeight, wa.y + wa.height - b.y - 8));
  win.setBounds({ x: b.x, y: b.y, width: b.width, height }, false);
});

// Answer / clear shortcuts are global only while the interviewer is being
// heard, so they don't steal Ctrl+Shift+Enter / Backspace from other apps.
const LIVE_SHORTCUTS = { 'CommandOrControl+Shift+Enter': 'answer', 'CommandOrControl+Shift+Backspace': 'clear', 'CommandOrControl+Shift+L': 'lang' };
let liveShortcuts = false;
ipcMain.on('set-live-shortcuts', (_e, on) => {
  if (!!on === liveShortcuts) return;
  liveShortcuts = !!on;
  for (const [accel, name] of Object.entries(LIVE_SHORTCUTS)) {
    if (liveShortcuts) registerShortcut(accel, () => { if (win) win.webContents.send('shortcut', name); });
    else { try { globalShortcut.unregister(accel); } catch (_) {} }
  }
});

ipcMain.on('set-practice-mode', (_e, on) => {
  if (!win) return;
  if (on) {
    if (!interviewBounds) interviewBounds = win.getBounds();
    // Fit inside the visible work area (taskbar excluded, DPI-scaled), or the bottom gets cut off.
    const wa = screen.getDisplayMatching(win.getBounds()).workArea;
    const w = Math.min(760, wa.width - 16);
    const h = Math.min(760, wa.height - 16);
    win.setBounds({
      x: Math.round(wa.x + (wa.width - w) / 2),
      y: Math.round(wa.y + (wa.height - h) / 2),
      width: w,
      height: h,
    }, true);
    return;
  }
  if (interviewBounds) {
    win.setBounds(interviewBounds, true);
    interviewBounds = null;
  }
});

// No taskbar entry (skipTaskbar), so "minimize" hides; bring back with
// Ctrl+Shift+Space or the tray icon.
ipcMain.on('minimize', hideWindow);

// Which sources are live (tray colour + tooltip).
ipcMain.on('set-live-state', (_e, st) => {
  liveState = { them: !!(st && st.them), me: !!(st && st.me) };
  updateTray();
});

ipcMain.on('quit', () => app.quit());

// Quick toggle: make the overlay visible to screenshots / screen sharing
// (same setting as "Mostrar el asistente al compartir pantalla").
ipcMain.handle('set-capture-visible', (_e, on) => {
  context.shareInterfaceVisible = on === true;
  saveContextToDisk();
  applyShareVisibility();
  return context.shareInterfaceVisible;
});

