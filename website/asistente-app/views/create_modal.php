<?php
/** @var array $ctx  @var string $view */
$st = $ctx['db']->prepare("SELECT id, original_name FROM user_files WHERE user_id = ? AND kind = 'resume' ORDER BY created_at DESC");
$st->execute([$ctx['uid']]);
$resumeOpts = $st->fetchAll();
$defaultKind = in_array($view, $ctx['kinds'], true) ? $view : $ctx['kinds'][0];
$st = $ctx['db']->prepare('SELECT default_prefs FROM users WHERE id = ?');
$st->execute([$ctx['uid']]);
$meetingName = (string) ((json_decode((string) $st->fetchColumn(), true) ?: [])['user_name'] ?? '');
$blocked = $ctx['left'] !== null && $ctx['left'] <= 0;
?>
<div class="modal" id="create-modal" hidden>
  <div class="modal-backdrop" data-close></div>
  <form class="modal-card" data-create-form>
    <div class="modal-head">
      <h2>Nueva sesión</h2>
      <button type="button" class="icon-btn" data-close aria-label="Cerrar"><?= icon('x') ?></button>
    </div>
    <?php if ($blocked): ?>
      <div class="alert">Usaste todas tus sesiones gratis. Mejora tu plan para crear más.</div>
    <?php endif; ?>
    <div class="seg-pick">
      <?php foreach (['interview' => ['briefcase', 'Entrevista'], 'regular' => ['phone', 'Regular'], 'mock' => ['bot', 'Práctica'], 'meeting' => ['users', 'Reunión'], 'class' => ['book', 'Clase']] as $k => [$ic, $lb]): if (!in_array($k, $ctx['kinds'], true)) continue; ?>
        <label><input type="radio" name="kind" value="<?= $k ?>" <?= $k === $defaultKind ? 'checked' : '' ?>><span><?= icon($ic, 16) ?><?= $lb ?></span></label>
      <?php endforeach; ?>
    </div>
    <label class="field"><span data-kind-label="company">Empresa *</span><input name="company" required maxlength="120" placeholder="Ej: HL.cl"></label>
    <label class="field" data-kind-only="interview regular mock"><span>Cargo</span><input name="role" maxlength="160" placeholder="Ej: Arquitecto de Sistemas"></label>
    <label class="field" data-kind-only="meeting class"><span>Tu nombre <em class="muted">(para saber cuándo te preguntan a ti)</em></span>
      <input name="user_name" maxlength="80" value="<?= h($meetingName) ?>" placeholder="<?= h($ctx['user']['name'] ?? 'Ej: Ana Pérez') ?>"></label>
    <div class="field-row">
      <label class="field"><span>Idioma</span>
        <select name="language"><option value="es">Español</option><option value="en">Inglés</option></select>
      </label>
      <label class="field" data-kind-only="interview regular mock"><span>Currículum</span>
        <select name="resume_file_id">
          <option value="">Ninguno</option>
          <?php foreach ($resumeOpts as $r): ?><option value="<?= (int) $r['id'] ?>"><?= h($r['original_name']) ?></option><?php endforeach; ?>
        </select>
      </label>
    </div>
    <label class="field"><span data-kind-label="notes">Contexto adicional</span><textarea name="notes" rows="3" maxlength="4000" placeholder="Descripción del cargo, puntos a destacar…"></textarea></label>
    <div class="modal-foot">
      <button type="button" class="btn" data-close>Cancelar</button>
      <button type="submit" class="btn btn-green" <?= $blocked ? 'disabled' : '' ?>>Crear sesión</button>
    </div>
  </form>
</div>
