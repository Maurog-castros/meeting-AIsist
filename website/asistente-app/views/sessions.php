<?php
/** @var array $sessions  @var string $view  @var array $ctx */
$heads = [
    'interview' => ['Sesiones de entrevista', 'Prepárate para tus llamadas y revisa sesiones anteriores.', 'Crear entrevista'],
    'regular'   => ['Llamadas regulares', 'Reuniones y llamadas con asistencia en vivo.', 'Crear llamada'],
    'mock'      => ['Entrevistas de práctica', 'Practica con preguntas simuladas antes de la entrevista real.', 'Crear práctica'],
    'meeting'   => ['Reuniones', 'Notas en vivo, respuesta cuando te preguntan a ti, resumen y pendientes entre reuniones.', 'Crear reunión'],
    'class'     => ['Clases', 'Ideas principales, ejemplos y tareas en vivo, resumen y tareas entre clases.', 'Crear clase'],
];
$isMeeting = in_array($view, ['meeting', 'class'], true);
$memItems = $memItems ?? [];
[$title, $subtitle, $cta] = $heads[$view];
$active = array_values(array_filter($sessions, fn($s) => $s['status'] !== 'ended'));
$past = array_values(array_filter($sessions, fn($s) => $s['status'] === 'ended'));

$card = function (array $s) use ($ctx): string {
    $isPast = $s['status'] === 'ended';
    ob_start(); ?>
    <article class="s-card" data-group="<?= $isPast ? 'past' : 'active' ?>"
             data-search="<?= h(mb_strtolower($s['company'] . ' ' . $s['role'] . ' ' . $s['notes'])) ?>"
             data-ts="<?= strtotime($s['created_at']) ?>">
      <div class="s-top">
        <div class="s-meta">
          <span class="s-date"><?= h(fmt_date($s['created_at'])) ?></span>
          <div class="menu-wrap">
            <button class="icon-btn" data-menu aria-label="Opciones de sesión"><?= icon('more') ?></button>
            <div class="menu">
              <a href="/session.php?id=<?= (int) $s['id'] ?>"><?= icon('transcript', 16) ?>Ver transcripción</a>
              <button class="danger" data-action="delete-session" data-id="<?= (int) $s['id'] ?>"><?= icon('trash', 16) ?>Eliminar</button>
            </div>
          </div>
        </div>
        <h3 class="s-company">
          <span class="logo" style="--h:<?= hue($s['company']) ?>"><?= h(initials($s['company'])) ?></span>
          <span><?= h($s['company']) ?></span>
        </h3>
        <?php if (in_array($s['kind'], ['meeting', 'class'], true)):
            $sum = json_decode((string) ($s['summary'] ?? ''), true) ?: null; ?>
          <p class="s-role"><?= h($sum['title'] ?? ($s['notes'] ? mb_strimwidth((string) $s['notes'], 0, 90, '…') : ($s['status'] === 'ended' ? 'Sin resumen' : 'Sin contexto'))) ?></p>
        <?php else: ?>
          <p class="s-role"><?= h($s['role'] ?: 'Sin cargo definido') ?></p>
        <?php endif; ?>
        <div class="chips">
          <span class="chip"><?= icon(['meeting' => 'users', 'class' => 'book'][$s['kind']] ?? 'briefcase', 15) ?><?= h(kind_label($s['kind'])) ?></span>
          <a class="chip" href="/session.php?id=<?= (int) $s['id'] ?>"><?= icon('transcript', 15) ?>Transcripción</a>
        </div>
      </div>
      <div class="s-foot">
        <?php if ($s['status'] === 'ready'): ?>
          <div><div class="state"><i class="dot dot-green"></i>Lista para iniciar</div><div class="sub">Sin uso aún</div></div>
          <a class="btn" href="/call.php?id=<?= (int) $s['id'] ?>">Iniciar sesión</a>
        <?php elseif ($s['status'] === 'live'): ?>
          <div><div class="state"><i class="dot dot-live"></i>En curso</div><div class="sub" data-since="<?= strtotime($s['started_at']) ?>">&nbsp;</div></div>
          <div class="btn-pair">
            <button class="btn btn-danger" data-action="end-session" data-id="<?= (int) $s['id'] ?>">Finalizar</button>
            <a class="btn" href="/call.php?id=<?= (int) $s['id'] ?>">Reanudar</a>
          </div>
        <?php else: ?>
          <div><div class="state"><i class="dot dot-grey"></i>Finalizada</div>
            <div class="sub"><?= h(fmt_duration((int) $s['duration_sec'])) ?> <span class="sep">•</span> <?= $s['is_free'] ? 'Sesión gratis' : 'Sesión de plan' ?></div></div>
          <a class="btn" href="/session.php?id=<?= (int) $s['id'] ?>">Ver transcripción</a>
        <?php endif; ?>
      </div>
    </article>
    <?php return ob_get_clean();
};
?>
<header class="page-head">
  <div>
    <h1><?= h($title) ?></h1>
    <p class="muted"><?= h($subtitle) ?></p>
  </div>
  <button class="btn btn-green" data-open="create-modal"><?= icon('plus') ?><?= h($cta) ?></button>
