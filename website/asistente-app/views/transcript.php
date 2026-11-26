<?php
/** @var array $session */
$s = $session;
$statusTxt = ['ready' => 'Lista para iniciar', 'live' => 'En curso', 'ended' => 'Finalizada'][$s['status']];
$dot = ['ready' => 'dot-green', 'live' => 'dot-live', 'ended' => 'dot-grey'][$s['status']];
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
        <?php if ($m['role'] === 'answer'): ?>
          <div class="msg msg-ai"><b><?= icon('sparkles', 15) ?> <?= h($q ?: 'Respuesta sugerida') ?></b><div class="pre"><?= h($m['content']) ?></div><small><?= h($m['meta'] ?: 'Respuesta') ?> · <?= h(date('H:i', strtotime($m['created_at']))) ?></small></div>
          <?php $q = null; ?>
        <?php else: ?>
          <div class="msg <?= $m['role'] === 'interviewer' ? 'msg-them' : 'msg-you' ?>">
            <p><?= h($m['content']) ?></p>
            <small><?= ['interviewer' => 'Entrevistador', 'you' => 'Tú', 'chat' => 'Tú (chat)'][$m['role']] ?> · <?= h(date('H:i', strtotime($m['created_at']))) ?></small>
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
