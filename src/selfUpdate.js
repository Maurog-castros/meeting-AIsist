'use strict';
// In-place update for the packaged Windows app, without running an installer.
//
// The app is packaged with asar off, so everything that changes between
// releases lives in resources\app (package.json + src/). Each release carries
// meeting-AIsist-win-app.zip with exactly that folder. Flow:
//   1. download the zip and extract it to a temp folder
//   2. validate it (version, entry point, same Electron major as this runtime)
//   3. write a small PowerShell script and start it detached
//   4. the app quits; the script waits for this PID to exit, backs up
//      resources\app to resources\app.bak, mirrors the new files in
//      (keeping .env / claves.env / asistente.conf), and relaunches the app
//      with --updated-from=<old version>. On failure it restores the backup.
// An Electron major bump cannot be done this way: validate() refuses it and
// the caller falls back to opening the installer download.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const KEEP_FILES = ['.env', 'claves.env', 'asistente.conf'];

function psQuote(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

function majorOf(v) {
  const m = String(v || '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

// Checks the extracted folder. -> null if fine, else a reason string.
function validate(stagedDir, expectedVersion, electronVersion) {
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(path.join(stagedDir, 'package.json'), 'utf8')); } catch (_) {
    return 'el paquete no trae package.json';
  }
  if (String(pkg.version) !== String(expectedVersion)) return `versión del paquete ${pkg.version} ≠ ${expectedVersion}`;
  const main = pkg.main || 'index.js';
  if (!fs.existsSync(path.join(stagedDir, main))) return 'falta ' + main;
  const want = majorOf((pkg.devDependencies || {}).electron || (pkg.dependencies || {}).electron);
  const have = majorOf(electronVersion);
  if (want != null && have != null && want !== have) return `requiere Electron ${want} (instalado ${have}): usa el instalador`;
  return null;
}

// The PowerShell script that swaps the files once the app has exited.
function buildScript({ pid, stagedDir, appDir, exePath, fromVersion, logFile, workDir }) {
  const bak = appDir + '.bak';
  const xf = KEEP_FILES.map(psQuote).join(' ');
  const rc = '/R:5 /W:1 /NFL /NDL /NJH /NJS /NP';
  return [
    "$ErrorActionPreference = 'Continue'",
    `$log = ${psQuote(logFile)}`,
    "function L($m) { try { Add-Content -LiteralPath $log -Value ('[' + (Get-Date -Format s) + '] ' + $m) } catch {} }",
    `$src = ${psQuote(stagedDir)}; $dst = ${psQuote(appDir)}; $bak = ${psQuote(bak)}; $exe = ${psQuote(exePath)}`,
    `L 'esperando que cierre el proceso ${Number(pid)}'`,
    `try { Wait-Process -Id ${Number(pid)} -Timeout 60 -ErrorAction Stop } catch {}`,
    'Start-Sleep -Milliseconds 800',
    'if (Test-Path -LiteralPath $bak) { Remove-Item -LiteralPath $bak -Recurse -Force -ErrorAction SilentlyContinue }',
    `robocopy $dst $bak /E ${rc} | Out-Null`,
    `robocopy $src $dst /MIR /XF ${xf} ${rc} | Out-Null`,
    '$code = $LASTEXITCODE',
    'if ($code -ge 8) {',
    "  L ('robocopy falló (' + $code + '): se restaura la versión anterior')",
    `  robocopy $bak $dst /MIR ${rc} | Out-Null`,
    '  Start-Process -FilePath $exe',
    '  exit 1',
    '}',
    `L 'archivos reemplazados, abriendo la app'`,
    `Start-Process -FilePath $exe -ArgumentList ${psQuote('--updated-from=' + fromVersion)}`,
    `Remove-Item -LiteralPath ${psQuote(workDir)} -Recurse -Force -ErrorAction SilentlyContinue`,
    '',
  ].join('\r\n');
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 120000 }, (err, _out, stderr) => {
      if (err) reject(new Error((stderr || err.message).toString().trim().slice(0, 300)));
      else resolve();
    });
  });
}

function assertWritable(dir) {
  const probe = path.join(dir, '.update-probe-' + process.pid);
  fs.writeFileSync(probe, '');
  fs.rmSync(probe, { force: true });
}

// Downloads + validates the update and starts the swap script.
// The caller must quit the app right after this resolves.
async function prepare({ url, version, fromVersion, appDir, exePath, logFile, fetchImpl = fetch }) {
  if (process.platform !== 'win32') throw new Error('solo Windows');
  assertWritable(appDir);

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meeting-AIsist-update-'));
  const zip = path.join(workDir, 'app.zip');
  const stagedDir = path.join(workDir, 'app');

  const res = await fetchImpl(url, { headers: { 'User-Agent': 'meeting-AIsist-updater' }, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error('descarga HTTP ' + res.status);
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));

  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Expand-Archive -LiteralPath ${psQuote(zip)} -DestinationPath ${psQuote(stagedDir)} -Force`]);

  const bad = validate(stagedDir, version, process.versions.electron);
  if (bad) {
    fs.rmSync(workDir, { recursive: true, force: true });
    const e = new Error(bad);
    e.needsInstaller = true;
    throw e;
  }

  const script = path.join(workDir, 'apply-update.ps1');
  // UTF-8 with BOM so Windows PowerShell 5 reads accented paths/messages right.
  fs.writeFileSync(script, '﻿' + buildScript({ pid: process.pid, stagedDir, appDir, exePath, fromVersion, logFile, workDir }));

  await launchDetached(script);
}

// Starts the swap script so it outlives this process. If the app was started
// from a launcher that puts it in a kill-on-close job object (terminals,
// some shells), a plain detached child dies with it; a process created through
// WMI (Win32_Process.Create) is outside that job. Plain spawn is the fallback.
async function launchDetached(script) {
  const cmdLine = `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${script}"`;
  try {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${psQuote(cmdLine)} }; if ($r.ReturnValue -ne 0) { exit 1 }`]);
    return;
  } catch (e) {
    console.log('[update] WMI no disponible, se usa spawn:', e.message);
  }
  spawn('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script],
    { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// "--updated-from=0.1.2" in argv -> "0.1.2", else null.
function updatedFrom(argv = process.argv) {
  const a = (argv || []).find((x) => String(x).startsWith('--updated-from='));
  return a ? String(a).slice('--updated-from='.length) || null : null;
}

module.exports = { KEEP_FILES, validate, buildScript, prepare, updatedFrom, psQuote };