</header>

<?php if ($isMeeting): ?>
  <section class="panel mem-panel">
    <h2><?= icon('notes', 17) ?> <?= $view === 'class' ? 'Tareas abiertas' : 'Pendientes abiertos' ?> <span class="muted" data-mem-count><?= count($memItems) ?></span></h2>
    <?php if (!$memItems): ?>
      <p class="muted"><?= $view === 'class'
        ? 'Aquí aparecen las tareas que se encargan en clase. Se detectan al finalizar cada clase y se recuerdan en las siguientes.'
        : 'Aquí aparecen los compromisos de tus reuniones. Se detectan al finalizar cada reunión y se recuerdan en las siguientes.' ?></p>
    <?php else: ?>
      <ul class="mem-list">
        <?php foreach ($memItems as $it): ?>
          <li data-item="<?= (int) $it['id'] ?>">
            <label><input type="checkbox" data-action="item-done" data-id="<?= (int) $it['id'] ?>"><span><?= h($it['text']) ?>
              <?php if ($it['owner']): ?><em class="muted"> — <?= h($it['owner']) ?></em><?php endif; ?>
              <?php if ($it['due']): ?><em class="muted"> (entrega: <?= h($it['due']) ?>)</em><?php endif; ?></span></label>
            <small class="muted"><?= h(fmt_date($it['created_at'])) ?><?php if ($it['session_id']): ?> · <a href="/session.php?id=<?= (int) $it['session_id'] ?>"><?= h($it['company']) ?></a><?php endif; ?></small>
            <button class="icon-btn" data-action="item-delete" data-id="<?= (int) $it['id'] ?>" title="Eliminar" aria-label="Eliminar"><?= icon('x', 15) ?></button>
          </li>
        <?php endforeach; ?>
      </ul>
    <?php endif; ?>
  </section>
<?php endif; ?>

<nav class="tabs" data-tabs>
  <button class="tab on" data-tab="all">Todas</button>
  <button class="tab" data-tab="active">Activas</button>
  <button class="tab" data-tab="past">Pasadas</button>
  <span class="tabs-count"><span data-count><?= count($sessions) ?></span> sesiones</span>
</nav>

<div class="toolbar">
  <div class="search-box">
    <label class="search"><?= icon('search') ?><input type="search" placeholder="<?= $isMeeting ? 'Buscar por nombre o contexto' : 'Buscar por cargo o empresa' ?>" data-search-input></label>
    <button class="icon-btn sq" data-sort title="Ordenar por fecha" aria-label="Ordenar por fecha"><?= icon('sort') ?></button>
  </div>
  <div class="view-toggle">
    <button class="on" data-layout="grid" aria-label="Vista cuadrícula"><?= icon('grid') ?></button>
    <button data-layout="list" aria-label="Vista lista"><?= icon('list') ?></button>
  </div>
</div>

<?php if (!$sessions): ?>
  <div class="empty">
    <div class="empty-ico"><?= icon('briefcase', 28) ?></div>
    <h3>Aún no tienes sesiones</h3>
    <p class="muted">Crea tu primera sesión para preparar una llamada.</p>
    <button class="btn btn-green" data-open="create-modal"><?= icon('plus') ?><?= h($cta) ?></button>
  </div>
<?php else: ?>
  <div class="layout" data-layout-root>
    <section class="group" data-group-section="active">
      <button class="group-head" data-collapse><?= icon('chevron', 16) ?>Sesiones activas <span class="muted" data-group-count><?= count($active) ?></span></button>
      <div class="cards"><?php foreach ($active as $s) echo $card($s); ?></div>
      <?php if (!$active): ?><p class="muted group-empty">No hay sesiones activas.</p><?php endif; ?>
    </section>
    <section class="group" data-group-section="past">
      <button class="group-head" data-collapse><?= icon('chevron', 16) ?>Sesiones pasadas <span class="muted" data-group-count><?= count($past) ?></span></button>
      <div class="cards"><?php foreach ($past as $s) echo $card($s); ?></div>
      <?php if (!$past): ?><p class="muted group-empty">Aún no hay sesiones finalizadas.</p><?php endif; ?>
    </section>
  </div>
<?php endif; ?>
