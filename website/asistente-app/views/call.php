<?php
/** @var array $session  @var array $prefs  @var array $boot  @var array $ctx */
$s = $session;
$kindLabel = kind_label($s['kind']);
$resumes = array_filter($boot['files'], fn($f) => $f['kind'] === 'resume');
$documents = array_filter($boot['files'], fn($f) => $f['kind'] === 'document');
$kbd = fn(string ...$keys) => '<span class="kbd">' . implode('', array_map(fn($k) => '<i>' . h($k) . '</i>', $keys)) . '</span>';
?><!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="csrf" content="<?= h(csrf_token()) ?>">
<title>Sesión en vivo · <?= h($s['company']) ?> · Asistente</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="<?= h(asset('/assets/call.css')) ?>">
<link rel="stylesheet" href="<?= h(asset('/assets/mobile.css')) ?>">
</head>
<body class="call phase-connect">

<!-- Shared call (tab/window) shown behind the overlay -->
<div class="stage">
  <video id="share-video" autoplay muted playsinline></video>
  <div class="stage-empty">
    <?= icon('monitor', 40) ?>
    <p>La pestaña o ventana compartida aparecerá aquí.</p>
  </div>
</div>

<!-- ======================= TOP BAR ======================= -->
<header class="topbar">
  <div class="tb-left">
    <span class="tb-clock" id="clock">--:--</span>
    <span class="tb-sep"></span>
    <span class="tb-title"><?= h($s['company']) ?><?= $s['role'] ? ' / ' . h($s['role']) : '' ?></span>
  </div>

  <div class="toolbar" id="toolbar">
    <button class="tb-btn tb-icon" id="btn-share" title="Audio de la llamada (pestaña compartida)" aria-label="Audio de la llamada"><?= icon('monitor', 17) ?><i class="rec-dot"></i></button>
    <button class="tb-btn tb-icon" id="btn-mic" title="Tu micrófono (activar/silenciar)" aria-label="Micrófono"><?= icon('mic', 17) ?><i class="rec-dot"></i></button>
    <button class="tb-btn" data-cmd="answer">Respuesta <?= $kbd('Ctrl', '↵') ?></button>
    <button class="tb-btn" data-cmd="screenshot">Captura <?= $kbd('Ctrl', '⇧', '↵') ?></button>
    <button class="tb-btn tb-dashed" data-cmd="chat">Chat <?= $kbd('Ctrl', '⇧', '␣') ?></button>
    <button class="tb-btn tb-icon" id="drag-handle" title="Mover panel (arrastrar) · doble clic para centrar" aria-label="Mover panel"><?= icon('move', 17) ?></button>
    <button class="tb-btn tb-icon" data-cmd="minimize" title="Minimizar paneles" aria-label="Minimizar paneles"><?= icon('minimize', 17) ?></button>
    <span class="tb-btn tb-timer" id="timer" title="Tiempo de sesión"><?= icon('clock', 16) ?><b>00:00</b><em><?= $s['is_free'] ? '(Gratis)' : '' ?></em></span>
    <div class="dd">
      <button class="tb-btn tb-icon" data-dd="session-menu" aria-label="Opciones de sesión"><?= icon('more', 17) ?></button>
      <div class="dd-menu" id="session-menu">
        <div class="dd-title">Sesión</div>
        <div class="dd-item has-sub"><?= icon('type', 16) ?><span>Tamaño del texto</span><?= icon('right', 14) ?>
          <div class="dd-sub" data-pref-group="text_size">
            <button data-pref="text_size" data-value="s"><span class="aa aa-s">Aa</span>Pequeño<?= icon('check', 15) ?></button>
            <button data-pref="text_size" data-value="m"><span class="aa aa-m">Aa</span>Mediano<?= icon('check', 15) ?></button>
            <button data-pref="text_size" data-value="l"><span class="aa aa-l">Aa</span>Grande<?= icon('check', 15) ?></button>
            <button data-pref="text_size" data-value="xl"><span class="aa aa-xl">Aa</span>Muy grande<?= icon('check', 15) ?></button>
          </div>
        </div>
        <div class="dd-item has-sub"><?= icon('sun', 16) ?><span>Tema</span><em data-label="theme"></em><?= icon('right', 14) ?>
          <div class="dd-sub" data-pref-group="theme">
            <button data-pref="theme" data-value="light">Claro<?= icon('check', 15) ?></button>
            <button data-pref="theme" data-value="dark">Oscuro<?= icon('check', 15) ?></button>
            <button data-pref="theme" data-value="auto">Automático<?= icon('check', 15) ?></button>
          </div>
        </div>
        <div class="dd-row">
          <span>Opacidad del panel</span>
          <div class="dd-steps">
            <button data-cmd="opacity-down" aria-label="Menos opacidad"><?= icon('minus', 15) ?></button>
            <button data-cmd="opacity-up" aria-label="Más opacidad"><?= icon('plus', 15) ?></button>
            <button data-cmd="opacity-reset" aria-label="Restablecer opacidad"><?= icon('refresh', 15) ?></button>
          </div>
        </div>
        <div class="dd-item has-sub"><?= icon('globe', 16) ?><span>Idioma</span><em data-label="language"></em><?= icon('right', 14) ?>
          <div class="dd-sub" data-pref-group="language">
            <button data-lang="es">Español<?= icon('check', 15) ?></button>
            <button data-lang="en">Inglés<?= icon('check', 15) ?></button>
          </div>
        </div>
        <label class="dd-item dd-toggle"><?= icon('sparkles', 16) ?><span data-auto-name>Respuesta automática</span><input type="checkbox" data-toggle="auto_answer"><i class="switch"></i></label>
        <hr>
        <button class="dd-item" data-open="prefs-modal"><?= icon('sliders', 16) ?><span>Preferencias de respuesta</span></button>
        <button class="dd-item" data-open="edit-modal"><?= icon('pencil', 16) ?><span>Editar sesión</span></button>
      </div>
    </div>
    <button class="tb-btn tb-exit" data-cmd="exit">Salir</button>
  </div>

  <div class="tb-right">
    <?php if (!empty($boot['user']['picture'])): ?><img class="tb-avatar" src="<?= h($boot['user']['picture']) ?>" alt="" referrerpolicy="no-referrer"><?php endif; ?>
  </div>
