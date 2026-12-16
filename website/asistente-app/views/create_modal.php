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
      <h2>Nueva sesión <small id="step-label"></small></h2>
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
    <label class="field"><span data-kind-label="notes">Contexto adicional</span><textarea name="notes" rows="3" maxlength="6000" placeholder="Descripción del cargo, puntos a destacar…"></textarea></label>
    <section id="job-match" data-kind-only="interview regular mock">
      <details><summary>Comparar CV y puesto</summary>
        <label class="field">Requisitos separados por comas o líneas<textarea id="requirements" rows="3" placeholder="Python, AWS, análisis de causa raíz"></textarea></label>
        <button type="button" class="btn" id="use-notes">Usar descripción como borrador</button>
        <small>Revisa la lista. Excluye nombres de empresas y títulos. El porcentaje mide términos presentes, no probabilidades de contratación.</small>
        <div id="match-results" aria-live="polite"></div>
      </details>
      <details><summary>Sobre el puesto</summary><p id="job-summary"></p></details>
    </section>
    <section id="wizard-options" hidden>
      <label class="field">Modelo de texto<select id="new-model"><option value="">Predeterminado</option></select></label>
      <small id="vision-model">El análisis de imágenes puede usar otro modelo.</small>
      <label class="field">Formato<select id="new-format"><option value="script">Guion y viñetas</option><option value="full">Texto continuo</option><option value="bullets">Viñetas</option></select></label>
      <label class="field">Extensión<select id="new-length"><option value="balanced">Equilibrada</option><option value="short">Breve</option><option value="detailed">Detallada</option></select></label>
      <label class="field">Tono<select id="new-tone"><option value="simple">Sencillo</option><option value="technical">Técnico</option><option value="professional">Profesional</option><option value="friendly">Cercano</option></select></label>
      <label class="field">Instrucciones adicionales<textarea id="new-instructions" maxlength="6000"></textarea></label>
      <label><input type="checkbox" id="new-auto"> Respuesta automática</label>
      <label><input type="checkbox" id="new-save"> Guardar transcripción</label>
      <small>El micrófono puede captar ambas voces. Elige el modo manual si ocurre.</small>
    </section>
    <div class="modal-foot">
      <button type="button" class="btn" id="step-back" hidden>Atrás</button>
      <button type="button" class="btn" data-close>Cancelar</button>
      <button type="submit" class="btn btn-green" <?= $blocked ? 'disabled' : '' ?>>Crear sesión</button>
    </div>
  </form>
</div>
