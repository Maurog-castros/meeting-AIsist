<?php
/** @var array $session */
$s = $session;
$statusTxt = ['ready' => 'Lista para iniciar', 'live' => 'En curso', 'ended' => 'Finalizada'][$s['status']];
$dot = ['ready' => 'dot-green', 'live' => 'dot-live', 'ended' => 'dot-grey'][$s['status']];
$isMeeting = in_array($s['kind'], ['meeting', 'class'], true);
$isClass = $s['kind'] === 'class';
$them = $isClass ? 'Clase' : ($isMeeting ? 'Otros' : 'Entrevistador');
$sum = $isMeeting ? (json_decode((string) ($s['summary'] ?? ''), true) ?: null) : null;
$sumList = function (string $title, $items, ?callable $fmt = null): void {
    if (empty($items) || !is_array($items)) return;
    echo '<h3>' . h($title) . '</h3><ul>';
    foreach ($items as $x) echo '<li>' . ($fmt ? $fmt($x) : h((string) $x)) . '</li>';
    echo '</ul>';
};
$itemFmt = fn($it) => h($it['text'] ?? '') . (!empty($it['owner']) ? ' <span class="muted">— ' . h($it['owner']) . '</span>' : '') . (!empty($it['due']) ? ' <span class="muted">(entrega: ' . h($it['due']) . ')</span>' : '');
?>
<a class="back-link" href="/?view=<?= h($s['kind']) ?>"><?= icon('back', 16) ?>Volver</a>
<header class="page-head">
  <div class="t-head">
    <span class="logo logo-lg" style="--h:<?= hue($s['company']) ?>"><?= h(initials($s['company'])) ?></span>
    <div>
      <h1><?= h($s['company']) ?></h1>
      <p class="muted"><?= h($s['role'] ?: 'Sin cargo definido') ?></p>
    </div>
  </div>
  <button class="btn btn-danger-ghost" data-action="delete-session" data-id="<?= (int) $s['id'] ?>" data-redirect="/?view=<?= h($s['kind']) ?>"><?= icon('trash', 16) ?>Eliminar</button>
</header>

<div class="t-meta">
  <div><span class="muted">Estado</span><b><i class="dot <?= $dot ?>"></i><?= h($statusTxt) ?></b></div>
  <div><span class="muted">Tipo</span><b><?= h(kind_label($s['kind'])) ?></b></div>
  <div><span class="muted">Creada</span><b><?= h(fmt_date($s['created_at'])) ?></b></div>
  <div><span class="muted">Duración</span><b><?= $s['status'] === 'ended' ? h(fmt_duration((int) $s['duration_sec'])) : '—' ?></b></div>
  <div><span class="muted">Idioma</span><b><?= $s['language'] === 'en' ? 'Inglés' : 'Español' ?></b></div>
</div>

<?php if ($isMeeting && $s['status'] === 'ended'): ?>
  <section class="panel summary">
    <div class="t-head" style="justify-content: space-between">
      <h2><?= $isClass ? 'Resumen de la clase' : 'Resumen de la reunión' ?></h2>
      <button class="btn" data-action="summarize" data-id="<?= (int) $s['id'] ?>"><?= icon('sparkles', 16) ?><?= $sum ? 'Volver a generar' : 'Generar resumen' ?></button>
    </div>
    <?php if ($sum): ?>
      <?php if (!empty($sum['title'])): ?><p class="sum-title"><?= h($sum['title']) ?></p><?php endif; ?>
      <?php if (!empty($sum['summary'])): ?><p class="pre"><?= h($sum['summary']) ?></p><?php endif; ?>
      <?php
        $sumList('Temas', $sum['topics'] ?? []);
        if ($isClass) {
            $sumList('Ideas principales', $sum['ideas'] ?? []);
            $sumList('Ejemplos', $sum['examples'] ?? []);
            $sumList('Tareas', $sum['newItems'] ?? [], $itemFmt);
            $sumList('Tareas anteriores cerradas', $sum['resolvedItems'] ?? [], fn($it) => '✔ ' . h($it['text'] ?? ''));
            $sumList('Para repasar', $sum['nextSteps'] ?? []);
            $sumList('Dudas para la próxima clase', $sum['questions'] ?? []);
        } else {
            $sumList('Ideas', $sum['ideas'] ?? []);
            $sumList('Decisiones', $sum['decisions'] ?? []);
            $sumList('Pendientes nuevos', $sum['newItems'] ?? [], $itemFmt);
            $sumList('Pendientes anteriores resueltos', $sum['resolvedItems'] ?? [], fn($it) => '✔ ' . h($it['text'] ?? ''));
            $sumList('Próximos pasos', $sum['nextSteps'] ?? []);
            $sumList('Próximas iniciativas', $sum['initiatives'] ?? []);
        }
      ?>
    <?php else: ?>
      <p class="muted">Esta <?= $isClass ? 'clase' : 'reunión' ?> aún no tiene resumen. Genéralo para guardar <?= $isClass ? 'las ideas principales y las tareas' : 'las ideas, decisiones y pendientes' ?> en la memoria.</p>
    <?php endif; ?>
  </section>
<?php endif; ?>

<?php if (!empty($s['notes'])): ?>
  <section class="panel">
    <h2>Contexto</h2>
    <p class="pre"><?= h($s['notes']) ?></p>
  </section>
<?php endif; ?>

<section class="panel">
  <h2>Transcripción</h2>
  <?php if (!empty($messages)): ?>
    <div class="msgs">
      <?php $q = null; foreach ($messages as $m): ?>
        <?php if ($m['role'] === 'question') { $q = $m['content']; continue; } ?>
        <?php if ($m['role'] === 'note'): ?>
          <div class="msg msg-note"><?= h($m['content']) ?> <small><?= h(date('H:i', strtotime($m['created_at']))) ?></small></div>
        <?php elseif ($m['role'] === 'answer'): ?>
          <div class="msg msg-ai"><b><?= icon('sparkles', 15) ?> <?= h($q ?: 'Respuesta sugerida') ?></b><div class="pre"><?= h($m['content']) ?></div><small><?= h($m['meta'] ?: 'Respuesta') ?> · <?= h(date('H:i', strtotime($m['created_at']))) ?></small></div>
          <?php $q = null; ?>
        <?php else: ?>
          <div class="msg <?= $m['role'] === 'interviewer' ? 'msg-them' : 'msg-you' ?>">
            <p><?= h($m['content']) ?></p>
            <small><?= ['interviewer' => $them, 'you' => 'Tú', 'chat' => 'Tú (chat)'][$m['role']] ?> · <?= h(date('H:i', strtotime($m['created_at']))) ?></small>
          </div>
        <?php endif; ?>
      <?php endforeach; ?>
    </div>
  <?php elseif (!empty($s['transcript'])): ?>
    <div class="pre transcript"><?= h($s['transcript']) ?></div>
  <?php else: ?>
    <div class="empty empty-sm">
      <div class="empty-ico"><?= icon('transcript', 24) ?></div>
      <p class="muted">La transcripción aparecerá aquí cuando inicies esta sesión con la opción «Guardar transcripción» activa.</p>
      <?php if ($s['status'] !== 'ended'): ?><a class="btn" href="/call.php?id=<?= (int) $s['id'] ?>">Iniciar sesión</a><?php endif; ?>
    </div>
  <?php endif; ?>
</section>