</header>

<!-- ======================= OVERLAY (chat + panels) ======================= -->
<div class="overlay" id="overlay">
  <div class="chatbar" id="chatbar" hidden>
    <input id="chat-input" type="text" placeholder="Escribe un mensaje…" maxlength="2000" autocomplete="off">
    <button class="cb-btn" data-cmd="chat-screenshot" title="Enviar con captura de pantalla"><?= icon('camera', 16) ?><?= $kbd('Ctrl', 'Alt', '↵') ?></button>
    <button class="cb-btn cb-icon" data-cmd="attach" title="Adjuntar captura al próximo mensaje" aria-label="Adjuntar captura"><?= icon('clip', 16) ?></button>
    <button class="cb-btn" data-cmd="chat-send">Enviar <?= $kbd('↵') ?></button>
    <button class="cb-btn cb-icon" data-cmd="chat-close" aria-label="Cerrar chat"><?= icon('x', 16) ?></button>
  </div>

  <div class="panels" id="panels">
    <section class="pnl pnl-transcript" id="pnl-transcript">
      <div class="pnl-head">
        <span class="meter" id="meter" title="Nivel de audio"><i></i><i></i><i></i></span>
        <div class="dd">
          <button class="chip-btn" data-dd="lang-menu" title="Idioma de la llamada: transcripción y respuestas (Ctrl+Shift+L)"><?= icon('globe', 15) ?><span data-label="language"></span><?= icon('chevron', 14) ?></button>
          <div class="dd-menu dd-small" id="lang-menu">
            <button data-lang="es">Español<?= icon('check', 15) ?></button>
            <button data-lang="en">Inglés<?= icon('check', 15) ?></button>
          </div>
        </div>
        <span class="grow"></span>
        <button class="chip-btn" data-cmd="clear-transcript">Limpiar <?= $kbd('Ctrl', '⇧', '⌫') ?></button>
        <button class="chip-btn chip-icon" data-cmd="collapse-transcript" title="Ocultar transcripción" aria-label="Ocultar transcripción"><?= icon('minimize', 15) ?></button>
      </div>
      <div class="pnl-body" id="transcript">
        <p class="pnl-empty" id="transcript-empty">La transcripción aparecerá aquí cuando se conecte el audio.</p>
      </div>
    </section>

    <section class="pnl pnl-answers" id="pnl-answers">
      <div class="pnl-head">
        <button class="chip-btn" data-cmd="prev" title="Respuesta anterior"><?= $kbd('Ctrl', '←') ?></button>
        <button class="chip-btn" data-cmd="next" title="Respuesta siguiente"><?= $kbd('Ctrl', '→') ?></button>
        <span class="ans-count" id="ans-count"></span>
        <span class="grow"></span>
        <button class="chip-btn" data-toggle-btn="auto_answer"><i class="auto-dot"></i><span data-auto-name>Respuesta automática</span> <b data-auto-label></b></button>
        <button class="chip-btn" data-cmd="clear-answers">Limpiar <?= $kbd('Ctrl', '⌫') ?></button>
        <button class="chip-btn chip-icon" data-cmd="expand-answers" title="Ampliar respuestas" aria-label="Ampliar respuestas"><?= icon('maximize', 15) ?></button>
      </div>
      <div class="pnl-body" id="answers">
        <div class="pnl-empty" id="answers-empty">
          <?= icon('sparkles', 26) ?>
          <p id="answers-empty-text">Las respuestas sugeridas aparecerán aquí.<br>Pulsa <b>Respuesta</b> (Ctrl+Enter) o deja activa la respuesta automática.</p>
        </div>
      </div>
      <div class="notes-box" id="notes-box" hidden>
        <div class="notes-head"><?= icon('notes', 15) ?><span>Notas en vivo</span><span class="ans-count" id="notes-count"></span></div>
        <div class="notes" id="notes"></div>
      </div>
    </section>
  </div>
