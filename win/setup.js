'use strict';
// Builds the public Windows installer: dist/meeting-AIsist-Setup.exe
// Usage (repo root):  npm run setup:win
//
// Unlike dist:win, this NEVER bundles .env: the installer is meant to be
// downloaded from asistente.maurocastro.cl, so each user loads their own
// claves.env from ⚙ Configuración > Claves de acceso.
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist');
const pkg = require(path.join(ROOT, 'package.json'));

(async () => {
  const { packager } = await import('@electron/packager'); // ESM-only package
  const [appDir] = await packager({
    dir: ROOT,
    name: 'meeting-AIsist',
    executableName: 'meeting-AIsist',
    platform: 'win32',
    arch: 'x64',
    out: path.join(OUT, 'public'),
    overwrite: true,
    asar: false,
    prune: true,
    appVersion: pkg.version,
    win32metadata: { ProductName: 'meeting-AIsist', FileDescription: 'meeting-AIsist', CompanyName: 'meeting-AIsist' },
    ignore: [
      /^\/(dist|mac|win|test|transcripciones|website|node_modules)($|\/)/,
      /^\/\.(git|github)($|\/)/,
      /\.(md|log|cmd|code-workspace)$/,
      /^\/\.env(\..*)?$/,                     // keys: never in the public installer
      /^\/claves\.env$/,
      /^\/\.gitignore$/,
      /^\/asistente\.conf(\.tmp)?$/,
    ],
  });
  for (const f of ['.env', 'claves.env', 'asistente.conf']) {
    if (fs.existsSync(path.join(appDir, 'resources', 'app', f))) throw new Error(`${f} quedó dentro del paquete`);
  }
  console.log('app:', appDir);

  const builder = require('electron-builder');
  const files = await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch.x64),
    prepackaged: appDir,
    config: {
      appId: 'cl.maurocastro.meetingaisist',
      productName: 'meeting-AIsist',
      directories: { output: OUT },
      artifactName: 'meeting-AIsist-Setup.${ext}', // stable name: the website links to it
      nsis: {
        oneClick: false,
        perMachine: false,                 // installs in %LOCALAPPDATA%, no admin needed
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: 'meeting-AIsist',
        deleteAppDataOnUninstall: false,
      },
    },
  });
  for (const f of files.filter((f) => f.endsWith('.exe'))) {
    console.log('installer:', f, Math.round(fs.statSync(f).size / 1048576) + ' MB');
  }
})().catch((e) => { console.error('ERROR:', e.message || e); process.exit(1); });
