<?php
/** @var array $files  @var string $view */
$isResume = $view === 'resumes';
$title = $isResume ? 'Currículums' : 'Documentos';
$sub = $isResume
    ? 'Sube tus CV para que el asistente responda con tu experiencia.'
    : 'Material de apoyo: descripciones de cargo, notas, presentaciones.';
$kind = $isResume ? 'resume' : 'document';
?>
<header class="page-head">
  <div>
    <h1><?= h($title) ?></h1>
    <p class="muted"><?= h($sub) ?></p>
  </div>
  <label class="btn btn-green">
    <?= icon('upload') ?>Subir archivo
    <input type="file" hidden data-upload="<?= $kind ?>" accept=".pdf,.doc,.docx,.txt,.md">
  </label>
</header>

<div class="dropzone" data-drop="<?= $kind ?>">
  <?= icon('upload', 22) ?>
  <span>Arrastra un archivo aquí · PDF, DOCX, TXT o MD · máx. 10 MB</span>
</div>

<?php if (!$files): ?>
  <div class="empty">
    <div class="empty-ico"><?= icon($isResume ? 'resume' : 'file', 28) ?></div>
    <h3>Sin archivos todavía</h3>
    <p class="muted">Los archivos que subas aparecerán aquí.</p>
  </div>
<?php else: ?>
  <ul class="file-list">
    <?php foreach ($files as $f): ?>
      <li>
        <span class="file-ico"><?= icon($isResume ? 'resume' : 'file', 20) ?></span>
        <div class="file-txt">
          <b><?= h($f['original_name']) ?></b>
          <span class="muted"><?= h(fmt_bytes((int) $f['size_bytes'])) ?> · <?= h(fmt_date($f['created_at'])) ?></span>
        </div>
        <a class="icon-btn" href="/download.php?id=<?= (int) $f['id'] ?>" title="Descargar" aria-label="Descargar"><?= icon('download') ?></a>
        <button class="icon-btn danger" data-action="delete-file" data-id="<?= (int) $f['id'] ?>" title="Eliminar" aria-label="Eliminar"><?= icon('trash') ?></button>
      </li>
    <?php endforeach; ?>
  </ul>
<?php endif; ?>