</div>

<div class="mobile-only mobile-controls">
  <div class="mobile-row">
    <button id="mobile-auto" data-toggle-btn="auto_answer">Auto</button>
    <button data-cmd="chat">Escribir</button>
    <button id="mobile-clear">Limpiar vista</button>
  </div>
  <div class="mobile-row">
    <button id="mobile-settings" aria-label="Ajustes de sesión"><?= icon('pencil',18) ?> Ajustes</button>
    <button id="mobile-image" aria-label="Adjuntar imagen"><?= icon('camera',20) ?></button>
    <button class="mobile-primary" data-cmd="answer">Responder</button>
  </div>
</div>
<dialog class="mobile-sheet" id="image-sheet" aria-label="Preguntar sobre una imagen">
  <div class="mobile-row"><strong>Imagen de la sesión</strong><button id="close-image" aria-label="Cerrar imagen">×</button></div>
  <div class="mobile-row">
    <button id="pick-photo">Galería o archivo</button><button id="take-photo">Cámara</button>
  </div>
  <input id="gallery" type="file" accept="image/*" hidden>
  <input id="camera-photo" type="file" accept="image/*" capture="environment" hidden>
  <p id="image-status" role="status">Elige una imagen. Solo se enviará al pulsar Enviar.</p>
  <img id="image-preview" alt="Vista previa del adjunto" hidden>
  <textarea id="image-question" maxlength="2000" placeholder="Pregunta sobre la imagen" aria-label="Pregunta sobre la imagen"></textarea>
  <div class="mobile-row"><button id="forget-photo">Quitar imagen</button><button id="send-photo" disabled>Enviar con imagen</button></div>
