<?php
/** @var array $ctx  @var string $view */
$u = $ctx['user'];
$lic = $ctx['license'];
$isCalls = $view !== 'job';
$views = allowed_views($ctx);
$supportEmail = cfg('support_email', cfg('admin_emails', [''])[0] ?? '');
$nav = function (string $v, string $ico, string $label) use ($view, $views): string {
    if (!in_array($v, $views, true)) {
        return '';
    }
    $active = $view === $v ? ' active' : '';
    return '<a class="nav-item' . $active . '" href="/?view=' . $v . '">' . icon($ico) . '<span>' . h($label) . '</span></a>';
};
$titles = [
    'interview'  => 'Entrevistas',
    'regular'    => 'Llamadas',
    'mock'       => 'Entrevistas de práctica',
    'meeting'    => 'Reuniones',
    'class'      => 'Clases',
    'resumes'    => 'Currículums',
    'documents'  => 'Documentos',
    'job'        => 'Búsqueda de empleo',
    'transcript' => 'Transcripción',
];
?><!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="csrf" content="<?= h(csrf_token()) ?>">
<title><?= h($titles[$view] ?? 'Asistente') ?> · Asistente</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="<?= h(asset('/assets/app.css')) ?>">
<script>if (localStorage.getItem('sidebar') === 'collapsed') document.documentElement.classList.add('sb-collapsed');</script>
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <div class="sb-head">
      <a class="brand" href="/"><?= icon('sparkles', 20) ?><span>Asistente</span></a>
      <button class="icon-btn" data-sidebar-toggle title="Contraer menú" aria-label="Contraer menú"><?= icon('panel') ?></button>
    </div>

    <div class="sb-body">
      <?php if (in_array('job', $views, true)): ?>
      <div class="segmented">
        <a class="<?= $isCalls ? 'on' : '' ?>" href="/?view=interview">Llamadas</a>
        <a class="<?= !$isCalls ? 'on' : '' ?>" href="/?view=job">Búsqueda</a>
      </div>
      <?php endif; ?>

      <?php if ($isCalls): ?>
      <div class="nav-label">Sesiones</div>
      <button class="nav-item nav-create" data-open="create-modal"><span class="plus-badge"><?= icon('plus', 14) ?></span><span>Crear sesión</span></button>
      <?= $nav('interview', 'briefcase', 'Entrevista') ?>
      <?= $nav('regular', 'phone', 'Regular') ?>
      <?= $nav('mock', 'bot', 'Entrevista de práctica') ?>
      <?= $nav('meeting', 'users', 'Reunión') ?>
      <?= $nav('class', 'book', 'Clase') ?>
      <hr>
      <div class="nav-label">Tus archivos</div>
      <?= $nav('resumes', 'resume', 'Currículums') ?>
      <?= $nav('documents', 'file', 'Documentos') ?>
      <?php else: ?>
      <div class="nav-label">Empleo</div>
      <?= $nav('job', 'search', 'Ofertas') ?>
      <?php endif; ?>
    </div>

    <div class="sb-foot">
      <div class="plan-card">
        <?php if ($ctx['is_free']): ?>
          <div class="plan-top"><span class="plan-tag"><?= icon('gift', 15) ?>Gratis</span></div>
          <?php if ($ctx['left'] !== null): ?>
            <b><?= (int) $ctx['left'] ?> sesiones gratis restantes</b>
          <?php else: ?>
            <b>Plan gratuito</b>
          <?php endif; ?>
          <p><?= $ctx['kinds'] === ['meeting'] ? 'Incluye reuniones. Mejora tu plan para entrevistas, llamadas y clases.' : 'Mejora tu plan para uso completo.' ?></p>
          <a class="btn btn-dark btn-block" href="mailto:<?= h($supportEmail) ?>?subject=<?= rawurlencode('Mejorar plan Asistente') ?>">Mejorar plan</a>
        <?php else: ?>
          <div class="plan-top"><span class="plan-tag plan-tag-pro"><?= icon('crown', 15) ?><?= h($lic['plan_name']) ?></span></div>
          <b>Sesiones ilimitadas</b>
          <p><?= $lic['expires_at'] ? 'Vence el ' . h(fmt_date($lic['expires_at'])) : 'Licencia sin vencimiento' ?></p>
          <button class="btn btn-block" data-action="copy-key" data-key="<?= h($lic['license_key']) ?>"><?= icon('key', 16) ?>Copiar clave de licencia</button>
        <?php endif; ?>
      </div>

      <a class="nav-item" href="/descargar.php"><?= icon('monitor') ?><span>App de escritorio</span></a>
      <a class="nav-item" href="mailto:<?= h($supportEmail) ?>?subject=<?= rawurlencode('Soporte Asistente') ?>"><?= icon('support') ?><span>Soporte</span></a>

      <div class="user-row">
        <?php if (!empty($u['picture'])): ?>
          <img src="<?= h($u['picture']) ?>" alt="" referrerpolicy="no-referrer">
        <?php else: ?>
          <span class="avatar"><?= h(initials($u['name'] ?? $u['email'])) ?></span>
        <?php endif; ?>
        <div class="user-txt"><b><?= h($u['name'] ?? '') ?></b><span><?= h($u['email']) ?></span></div>
        <div class="menu-wrap">
          <button class="icon-btn" data-menu aria-label="Opciones de cuenta"><?= icon('more') ?></button>
          <div class="menu menu-up">
            <?php if ($lic && $lic['license_key']): ?>
              <button data-action="copy-key" data-key="<?= h($lic['license_key']) ?>"><?= icon('key', 16) ?>Copiar clave de licencia</button>
            <?php endif; ?>
            <a href="/logout.php"><?= icon('logout', 16) ?>Cerrar sesión</a>
          </div>
        </div>
      </div>
    </div>
  </aside>

  <div class="sb-scrim" data-sidebar-toggle></div>
  <button class="icon-btn sb-reopen" data-sidebar-toggle aria-label="Abrir menú"><?= icon('panel') ?></button>

  <main class="main">
    <?php if (!$ctx['db']): ?>
      <div class="empty"><h3>Base de datos no disponible</h3><p class="muted">Revisa la configuración del servidor.</p></div>
    <?php elseif (in_array($view, ['interview', 'regular', 'mock', 'meeting', 'class'], true)): ?>
      <?php require __DIR__ . '/sessions.php'; ?>
    <?php elseif (in_array($view, ['resumes', 'documents'], true)): ?>
      <?php require __DIR__ . '/files.php'; ?>
    <?php elseif ($view === 'transcript'): ?>
      <?php require __DIR__ . '/transcript.php'; ?>
    <?php else: ?>
      <?php require __DIR__ . '/job.php'; ?>
    <?php endif; ?>
  </main>
</div>

<?php if ($ctx['db'] && $isCalls) require __DIR__ . '/create_modal.php'; ?>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script src="<?= h(asset('/assets/app.js')) ?>" defer></script>
</body>
</html>
