<?php
// Public download page for the desktop app. Detects the visitor's OS (and Mac
// chip when the browser tells) and puts the right installer first; every
// installer present in /descargas is still listed below.
require dirname(__DIR__) . '/asistente-app/bootstrap.php';
require dirname(__DIR__) . '/asistente-app/ui.php';

$dir = __DIR__ . '/descargas';
$builds = [
    'win'       => ['file' => 'meeting-AIsist-Setup.exe', 'label' => 'Windows 10/11 (64 bits)', 'btn' => 'Descargar para Windows'],
    'mac-arm64' => ['file' => 'meeting-AIsist-arm64.dmg', 'label' => 'Mac con chip Apple (M1, M2, M3, M4…)', 'btn' => 'Descargar para Mac (chip Apple)'],
    'mac-x64'   => ['file' => 'meeting-AIsist-x64.dmg', 'label' => 'Mac con procesador Intel', 'btn' => 'Descargar para Mac (Intel)'],
];
$avail = [];
foreach ($builds as $k => $b) {
    $p = "$dir/{$b['file']}";
    if (is_file($p)) {
        $avail[$k] = $b + ['url' => '/descargas/' . rawurlencode($b['file']) . '?v=' . filemtime($p),
                          'mb' => max(1, (int) round(filesize($p) / 1048576))];
    }
}
?><!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Descargar · Asistente</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="<?= h(asset('/assets/app.css')) ?>">
<style>
  .dl-card { width: min(480px, 92vw); text-align: left; }
  .dl-card h1, .dl-card > p, .dl-card .brand { text-align: center; display: block; }
  .dl-main { display: flex; flex-direction: column; gap: 8px; margin-bottom: 22px; }
  .dl-main .btn { height: 48px; font-size: 15px; justify-content: center; text-decoration: none; }
  .dl-note { font-size: 13px; color: var(--muted); text-align: center; margin: 0; }
  .dl-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
  .dl-list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 2px; border-bottom: 1px solid var(--line); font-size: 14px; }
  .dl-list a { color: var(--green); font-weight: 600; text-decoration: none; white-space: nowrap; }
  .dl-list li.rec span::after { content: " · recomendado"; color: var(--green); font-weight: 600; }
  .dl-help { margin-top: 18px; font-size: 13px; color: var(--muted); line-height: 1.5; }
  .dl-help [data-os] { display: none; }
  .dl-help.os-win [data-os="win"], .dl-help.os-mac [data-os="mac"] { display: block; }
</style>
</head>
<body class="login-body">
<main class="login-card dl-card">
  <a class="brand brand-lg" href="/"><?= icon('sparkles', 22) ?><span>Asistente</span></a>
  <h1>App de escritorio</h1>
  <p class="muted" id="dl-detected">Elige el instalador para tu equipo.</p>

  <?php if (!$avail): ?>
    <div class="alert">Todavía no hay instaladores publicados.</div>
  <?php else: ?>
    <div class="dl-main" id="dl-main"></div>
    <ul class="dl-list">
      <?php foreach ($avail as $k => $b): ?>
        <li data-build="<?= h($k) ?>" data-url="<?= h($b['url']) ?>" data-btn="<?= h($b['btn']) ?>">
          <span><?= h($b['label']) ?></span>
          <a href="<?= h($b['url']) ?>" download><?= icon('download', 15) ?> <?= (int) $b['mb'] ?> MB</a>
        </li>
      <?php endforeach; ?>
    </ul>
    <div class="dl-help" id="dl-help">
      <div data-os="win">Si Windows muestra «Windows protegió su PC», pulsa <b>Más información → Ejecutar de todas formas</b>.</div>
      <div data-os="mac">Arrastra meeting-AIsist a Aplicaciones. La primera vez: Ajustes del Sistema → Privacidad y seguridad → <b>Abrir igualmente</b>.
        ¿No sabes tu chip? Menú  → Acerca de este Mac.</div>
      <p style="margin:8px 0 0">Después abre ⚙ Configuración en la app y carga tu archivo de claves.</p>
    </div>
  <?php endif; ?>
</main>
<script>
(async () => {
  const rows = [...document.querySelectorAll('.dl-list li')];
  if (!rows.length) return;
  const ua = navigator.userAgent;
  const uad = navigator.userAgentData;
  const plat = ((uad && uad.platform) || navigator.platform || '').toLowerCase();
  const mobile = /android|iphone|ipad|ipod/i.test(ua) || (uad && uad.mobile)
    || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1); // iPadOS reports "Macintosh"

  let os = null;
  if (/win/.test(plat) || /windows/i.test(ua)) os = 'win';
  else if (!mobile && (/mac/.test(plat) || /macintosh/i.test(ua))) os = 'mac';

  // Mac chip: Chromium exposes the architecture; otherwise the WebGL renderer
  // says "Apple M…"/"Apple GPU" on Apple Silicon and "Intel…" on Intel Macs.
  let arch = null;
  if (os === 'mac') {
    try {
      if (uad && uad.getHighEntropyValues) {
        const v = await uad.getHighEntropyValues(['architecture']);
        if (v.architecture) arch = v.architecture === 'arm' ? 'arm64' : 'x64';
      }
    } catch (e) {}
    if (!arch) {
      try {
        const gl = document.createElement('canvas').getContext('webgl');
        const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
        const r = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
        if (/apple (m\d|gpu)/i.test(r)) arch = 'arm64';
        else if (/intel|amd|radeon|nvidia/i.test(r)) arch = 'x64';
      } catch (e) {}
    }
  }

  const want = os === 'win' ? ['win'] : os === 'mac' ? (arch ? ['mac-' + arch] : ['mac-arm64', 'mac-x64']) : [];
  const picks = rows.filter((r) => want.includes(r.dataset.build));
  const main = document.getElementById('dl-main');
  picks.forEach((r, i) => {
    const a = document.createElement('a');
    a.className = 'btn btn-block ' + (i === 0 ? 'btn-green' : 'btn-dark');
    a.href = r.dataset.url;
    a.setAttribute('download', '');
    a.textContent = r.dataset.btn;
    main.appendChild(a);
    if (picks.length === 1) r.classList.add('rec');
  });

  const msg = document.getElementById('dl-detected');
  if (mobile) msg.textContent = 'La app es para computador (Windows o Mac). Abre esta página desde tu equipo.';
  else if (os && picks.length) msg.textContent = os === 'win' ? 'Detectamos Windows.'
    : arch ? 'Detectamos un Mac ' + (arch === 'arm64' ? 'con chip Apple.' : 'con procesador Intel.') : 'Detectamos un Mac. Elige según tu chip.';
  else if (os) msg.textContent = 'Aún no hay instalador para tu sistema. Opciones disponibles:';
  if (os) document.getElementById('dl-help').classList.add('os-' + os);
  else document.getElementById('dl-help').classList.add('os-win', 'os-mac');
})();
</script>
</body>
</html>