</dialog>
<dialog id="mobile-sheet" class="mobile-sheet" aria-labelledby="mobile-heading">
  <div class="mobile-row"><strong id="mobile-heading">Ajustar sesión</strong><button data-dismiss aria-label="Cerrar ajustes">×</button></div>
  <label>Respuesta automática<input type="checkbox" data-toggle="auto_answer"></label>
  <label>Tema<select id="mobile-theme"><option value="auto">Sistema</option><option value="dark">Oscuro</option><option value="light">Claro</option></select></label>
  <div class="mobile-row">Tamaño <button id="smaller" aria-label="Reducir texto">−</button><output id="size-label"></output><button id="larger" aria-label="Aumentar texto">+</button></div>
  <label>Idioma<select id="mobile-lang"><option value="es">Español</option><option value="en">Inglés</option></select></label>
  <small>Cambiar de idioma reinicia la transcripción.</small>
  <button data-open="prefs-modal">Preferencias de respuesta ›</button>
  <button data-open="edit-modal">Editar sesión ›</button>
  <small id="actual-model"></small>
  <button id="retry-mic">Reconectar audio</button>
</dialog>
<div class="status-pill" id="status-pill" hidden></div>

<!-- ======================= CONNECT MODAL ======================= -->
<div class="modal" id="connect-modal">
  <div class="mcard mcard-connect">
    <button class="m-corner" data-open="edit-modal" title="Editar sesión" aria-label="Editar sesión"><?= icon('pencil', 17) ?></button>
    <h2>Conectar sesión</h2>

    <div class="c-block">
      <div class="c-label"><?= icon('info', 17) ?>Información de la llamada</div>
      <p class="c-text" id="call-info"></p>
    </div>

    <div class="c-row">
      <div>
        <div class="c-label c-label-plain">Dispositivo de la llamada</div>
        <div class="c-sub">Dónde tendrás la llamada</div>
      </div>
      <div class="dd">
        <button class="sel-btn" data-dd="device-menu"><span id="device-icon"><?= icon('monitor', 16) ?></span><span id="device-label">Pestaña del navegador</span><?= icon('chevron', 14) ?></button>
        <div class="dd-menu dd-small dd-right" id="device-menu">
          <button data-device="tab"><?= icon('globe', 15) ?>Pestaña del navegador<?= icon('check', 15) ?></button>
          <button data-device="window"><?= icon('monitor', 15) ?>App de escritorio (ventana)<?= icon('check', 15) ?></button>
        </div>
      </div>
    </div>

    <div class="c-block">
      <div class="c-label"><?= icon('share', 17) ?>Cómo conectar</div>
      <div class="c-row c-row-tight">
        <div class="apps" id="apps">
          <button class="app-tile" data-app="zoom" title="Zoom"><span class="app-zoom">zoom</span></button>
          <button class="app-tile" data-app="teams" title="Microsoft Teams"><span class="app-teams">T</span></button>
          <button class="app-tile" data-app="meet" title="Google Meet"><span class="app-meet"><?= icon('video', 18) ?></span></button>
          <button class="app-tile" data-app="webex" title="Webex"><span class="app-webex">W</span></button>
          <button class="app-tile" data-app="phone" title="Llamada telefónica"><span class="app-phone"><?= icon('phone', 20) ?></span></button>
        </div>
        <button class="btn-ghost" data-open="tutorial-modal"><?= icon('video', 17) ?>Tutorial</button>
      </div>
      <p class="c-hint" id="app-hint" hidden></p>
    </div>

    <div class="c-block">
      <div class="c-label"><?= icon('video', 17) ?>¿No tienes una llamada para compartir?</div>
      <div class="c-row c-row-tight">
        <p class="c-text">Comparte un video de entrevista de práctica en YouTube en lugar de una llamada y prueba el asistente con él.</p>
        <a class="btn-ghost" href="https://www.youtube.com/results?search_query=simulaci%C3%B3n+entrevista+de+trabajo+en+espa%C3%B1ol" target="_blank" rel="noopener"><?= icon('external', 17) ?>Video de práctica</a>
      </div>
    </div>

    <div id="mobile-guide" class="c-block" hidden>
      <strong>Escuchar por el micrófono</strong>
      <p class="c-text">Usa el altavoz de otro dispositivo. El micrófono también escucha tu voz. Pulsa Responder al terminar la pregunta o escribe sin audio.</p>
    </div>
    <label class="record-choice"><input type="checkbox" id="keep-log"> Guardar transcripción y respuestas</label>
    <p class="c-text">La sesión procesa el audio en vivo. Asegúrate de tener permiso. Desactivar el guardado conserva el historial anterior.</p>
    <?php if (!empty($boot['voice_lab'])): ?>
    <button class="btn-dark" id="open-voice">Probar muestra de voz</button>
    <?php endif; ?>
    <button class="btn-dark" id="text-only">Continuar sin micrófono</button>
    <p class="c-error" id="connect-error" hidden></p>

    <div class="m-actions">
      <a class="btn-dark" href="/?view=<?= h($s['kind']) ?>">Volver</a>
      <button class="btn-light" id="btn-connect"><?= icon('link', 17) ?>Conectar</button>
    </div>
  </div>
</div>

<!-- ======================= TUTORIAL ======================= -->
<div class="modal" id="tutorial-modal" hidden>
  <div class="mcard mcard-sm">
    <button class="m-corner" data-close aria-label="Cerrar"><?= icon('x', 17) ?></button>
    <h2>Cómo conectar tu llamada</h2>
    <ol class="steps">
      <li>Abre tu llamada (Meet, Zoom web, Teams web…) en <b>otra pestaña de Chrome</b>.</li>
      <li>Vuelve aquí y pulsa <b>Conectar</b>.</li>
      <li>En el diálogo de Chrome elige la pestaña <b>Pestaña de Chrome</b>, selecciona la pestaña de la llamada y deja activo <b>Compartir audio de la pestaña</b>.</li>
      <li>Permite el <b>micrófono</b> para transcribir también lo que tú dices.</li>
      <li>Si usas la app de escritorio (Zoom/Teams), elige <b>Ventana</b> y activa <b>Compartir audio del sistema</b> (solo Windows).</li>
    </ol>
    <p class="c-sub">Nadie en la llamada ve este panel: solo se comparte hacia este sitio.</p>
  </div>
</div>

<!-- ======================= ANSWER PREFERENCES ======================= -->
<div class="modal" id="prefs-modal" hidden>
  <div class="mcard mcard-split">
    <div class="split-left">
      <div class="pref-main" id="pref-main">
        <h2>Preferencias de respuesta</h2>
        <p class="c-sub">Elige cómo se forman las respuestas. Puedes cambiarlas cuando quieras, incluso durante la llamada.</p>
        <div class="pref-list" id="pref-list">
          <button class="pref-item" data-pref-open="format"><span class="pi-ico"><?= icon('list', 18) ?></span><span class="pi-txt"><b>Formato</b><em data-pref-label="format"></em></span><?= icon('right', 16) ?></button>
          <button class="pref-item" data-pref-open="length"><span class="pi-ico"><?= icon('gauge', 18) ?></span><span class="pi-txt"><b>Largo</b><em data-pref-label="length"></em></span><?= icon('right', 16) ?></button>
          <button class="pref-item" data-pref-open="tone"><span class="pi-ico"><?= icon('voice', 18) ?></span><span class="pi-txt"><b>Tono</b><em data-pref-label="tone"></em></span><?= icon('right', 16) ?></button>
        </div>
        <div class="m-actions m-actions-split">
          <button class="btn-dark btn-sm" id="prefs-default">Usar por defecto</button>
          <button class="btn-light btn-sm" id="prefs-save">Guardar</button>
        </div>
      </div>

      <div class="pref-screen" id="pref-screen" hidden>
        <h3 id="ps-title"></h3>
        <p class="c-sub" id="ps-sub"></p>
        <div class="ps-opts" id="ps-opts" role="radiogroup"></div>
        <div class="ps-toggles" id="ps-toggles" hidden>
          <label class="ps-toggle" id="ps-star">
            <span>Método STAR <i class="tip" tabindex="0" data-tip="En preguntas sobre experiencias, ordena la respuesta en Situación, Tarea, Acción y Resultado."><?= icon('info', 14) ?></i></span>
            <input type="checkbox" data-ps-toggle="star"><i class="switch"></i>
          </label>
          <label class="ps-toggle" id="ps-filler">
            <span>Usar muletillas <i class="tip" tabindex="0" data-tip="Agrega expresiones naturales como «bueno» o «mira» para que no suene leído. Solo con Guion completo."><?= icon('info', 14) ?></i></span>
            <input type="checkbox" data-ps-toggle="filler"><i class="switch"></i>
          </label>
        </div>
        <div class="m-actions m-actions-ps">
          <button class="btn-dark btn-sm" id="ps-back">Atrás</button>
          <button class="btn-light btn-sm" id="ps-select">Seleccionar</button>
        </div>
      </div>
    </div>
    <div class="split-right">
      <button class="m-corner" data-close aria-label="Cerrar"><?= icon('x', 17) ?></button>
      <div class="c-label c-label-muted"><?= icon('help', 17) ?>Tipo de pregunta</div>
      <select class="sel-full" id="qtype">
        <option value="behavioral">Conductual</option>
        <option value="coding">Programación (algoritmos)</option>
        <option value="experience">Experiencia</option>
        <option value="howdo">¿Cómo lo harías?</option>
        <option value="situational">Situacional</option>
        <option value="design">Diseño de sistemas</option>
        <option value="technical">Conocimiento técnico</option>
        <option value="about">Háblame de ti</option>
      </select>
      <div class="c-label c-label-muted"><?= icon('sparkles', 17) ?>Vista previa</div>
      <div class="preview" id="pref-preview"></div>
    </div>
  </div>
</div>

<!-- ======================= EDIT SESSION ======================= -->
<div class="modal" id="edit-modal" hidden>
  <form class="mcard mcard-split mcard-edit" id="edit-form">
    <div class="split-left">
      <h2>Editar sesión</h2>
      <p class="c-sub">Ingresa los detalles y elige lo que necesitas para esta llamada.</p>
      <ol class="stepper">
        <li class="on" data-step-dot="1"><span>1</span>Detalles</li>
        <li data-step-dot="2"><span>2</span>Preferencias</li>
      </ol>
      <span class="grow"></span>
      <button type="button" class="btn-dark btn-sm" data-open="tutorial-modal"><?= icon('video', 16) ?>Ver tutorial</button>
    </div>
    <div class="split-right">
      <button type="button" class="m-corner" data-close aria-label="Cerrar"><?= icon('x', 17) ?></button>

      <div class="step" data-step="1">
        <div class="f-label">Tipo de sesión</div>
        <div class="seg" id="kind-seg">
          <?php if (in_array('interview', $boot['kinds'], true)): ?><label><input type="radio" name="kind" value="interview"><span><?= icon('briefcase', 16) ?>Entrevista</span></label><?php endif; ?>
          <?php if (in_array('regular', $boot['kinds'], true)): ?><label><input type="radio" name="kind" value="regular"><span><?= icon('phone', 16) ?>Regular</span></label><?php endif; ?>
          <?php if (in_array('mock', $boot['kinds'], true)): ?><label><input type="radio" name="kind" value="mock"><span><?= icon('bot', 16) ?>Práctica</span></label><?php endif; ?>
          <?php if (in_array('meeting', $boot['kinds'], true)): ?><label><input type="radio" name="kind" value="meeting"><span><?= icon('users', 16) ?>Reunión</span></label><?php endif; ?>
          <?php if (in_array('class', $boot['kinds'], true)): ?><label><input type="radio" name="kind" value="class"><span><?= icon('book', 16) ?>Clase</span></label><?php endif; ?>
        </div>
        <p class="c-sub" id="kind-note" hidden>Una llamada iniciada ya no puede convertirse en entrevista de práctica.</p>
        <label class="f-label" for="f-company" data-kind-label="company">Empresa</label>
        <input class="f-input" id="f-company" name="company" maxlength="120" required>
        <div data-kind-only="interview regular mock">
          <label class="f-label" for="f-role">Cargo</label>
          <input class="f-input" id="f-role" name="role" maxlength="160">
        </div>
        <div data-kind-only="meeting class">
          <label class="f-label" for="f-user-name">Tu nombre <span class="hint">(para saber cuándo te preguntan a ti)</span></label>
          <input class="f-input" id="f-user-name" name="user_name" maxlength="80" placeholder="<?= h($boot['user']['name'] ?: 'Ej: Ana Pérez') ?>">
        </div>
        <label class="f-label" for="f-notes" data-kind-label="notes">Descripción del cargo / contexto</label>
        <textarea class="f-input" id="f-notes" name="notes" rows="4" maxlength="6000"></textarea>
        <div class="f-sec">Contexto</div>
        <div class="f-row">
          <div data-kind-only="interview regular mock">
            <label class="f-label" for="f-resume">CV / Currículum</label>
            <select class="f-input" id="f-resume" name="resume_file_id">
              <option value="">Ninguno</option>
              <?php foreach ($resumes as $r): ?><option value="<?= $r['id'] ?>"><?= h($r['name']) ?></option><?php endforeach; ?>
            </select>
          </div>
          <div>
            <span class="f-label">Documentos</span>
            <div class="dd dd-block">
              <button type="button" class="f-input f-dd" data-dd="docs-menu"><span id="docs-label"><?= $documents ? 'Ninguno' : 'No hay documentos' ?></span><?= icon('chevron', 14) ?></button>
              <div class="dd-menu dd-small dd-block-menu" id="docs-menu">
                <?php foreach ($documents as $d): ?>
                  <label class="dd-check"><input type="checkbox" name="documents" value="<?= $d['id'] ?>"><span><?= h($d['name']) ?></span></label>
                <?php endforeach; ?>
                <?php if (!$documents): ?><a class="dd-link" href="/?view=documents" target="_blank">Subir documentos</a><?php endif; ?>
              </div>
            </div>
          </div>
        </div>
        <div class="m-actions">
          <button type="button" class="btn-dark" data-close>Cancelar</button>
          <button type="button" class="btn-light" data-step-go="2">Siguiente</button>
        </div>
      </div>

      <div class="step" data-step="2" hidden>
        <div class="f-sec f-sec-top">Sesión</div>
        <div class="opt-row">
          <span class="opt-ico"><?= icon('languages', 18) ?></span>
          <div class="opt-txt"><b>Idioma</b><em>Idioma de la llamada</em></div>
          <select class="sel-btn" name="language"><option value="es">Español</option><option value="en">Inglés</option></select>
        </div>
        <div class="opt-row">
          <span class="opt-ico"><?= icon('cpu', 18) ?></span>
          <div class="opt-txt"><b>Modelo</b><em>Velocidad y precisión</em></div>
          <select class="sel-btn" name="model" id="f-model"><option value="">Recomendado</option></select>
        </div>
        <div class="opt-row">
          <span class="opt-ico"><?= icon('bot', 18) ?></span>
          <div class="opt-txt"><b>Preferencias de respuesta</b><em>Estilo y formato</em></div>
          <button type="button" class="sel-btn" data-open="prefs-modal"><?= icon('sliders', 15) ?>Configurar</button>
        </div>
        <div class="opt-row opt-col">
          <span class="opt-ico"><?= icon('sparkles', 18) ?></span>
          <div class="opt-txt"><b>Instrucciones para la IA</b><em>Indicaciones adicionales</em></div>
          <button type="button" class="sel-btn" id="instr-toggle"><?= icon('plus', 15) ?>Agregar</button>
          <textarea class="f-input instr" name="instructions" rows="3" maxlength="6000" placeholder="Ej: responde con ejemplos de mi experiencia en AWS y menciona métricas del CV." hidden></textarea>
        </div>
        <div class="f-sec">Extra</div>
        <label class="opt-row">
          <span class="opt-ico"><?= icon('zap', 18) ?></span>
          <div class="opt-txt"><b data-auto-name>Respuesta automática</b><em data-auto-desc>Responde las preguntas automáticamente</em></div>
          <input type="checkbox" name="auto_answer"><i class="switch"></i>
        </label>
        <label class="opt-row">
          <span class="opt-ico"><?= icon('transcript', 18) ?></span>
          <div class="opt-txt"><b>Guardar transcripción</b><em>Puede requerir consentimiento</em></div>
          <input type="checkbox" name="save_transcript"><i class="switch"></i>
        </label>
        <p class="c-error" id="edit-error" hidden></p>
        <div class="m-actions">
          <button type="button" class="btn-dark" data-step-go="1">Atrás</button>
          <button type="submit" class="btn-light">Actualizar sesión</button>
        </div>
      </div>
    </div>
  </form>
</div>

<!-- ======================= EXIT CONFIRM ======================= -->
<div class="modal" id="exit-modal" hidden>
  <div class="mcard mcard-sm">
    <h2>¿Finalizar la sesión?</h2>
    <p class="c-text" id="exit-text">Se detendrá la transcripción y la sesión pasará a <b>Finalizada</b>. Podrás revisar la transcripción después.</p>
    <div class="m-actions">
      <button class="btn-dark" data-close>Seguir en la sesión</button>
      <button class="btn-danger" id="btn-end">Finalizar sesión</button>
    </div>
  </div>
</div>

<!-- answer card template -->
<template id="tpl-answer">
  <article class="ans">
    <h3 class="ans-q"></h3>
    <div class="ans-body"></div>
    <div class="ans-foot">
      <div class="ans-tools">
        <button data-ans="copy" title="Copiar" aria-label="Copiar"><?= icon('copy', 16) ?></button>
        <button data-ans="up" title="Útil" aria-label="Útil"><?= icon('thumb-up', 16) ?></button>
        <button data-ans="down" title="No útil" aria-label="No útil"><?= icon('thumb-down', 16) ?></button>
      </div>
      <span class="ans-meta"></span>
    </div>
  </article>
</template>

<div class="toast" id="toast" role="status" aria-live="polite"></div>
<?php if (!empty($boot['voice_lab'])): ?>
<dialog class="mobile-sheet" id="voice-lab" aria-label="Prueba de voz">
  <strong>Muestra de voz · Prueba local</strong>
  <p>Lee durante 30 segundos. Esta prueba mide el nivel de sonido, todavía no identifica personas. El audio se queda en esta pestaña hasta eliminarlo, iniciar la sesión o salir.</p>
  <blockquote>En un proyecto reciente tuve que analizar un problema que afectaba a distintos equipos. Primero escuché a las personas involucradas. Después revisé la información disponible, comparé alternativas y expliqué los riesgos de cada decisión. Para comprobar el resultado, definimos juntos una prueba que reflejara el uso cotidiano del sistema. ¿Qué aprendí de esa experiencia? Que una buena solución también debe ser fácil de explicar y mantener.</blockquote>
  <progress max="30" value="0"></progress>
  <output aria-live="polite">Listo para comenzar</output>
  <button id="record-voice">Grabar mi voz</button>
  <button id="keep-voice" disabled>Conservar solo en esta pestaña</button>
  <button id="erase-voice">Cancelar y borrar</button>
</dialog>
<script src="<?= h(asset('/assets/voice-lab.js')) ?>" defer></script>
<?php endif; ?>
<script>window.BOOT = <?= json_encode($boot, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?>;</script>
<script src="<?= h(asset('/assets/notes.js')) ?>" defer></script>
<script src="<?= h(asset('/assets/call.js')) ?>" data-worklet="<?= h(asset('/assets/pcm-worklet.js')) ?>" defer></script>
</body>
</html>
