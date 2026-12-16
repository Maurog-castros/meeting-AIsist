/* Asistente — sesión en vivo
 * Captura la pestaña/ventana de la llamada (getDisplayMedia) y el micrófono,
 * transcribe ambos por el gateway STT (WebSocket tipo Deepgram) y pide
 * respuestas sugeridas a /stream.php (SSE). */
(() => {
  'use strict';
  const BOOT = window.BOOT;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const csrf = $('meta[name="csrf"]').content;
  const body = document.body;

  const S = {
    session: BOOT.session,
    prefs: BOOT.prefs,
    device: 'tab',
    connected: false,
    share: null,          // MediaStream (display)
    mic: null,            // MediaStream (microphone)
    micMuted: false,
    audio: null,          // AudioContext
    stt: { interviewer: null, you: null },
    buf: { interviewer: '', you: '' },     // finals of the current utterance
    interim: { interviewer: '', you: '' },
    lines: [],            // {role, text, ts}
    answers: [],          // {q, body, raw, ts, meta, error, streaming}
    notes: [],            // meeting / class: {text, ts}
    idx: -1,
    busy: false,
    queuedAuto: false,
    attachShot: false,
    log: [],
    startedAt: BOOT.session.started_at,
    timeUp: false,
  };

  // ---------------------------------------------------------------- utils
  let toastT;
  function toast(msg, err = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('err', err);
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function status(msg, err = false) {
    const p = $('#status-pill');
    if (!msg) { p.hidden = true; return; }
    p.textContent = msg;
    p.classList.toggle('err', err);
    p.hidden = false;
  }
  async function api(action, data) {
    const r = await fetch('/api.php?action=' + action, {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: action === 'log_messages' || action === 'end_session',
      headers: { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify(data || {}),
    });
    let j = {};
    try { j = await r.json(); } catch (_) { /* ignore */ }
    if (!r.ok || !j.ok) throw new Error(j.error || 'Error ' + r.status);
    return j;
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hhmm = (ts) => new Date(ts * 1000).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  const now = () => Math.floor(Date.now() / 1000);
  const KIND = { interview: 'Entrevista', regular: 'Regular', mock: 'Práctica', meeting: 'Reunión', class: 'Clase' };
  // Meeting / class (like the desktop app): every phrase of the others may become a
  // live note; a question addressed to you gets a suggested answer instead.
  const isMeeting = () => S.session.kind === 'meeting' || S.session.kind === 'class';
  const isClass = () => S.session.kind === 'class';
  const themLabel = () => (isClass() ? 'Clase' : isMeeting() ? 'Otros' : S.device === 'mic' ? 'Llamada' : 'Entrevistador');
  const stripThink = (t) => String(t || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').trim();
  const LANG = { es: 'Español', en: 'Inglés' };
  const THEME = { dark: 'Oscuro', light: 'Claro', auto: 'Automático' };

  // Minimal, safe markdown: code fences, lists, **bold**, `code`, paragraphs.
  function md(src) {
    const out = [];
    const parts = String(src).split(/```/);
    parts.forEach((part, i) => {
      if (i % 2 === 1) {
        const code = part.replace(/^[\w+-]*\n/, '');
        out.push('<pre><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>');
        return;
      }
      let list = null;
      const flush = () => { if (list) { out.push(`<${list.t}>` + list.items.map((x) => `<li>${x}</li>`).join('') + `</${list.t}>`); list = null; } };
      const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
      part.split('\n').forEach((line) => {
        const l = line.trim();
        let m;
        if ((m = l.match(/^(?:[-•*])\s+(.*)$/))) {
          if (!list || list.t !== 'ul') { flush(); list = { t: 'ul', items: [] }; }
          list.items.push(inline(m[1]));
        } else if ((m = l.match(/^\d+[.)]\s+(.*)$/))) {
          if (!list || list.t !== 'ol') { flush(); list = { t: 'ol', items: [] }; }
          list.items.push(inline(m[1]));
        } else if (l === '') {
          flush();
        } else {
          flush();
          out.push('<p>' + inline(l.replace(/^#+\s*/, '')) + '</p>');
        }
      });
      flush();
    });
    return out.join('');
  }

  // ---------------------------------------------------------------- prefs
  let saveT;
  let privacyEpoch = 0;
  function resetLog() {
    privacyEpoch++;
    S.log.length = 0;
  }
  function savePrefs(partial) {
    Object.assign(S.prefs, partial);
    applyPrefs();
    clearTimeout(saveT);
    saveT = setTimeout(() => api('save_prefs', { id: S.session.id, prefs: S.prefs }).catch((e) => toast(e.message, true)), 400);
  }
  function applyPrefs() {
    const p = S.prefs;
    if (!p.save_transcript) { resetLog(); S.privateInterval = true; }
    if (!p.auto_answer && activeRequest?.automatic) cancelAnswer();
    $('#keep-log').checked = p.save_transcript;
    $('#mobile-theme').value = p.theme;
    $('#mobile-lang').value = S.session.language;
    $('#size-label').textContent = ({s:'75%',m:'85%',l:'100%',xl:'120%'})[p.text_size];
    $('#mobile-auto').textContent = p.auto_answer ? 'Auto · Sí' : 'Auto · No';
    $('#mobile-auto').setAttribute('aria-pressed', String(p.auto_answer));
    body.classList.remove('ts-s', 'ts-m', 'ts-l', 'ts-xl', 'theme-light', 'theme-dark');
    body.classList.add('ts-' + p.text_size);
    const light = p.theme === 'light' || (p.theme === 'auto' && matchMedia('(prefers-color-scheme: light)').matches);
    body.classList.add(light ? 'theme-light' : 'theme-dark');
    document.documentElement.style.setProperty('--op', p.opacity);
    $$('[data-pref]').forEach((b) => b.classList.toggle('sel', String(p[b.dataset.pref]) === b.dataset.value));
    $$('[data-lang]').forEach((b) => b.classList.toggle('sel', b.dataset.lang === S.session.language));
    $$('[data-label="theme"]').forEach((e) => { e.textContent = THEME[p.theme]; });
    $$('[data-label="language"]').forEach((e) => { e.textContent = LANG[S.session.language] || 'Español'; });
    $$('[data-toggle="auto_answer"]').forEach((c) => { c.checked = p.auto_answer; });
    $$('[data-toggle-btn="auto_answer"]').forEach((b) => b.classList.toggle('on', p.auto_answer));
    $$('[data-auto-label]').forEach((e) => { e.textContent = p.auto_answer ? (isMeeting() ? 'activas' : 'activa') : (isMeeting() ? 'apagadas' : 'apagada'); });
    $$('[data-auto-name]').forEach((e) => { e.textContent = isMeeting() ? 'Notas en vivo' : 'Respuesta automática'; });
    $$('[data-auto-desc]').forEach((e) => { e.textContent = isMeeting() ? 'Anota ideas y pendientes, y te sugiere qué decir cuando te preguntan a ti' : 'Responde las preguntas automáticamente'; });
  }

  function renderCallInfo() {
    const s = S.session;
    const el = $('#call-info');
    body.classList.toggle('meeting', isMeeting());
    $('#notes-box').hidden = !isMeeting();
    $('#answers-empty-text').innerHTML = isMeeting()
      ? 'Cuando alguien te pregunte a ti, aquí verás qué responder.<br>Pulsa <b>Respuesta</b> (Ctrl+Enter) para pedir una sugerencia en cualquier momento.'
      : 'Las respuestas sugeridas aparecerán aquí.<br>Pulsa <b>Respuesta</b> (Ctrl+Enter) o deja activa la respuesta automática.';
    if (small.matches) {
      $('#transcript-empty').textContent = 'Aquí aparecerá lo que se escuche.';
      $('#answers-empty-text').textContent = isMeeting() ? 'Aquí aparecerán tus sugerencias.' : 'Pulsa Responder después de una pregunta o escribe por chat.';
    }
    $('#exit-text').innerHTML = isMeeting()
      ? `Se detendrá la transcripción y se generará el <b>resumen</b> con ${isClass() ? 'ideas principales y tareas' : 'ideas, decisiones y pendientes'}, que se recordarán en ${isClass() ? 'las próximas clases' : 'las próximas reuniones'}.`
      : 'Se detendrá la transcripción y la sesión pasará a <b>Finalizada</b>. Podrás revisar la transcripción después.';
    if (!S.prefs.save_transcript || S.privateInterval) $('#exit-text').textContent = 'Finalizar detiene la escucha. El contenido sin guardado no se incluirá en el historial ni en un resumen automático.';
    renderNotes();
    if (s.kind === 'regular') {
      el.innerHTML = `Esta es una llamada <b>Regular</b> con "<b>${esc(s.company)}</b>".`;
    } else if (isMeeting()) {
      el.innerHTML = `Esta es una <b>${KIND[s.kind]}</b>: "<b>${esc(s.company)}</b>". Tomaré notas en vivo y, si te preguntan a ti${S.prefs.user_name ? ' (<b>' + esc(S.prefs.user_name) + '</b>)' : ''}, te sugeriré qué responder.`;
    } else {
      el.innerHTML = `Esta es una sesión de <b>${KIND[s.kind]}</b>` + (s.role ? ` para el cargo "<b>${esc(s.role)}</b>"` : '') + ` en "<b>${esc(s.company)}</b>".`;
    }
    $('.tb-title').textContent = s.company + (s.role && !isMeeting() ? ' / ' + s.role : '');
    document.title = 'Sesión en vivo · ' + s.company + ' · Asistente';
  }

  // ---------------------------------------------------------------- menus
  document.addEventListener('click', (e) => {
    const trig = e.target.closest('[data-dd]');
    const inside = e.target.closest('.dd-menu');
    $$('.dd-menu.open').forEach((m) => {
      if ((!trig || m.id !== trig.dataset.dd) && !(inside === m && e.target.closest('.dd-check, .dd-toggle, .dd-steps'))) m.classList.remove('open');
    });
    if (trig) document.getElementById(trig.dataset.dd).classList.toggle('open');
  });
  function openModal(id) {
    const m = document.getElementById(id);
    m.hidden = false;
    if (id === 'prefs-modal') openPrefsModal();
    if (id === 'edit-modal') openEditModal();
  }
  function closeTopModal() {
    const open = $$('.modal').filter((m) => !m.hidden && m.id !== 'connect-modal');
    if (open.length) open[open.length - 1].hidden = true;
  }
  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) { e.preventDefault(); $$('.dd-menu.open').forEach((m) => m.classList.remove('open')); openModal(o.dataset.open); }
    const c = e.target.closest('[data-close]');
    if (c) { const m = c.closest('.modal'); if (m && m.id !== 'connect-modal') m.hidden = true; }
  });
  $$('.modal').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m && m.id !== 'connect-modal') m.hidden = true; }));

  // pref buttons inside session menu
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pref][data-value]');
    if (b && b.closest('.dd-menu')) savePrefs({ [b.dataset.pref]: b.dataset.value });
    const l = e.target.closest('[data-lang]');
    if (l) setLanguage(l.dataset.lang);
    const t = e.target.closest('[data-toggle-btn="auto_answer"]');
    if (t) savePrefs({ auto_answer: !S.prefs.auto_answer });
  });
  $$('[data-toggle="auto_answer"]').forEach((c) => c.addEventListener('change', () => savePrefs({ auto_answer: c.checked })));

  async function setLanguage(lang) {
    if (lang === S.session.language) return;
    try {
      await api('update_session', { id: S.session.id, language: lang });
      S.session.language = lang;
      applyPrefs();
      toast('Idioma: ' + LANG[lang]);
      if (S.connected) await startStt().catch(err=>reconnect(err.message));
    } catch (e) { toast(e.message, true); }
  }

  // ---------------------------------------------------------------- connect modal
  const DEVICE = {
    tab: { label: 'Pestaña del navegador', icon: 'globe' },
    window: { label: 'App de escritorio (ventana)', icon: 'monitor' },
    mic: { label: 'Solo micrófono (teléfono)', icon: 'phone' },
  };
  function setDevice(d) {
    S.device = d;
    $('#device-label').textContent = DEVICE[d].label;
    $$('[data-device]').forEach((b) => b.classList.toggle('sel', b.dataset.device === d));
  }
  // The phone/mic option is added to the device menu on the fly.
  (() => {
    const menu = $('#device-menu');
    const b = document.createElement('button');
    b.dataset.device = 'mic';
    b.innerHTML = $('[data-app="phone"] .i').outerHTML + 'Solo micrófono (teléfono)' + $('[data-device="tab"] .i:last-child').outerHTML;
    menu.appendChild(b);
  })();
  document.addEventListener('click', (e) => {
    const d = e.target.closest('[data-device]');
    if (d) { setDevice(d.dataset.device); $('#device-menu').classList.remove('open'); }
  });
  const APP_HINT = {
    zoom: 'Zoom: únete desde el navegador (enlace «Únete desde tu navegador») y comparte esa pestaña con audio. Si usas la app de escritorio, elige «App de escritorio (ventana)».',
    teams: 'Teams: abre la reunión en teams.microsoft.com en otra pestaña y compártela con audio. Con la app de escritorio, elige «App de escritorio (ventana)».',
    meet: 'Google Meet: abre la reunión en otra pestaña de Chrome y, al conectar, elige esa pestaña con «Compartir audio de la pestaña» activado.',
    webex: 'Webex: únete desde el navegador y comparte esa pestaña con audio.',
    phone: 'Teléfono: pon la llamada en altavoz cerca del computador. El asistente escuchará por tu micrófono (no hace falta compartir pestaña).',
  };
  $$('[data-app]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-app]').forEach((x) => x.classList.toggle('on', x === b));
    const hint = $('#app-hint');
    hint.textContent = APP_HINT[b.dataset.app];
    hint.hidden = false;
    if (b.dataset.app === 'phone') setDevice('mic');
    else if (S.device === 'mic') setDevice('tab');
  }));

  function connectError(msg) {
    const e = $('#connect-error');
    e.textContent = msg;
    e.hidden = !msg;
  }

  $('#btn-connect').addEventListener('click', connect);
  async function beginSession() {
    clearTimeout(saveT);
    S.prefs.save_transcript = $('#keep-log').checked;
    await api('save_prefs', { id:S.session.id, prefs:S.prefs });
    const st = await api('start_session', { id:S.session.id });
    S.startedAt = st.started_at || S.startedAt || now();
    S.session.status = 'live';
    if (S.prefs.model) await api('models').catch(()=>{});
    renderCallInfo();
  }
  $('#text-only').onclick = async () => {
    $('#btn-connect').disabled = $('#text-only').disabled = true;
    try {
      await beginSession();
      $('#connect-modal').hidden = true;
      body.classList.remove('phase-connect');
      startTimer();
      toggleChat(true);
    } catch (err) { connectError(err.message); }
    finally { $('#btn-connect').disabled = $('#text-only').disabled = false; }
  };
  async function connect() {
    const btn = $('#btn-connect');
    connectError('');
    btn.disabled = $('#text-only').disabled = true;
    let share = null, mic = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Sin acceso al micrófono. Usa HTTPS o continúa por texto.');
      if (S.device !== 'mic') {
        try {
          share = await navigator.mediaDevices.getDisplayMedia({
            video: { displaySurface: S.device === 'tab' ? 'browser' : 'window', frameRate: 15 },
            audio: { echoCancellation: false, noiseSuppression: false, suppressLocalAudioPlayback: false },
            preferCurrentTab: false,
            selfBrowserSurface: 'exclude',
            systemAudio: 'include',
            surfaceSwitching: 'include',
          });
        } catch (err) {
          throw new Error('No se compartió ninguna pestaña o ventana.');
        }
        if (!share.getAudioTracks().length) {
          share.getTracks().forEach((t) => t.stop());
          throw new Error(S.device === 'tab'
            ? 'Se compartió sin audio. Vuelve a conectar y deja activo «Compartir audio de la pestaña».'
            : 'Se compartió sin audio. En «Ventana» activa «Compartir audio del sistema» (solo Windows) o comparte la pestaña de la llamada.');
        }
      }

      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch (_) {
        if (S.device === 'mic') throw new Error('Necesito acceso al micrófono para escuchar la llamada.');
        toast('Sin micrófono: solo se transcribirá la llamada.', true);
      }
      await beginSession();
      S.micMuted = false;
      $('#btn-mic').classList.remove('muted');
      mic?.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (S.mic === mic && S.device === 'mic') reconnect('El micrófono se desconectó.');
      });
      S.share = share;
      S.mic = mic;
      if (share) {
        const v = $('#share-video');
        v.srcObject = share;
        body.classList.add('has-video');
        share.getVideoTracks()[0]?.addEventListener('ended', onShareEnded);
      }
      if (!await startStt()) return;
      S.connected = true;
      lastSound = Date.now();
      $('#connect-modal').hidden = true;
      body.classList.remove('phase-connect');
      $('#btn-share').classList.toggle('on', !!share);
      $('#btn-mic').classList.toggle('on', !!mic);
      startTimer();
    } catch (e) {
      [mic,share].forEach(s => s?.getTracks().forEach(t=>t.stop()));
      stopAll();
      connectError(e.message);
    } finally {
      btn.disabled = $('#text-only').disabled = false;
    }
  }

  function onShareEnded() {
    status('Dejaste de compartir la llamada. Vuelve a conectar para seguir.', true);
    stopAll();
    S.connected = false;
    body.classList.add('phase-connect');
    body.classList.remove('has-video');
    $('#btn-connect').innerHTML = $('#btn-connect').innerHTML.replace('Conectar', 'Reconectar');
    $('#connect-modal').hidden = false;
  }

  // ---------------------------------------------------------------- audio + STT
  // AudioWorklet (PCM16 + echo filter on the mic): assets/pcm-worklet.js,
  // cache-busted URL from the data-worklet attribute of this script tag.
  const WORKLET_URL = (document.currentScript && document.currentScript.dataset.worklet) || '/assets/pcm-worklet.js';

  const echoGateOn = () => { try { return localStorage.getItem('echoGate') !== 'off'; } catch (_) { return true; } };

  let sttCfg = null, audioGeneration = 0;
  async function startStt() {
    stopStt();
    const generation = ++audioGeneration;
    const ticket = await api('stt_config', { id:S.session.id });
    if (generation !== audioGeneration) return false;
    sttCfg = ticket;
    if (!S.audio) {
      S.audio = new AudioContext({ sampleRate: 16000 });
      await S.audio.audioWorklet.addModule(WORKLET_URL);
      if (generation !== audioGeneration) return false;
    }
    if (S.audio.state === 'suspended') await S.audio.resume();
    if (generation !== audioGeneration) return false;
    if (S.audio.state !== 'running') throw new Error('Audio en pausa. Vuelve a conectar.');
    // Phone mode: the microphone hears the other side, so it feeds the interviewer channel.
    const plan = S.device === 'mic'
      ? [['interviewer', S.mic]]
      : [['interviewer', S.share], ['you', S.mic]];
    let callSrc = null; // the call's audio: echo reference for the mic
    for (const [role, stream] of plan) {
      if (!stream || !stream.getAudioTracks().length) continue;
      const stt = makeStt(role);
      stt.open();
      const src = S.audio.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      // The mic gets the call as a second input and mutes the interviewer's
      // voice leaking through the speakers (off: localStorage.echoGate = 'off').
      const echoGate = role === 'you' && !!callSrc && echoGateOn();
      const node = new AudioWorkletNode(S.audio, 'pcm16', { numberOfInputs: echoGate ? 2 : 1, processorOptions: { echoGate } });
      if (role === 'interviewer') callSrc = src;
      if (echoGate) callSrc.connect(node, 0, 1);
      node.port.onmessage = (ev) => {
        if (role === 'you' && S.micMuted) return;
        stt.send(ev.data.pcm);
        if (role === 'interviewer') meter(ev.data.rms);
      };
      // Keep the graph pulled without playing anything back.
      const mute = S.audio.createGain();
      mute.gain.value = 0;
      src.connect(node);
      node.connect(mute).connect(S.audio.destination);
      stt.nodes = [src, node, mute];
      S.stt[role] = stt;
    }
    return true;
  }
  function stopStt() {
    for (const role of ['interviewer', 'you']) {
      const s = S.stt[role];
      if (!s) continue;
      s.close();
      (s.nodes || []).forEach((n) => { try { n.disconnect(); } catch (_) { /* ignore */ } });
      S.stt[role] = null;
    }
  }
  function reconnect(reason) {
    stopAll();
    body.classList.add('phase-connect');
    $('#connect-modal').hidden = false;
    connectError(reason);
  }
  function stopAll(stopTracks = true) {
    cancelAnswer();
    S.connected = false;
    audioGeneration++;
    sttCfg = null;
    S.buf = {interviewer:'',you:''};
    S.interim = {interviewer:'',you:''};
    S.audio?.close().catch(()=>{});
    S.audio = null;
    stopStt();
    if (stopTracks) {
      [S.share, S.mic].forEach((st) => st && st.getTracks().forEach((t) => t.stop()));
      S.share = S.mic = null;
    }
  }

  function makeStt(role) {
    const RETRY = [1000, 2000, 4000, 8000, 15000];
    const p = new URLSearchParams({
      model: sttCfg.model || 'nova-2',
      language: S.session.language || 'es',
      detect_language: 'false', // pinned: switched by hand (menu or Ctrl+Shift+L)
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
      interim_results: 'true',
      smart_format: 'true',
      punctuate: 'true',
      endpointing: '300',
      utterance_end_ms: '1000',
      suggest: 'off',
    });
    const url = sttCfg.url + '?' + p.toString();
    const c = {
      ws: null, want: false, attempt: 0, ka: null, retry: null, nodes: [],
      open() { this.want = true; this.connect(); },
      async connect() {
        clearTimeout(this.retry);
        let ws;
        try {
          const grant = (this.ws || (role === 'you' && sttCfg.expires_at))
            ? await api('stt_config', {id:S.session.id}) : sttCfg;
          if (!this.want) return;
          ws = new WebSocket(url, ['token', grant.token]);
        } catch (err) {
          if (this.want) reconnect('No se pudo reanudar la transcripción. Vuelve a conectar.');
          return;
        }
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => {
          if (!this.want || this.ws !== ws) { ws.close(); return; }
          this.attempt = 0;
          this.ka = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'KeepAlive' })); }, 8000);
          if (role === 'interviewer') status('');
        };
        ws.onmessage = (ev) => {
          if (this.ws !== ws || !this.want || (S.device === 'mic' && S.micMuted)) return;
          let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
          if (m.type === 'UtteranceEnd') { onUtterance(role); return; }
          if (m.type !== 'Results') return;
          const t = m.channel && m.channel.alternatives && m.channel.alternatives[0] && m.channel.alternatives[0].transcript;
          if (t) {
            if (m.is_final) { S.buf[role] = (S.buf[role] + ' ' + t).trim(); S.interim[role] = ''; }
            else S.interim[role] = t;
            renderLive(role);
          }
          if (m.speech_final) onUtterance(role);
        };
        ws.onclose = () => {
          clearInterval(this.ka);
          if (this.ws !== ws || !this.want) return;
          const d = RETRY[Math.min(this.attempt++, RETRY.length - 1)];
          if (role === 'interviewer') status('Reconectando transcripción…');
          this.retry = setTimeout(() => this.want && this.connect(), d);
        };
        this.ws = ws;
      },
      send(buf) { if (this.ws && this.ws.readyState === 1) this.ws.send(buf); },
      close() {
        this.want = false;
        clearTimeout(this.retry);
        clearInterval(this.ka);
        if (this.ws) {
          if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: 'CloseStream' }));
          this.ws.close();
        }
        this.ws = null;
      },
    };
    return c;
  }

  const bars = $$('#meter i');
  let lastSound = 0;
  function meter(rms) {
    if (rms > .008) lastSound = Date.now();
    const lv = Math.min(1, rms * 8);
    bars.forEach((b, i) => { b.style.height = Math.max(4, Math.min(18, 4 + lv * (14 + i * 6))) + 'px'; });
  }

  // ---------------------------------------------------------------- transcript
  const tBox = $('#transcript');
  const liveEl = {};
  function nearBottom(el) { return el.scrollHeight - el.scrollTop - el.clientHeight < 80; }
  function lineEl(role, text, ts, interim) {
    const d = document.createElement('div');
    d.className = 'tl tl-' + (role === 'you' ? 'you' : 'them') + (interim ? ' interim' : '');
    d.innerHTML = `<p>${esc(text)}</p><small>${role === 'you' ? 'Tú' : themLabel()} · ${hhmm(ts)}</small>`;
    return d;
  }
  function addLine(role, text, ts = now(), log = true) {
    $('#transcript-empty').hidden = true;
    const stick = nearBottom(tBox);
    S.lines.push({ role, text, ts });
    const el = lineEl(role, text, ts, false);
    if (liveEl[role]) tBox.insertBefore(el, liveEl[role]); else tBox.appendChild(el);
    if (stick) tBox.scrollTop = tBox.scrollHeight;
    if (log) queueLog(role === 'you' ? 'you' : 'interviewer', text);
  }
  function renderLive(role) {
    const text = (S.buf[role] + ' ' + S.interim[role]).trim();
    const stick = nearBottom(tBox);
    if (!text) { liveEl[role]?.remove(); liveEl[role] = null; return; }
    $('#transcript-empty').hidden = true;
    const el = lineEl(role, text, now(), true);
    if (liveEl[role]) liveEl[role].replaceWith(el); else tBox.appendChild(el);
    liveEl[role] = el;
    if (stick) tBox.scrollTop = tBox.scrollHeight;
  }
  function onUtterance(role) {
    const text = (S.buf[role] + ' ' + S.interim[role]).trim();
    S.buf[role] = ''; S.interim[role] = '';
    liveEl[role]?.remove(); liveEl[role] = null;
    if (!text) return;
    const tail = S.lines.at(-1);
    if (!isMeeting() && tail?.role === role && tail.text === text && now()-tail.ts<2) return;
    addLine(role, text);
    if (role !== 'interviewer' || !S.prefs.auto_answer) return;
    const previous = S.lines.at(-2);
    if (!isMeeting() && previous?.role === 'interviewer' && now()-previous.ts <= 20 &&
        /has trabajado[? .]*$/i.test(previous.text)) { autoAnswer(); return; }
    if (isMeeting() ? text.split(/\s+/).length >= 3 : looksLikeQuestion(text)) autoAnswer();
  }
  // Cheap pre-filter before asking the model (which still decides with "—").
  const Q_CUES = /\b(qu[eé]|c[oó]mo|cu[aá]l(es)?|cu[aá]nto|cu[aá]ndo|d[oó]nde|por ?qu[eé]|para qu[eé]|qui[eé]n|cu[eé]nta(me|nos)?|expl[ií]ca(me|nos)?|descr[ií]be(me)?|h[aá]bla(me|nos)|dime|danos|comenta(me)?|podr[ií]as|puedes|has (trabajado|usado|tenido)|tienes experiencia|what|how|why|which|when|where|who|tell me|describe|explain|walk me|can you|could you|have you|do you)\b/i;
  function looksLikeQuestion(text) {
    if (/^(?:hola[, ]*)?¿?(?:me escuchas|qué tal|cómo estás|has trabajado|cierto|ok|ya|sí|se escucha bien)[?!. ]*$/i.test(text)) return false;
    if (/¿?qué (?:estamos buscando|buscamos|están buscando ellos)\?\s*(?:pues |una? )/i.test(text)) return false;
    if (/^(?:te explico|te cuento|te voy a comentar)\b/i.test(text) && !text.includes('?')) return false;
    if (/^(?:¿?y con |¿?y en |con[ií]a |con io |con ia )/i.test(text)) return true;
    if (text.split(/\s+/).length < 2 && !text.includes('?')) return false;
    return /[?¿]/.test(text) || Q_CUES.test(text);
  }
  function transcriptText() {
    const who = (r) => (r === 'you' ? 'Tú' : isMeeting() ? themLabel() : 'Entrevistador');
    const lines = S.lines.slice(-24).map((l) => `${who(l.role)}: ${l.text}`);
    const prior = S.lines.at(-2), current = S.lines.at(-1);
    if (!isMeeting() && prior?.role === 'interviewer' && current.role === prior.role &&
        current.ts-prior.ts <= 20 && /has trabajado[? .]*$/i.test(prior.text)) {
      lines.splice(-2,2,lines.at(-2).replace(/[? .]+$/,'')+' '+current.text);
    }
    for (const r of ['interviewer', 'you']) {
      const pending = (S.buf[r] + ' ' + S.interim[r]).trim();
      if (pending) lines.push(`${who(r)}: ${pending}`);
    }
    return lines.join('\n');
  }

  // ---------------------------------------------------------------- log
  function queueLog(role, content, meta) {
    if (S.prefs.save_transcript) S.log.push({ role, content, meta });
  }
  async function flushLog() {
    if (!S.prefs.save_transcript || !S.log.length) return;
    const epoch = privacyEpoch;
    const items = S.log.splice(0, 50);
    try { await api('log_messages', { id: S.session.id, items }); }
    catch (_) { if (S.prefs.save_transcript && epoch === privacyEpoch) S.log.unshift(...items); }
  }
  setInterval(flushLog, 5000);

  // ---------------------------------------------------------------- answers
  const aBox = $('#answers');
  const tpl = $('#tpl-answer');
  function parseAnswer(raw) {
    const text = raw.replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').replace(/^\s+/, '');
    const m = text.match(/^PREGUNTA:\s*([^\n]*)(\n|$)/i);
    if (m) return { q: m[1].trim(), body: text.slice(m[0].length).trim(), headerDone: !!m[2] };
    if (/^P(R(E(G(U(N(T(A)?)?)?)?)?)?)?$/i.test(text)) return { q: '', body: '', headerDone: false };
    return { q: '', body: text.trim(), headerDone: true };
  }
  function renderAnswer() {
    const a = S.answers[S.idx];
    $('#answers-empty').hidden = !!a;
    $$('.ans', aBox).forEach((e) => e.remove());
    $('#ans-count').textContent = S.answers.length ? `${S.idx + 1} / ${S.answers.length}` : '';
    if (!a) return;
    const el = tpl.content.firstElementChild.cloneNode(true);
    el.querySelector('.ans-q').textContent = a.q || (a.streaming ? '…' : 'Respuesta');
    const b = el.querySelector('.ans-body');
    if (a.error) b.innerHTML = `<p class="ans-err">${esc(a.error)}</p>`;
    else b.innerHTML = md(a.body) + (a.streaming ? '<span class="cursor"></span>' : '');
    el.querySelector('.ans-meta').textContent = `${a.meta} · ${hhmm(a.ts)}`;
    if (a.vote) el.querySelector(`[data-ans="${a.vote}"]`)?.classList.add('sel');
    aBox.appendChild(el);
  }
  aBox.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ans]');
    const a = S.answers[S.idx];
    if (!b || !a) return;
    if (b.dataset.ans === 'copy') {
      try { await navigator.clipboard.writeText((a.q ? a.q + '\n\n' : '') + a.body); toast('Respuesta copiada'); }
      catch (_) { toast('No se pudo copiar', true); }
      return;
    }
    a.vote = a.vote === b.dataset.ans ? null : b.dataset.ans;
    renderAnswer();
    if (a.vote) toast('¡Gracias por tu opinión!');
  });
  // ---------------------------------------------------------------- live notes (meeting / class)
  const nBox = $('#notes');
  function renderNotes() {
    if (!nBox) return;
    const stick = nearBottom(nBox);
    nBox.innerHTML = S.notes.length
      ? S.notes.map((n) => `<div class="note"><span>${esc(n.text)}</span><small>${hhmm(n.ts)}</small></div>`).join('')
      : `<p class="pnl-empty">${isClass() ? 'Las ideas principales, ejemplos y tareas de la clase aparecerán aquí.' : 'Las ideas, pendientes y decisiones de la conversación aparecerán aquí.'}</p>`;
    $('#notes-count').textContent = S.notes.length ? String(S.notes.length) : '';
    if (stick) nBox.scrollTop = nBox.scrollHeight;
  }
  function addNote(raw, ts = now(), log = true) {
    const N = window.Notes;
    const text = N ? N.firstNote(raw) : String(raw).split('\n')[0].trim();
    if (!text || /^[—–-]+$/.test(text)) return;
    if (log && N && N.isRepeatedNote(text, S.notes.slice(-30).map((n) => n.text), BOOT.open_items || [])) return;
    S.notes.push({ text, ts });
    renderNotes();
    if (log) queueLog('note', text, isClass() ? 'Clase' : 'Reunión');
  }
  function lastThem() {
    for (let i = S.lines.length - 1; i >= 0; i--) if (S.lines[i].role === 'interviewer') return S.lines[i].text.slice(0, 180);
    return '';
  }

  function go(delta) {
    if (!S.answers.length) return;
    S.idx = Math.max(0, Math.min(S.answers.length - 1, S.idx + delta));
    renderAnswer();
  }

  let activeRequest;
  const latencies = [];
  function cancelAnswer() {
    activeRequest?.abort();
    activeRequest = null;
    S.queuedAuto = false;
    S.busy = false;
    S.answers = S.answers.filter(a => !a.streaming);
    S.idx = Math.min(S.idx, S.answers.length - 1);
    renderAnswer();
  }
  function autoAnswer() {
    if (!isMeeting() && activeRequest?.automatic) cancelAnswer();
    if (S.busy) { S.queuedAuto = true; return; }
    requestAnswer('auto');
  }

  async function requestAnswer(mode, opts = {}) {
    if (!S.connected && mode !== 'chat') { toast('Conecta la llamada primero', true); return; }
    if (S.timeUp) { toast('Se acabó el tiempo de la sesión gratis', true); return; }
    if (S.busy && mode === 'auto') { S.queuedAuto = true; return; }
    if (S.busy && activeRequest?.automatic) cancelAnswer();
    if (S.busy) { toast('Espera a que termine la respuesta'); return; }
    const controller = new AbortController();
    controller.automatic = mode === 'auto';
    activeRequest = controller;
    const start = performance.now();
    let first = true;
    S.busy = true;
    const meetingAuto = mode === 'auto' && isMeeting();
    const meta = meetingAuto ? 'Respuesta sugerida' : { auto: 'Automática', force: opts.image ? 'Captura' : 'Respuesta', chat: 'Chat' }[mode];
    const a = { q: opts.question || '', body: '', raw: '', ts: now(), meta, streaming: true, mode };
    const requestEpoch = privacyEpoch;
    const logAnswer = (...args) => { if (requestEpoch === privacyEpoch) queueLog(...args); };
    let shown = false;
    const show = () => {
      if (shown) return;
      shown = true;
      S.answers.push(a);
      S.idx = S.answers.length - 1;
    };
    if (mode !== 'auto') { show(); renderAnswer(); }
    try {
      const r = await fetch('/stream.php', {
        signal: controller.signal,
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: S.session.id, mode, transcript: transcriptText(), chat: opts.chat || '', image: opts.image || null }),
      });
      if (!r.body) throw new Error('Sin respuesta del servidor');
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let done = false;
      while (!done) {
        const { value, done: end } = await reader.read();
        if (controller.signal.aborted) return;
        if (end) break;
        buf += dec.decode(value, { stream: true });
        let k;
        while ((k = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, k).trim();
          buf = buf.slice(k + 2);
          if (!chunk.startsWith('data:')) continue;
          let j; try { j = JSON.parse(chunk.slice(5)); } catch (_) { continue; }
          if (j.error) {
            if (/minutos/.test(j.error)) { S.timeUp = true; }
            throw new Error(j.error);
          }
          if (j.notice) toast(j.notice);
          if (j.done) {
            if(j.model) $('#actual-model').textContent='Última respuesta · '+j.model;
            done = true; break;
          }
          if (j.t && meetingAuto) {
            // A note stays hidden until it is complete; a suggested answer streams.
            a.raw += j.t;
            const t = stripThink(a.raw);
            if (!shown && window.Notes && window.Notes.isReply(t)) { a.q = lastThem() || 'Te preguntan a ti'; show(); }
            if (shown) { a.body = window.Notes.replyBody(t); if (S.idx === S.answers.length - 1) renderAnswer(); }
            continue;
          }
          if (j.t) {
            a.raw += j.t;
            const p = parseAnswer(a.raw);
            if (mode === 'auto' && !shown) {
              const plain = a.raw.trim();
              if (/^[—–-]+$/.test(plain) || plain.length < 12) continue; // not a question (yet)
              show();
            }
            if (first && p.body) {
              first = false;
              latencies.push(Math.round(performance.now() - start));
              if (latencies.length > 100) latencies.shift();
              const ms = [...latencies].sort((a,b)=>a-b);
              console.debug('Respuesta web (ms)', {n:ms.length, p50:ms[Math.ceil(ms.length*.5)-1], p95:ms[Math.ceil(ms.length*.95)-1]});
            }
            if (p.q && !opts.question) a.q = p.q;
            a.body = p.body;
            if (shown && S.idx === S.answers.length - 1) renderAnswer();
          }
        }
      }
      a.streaming = false;
      if (meetingAuto) {
        const t = stripThink(a.raw);
        if (shown) {
          a.body = window.Notes.replyBody(t);
          renderAnswer();
          logAnswer('question', a.q, meta);
          logAnswer('answer', a.body, meta);
        } else if (t) {
          addNote(t);
        }
        return;
      }
      const p = parseAnswer(a.raw);
      if (!shown && p.body && !/^[—–-]*$/.test(p.body.trim())) show();
      if (mode === 'auto' && (!shown || /^[—–-]*$/.test(a.raw.trim()))) {
        if (shown) { S.answers.pop(); S.idx = S.answers.length - 1; renderAnswer(); }
      } else {
        if (!opts.question && p.q) a.q = p.q;
        a.body = p.body || a.body;
        if (!a.body && !a.q) { a.error = 'El modelo no devolvió respuesta.'; }
        renderAnswer();
        if (!a.error) {
          logAnswer('question', a.q || '(sin pregunta)', meta);
          logAnswer('answer', a.body, meta);
        }
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      a.streaming = false;
      a.error = e.message;
      if (meetingAuto && !shown && !S.timeUp) { status('Notas: ' + e.message, true); setTimeout(() => status(''), 4000); return; }
      if (!shown) show();
      renderAnswer();
      if (S.timeUp) status('Se acabó el tiempo de la sesión gratis. Mejora tu plan para sesiones sin límite.', true);
    } finally {
      if (activeRequest !== controller) return;
      activeRequest = null;
      S.busy = false;
      if (S.queuedAuto) { S.queuedAuto = false; queueMicrotask(() => S.prefs.auto_answer && requestAnswer('auto')); }
    }
  }

  // ---------------------------------------------------------------- screenshot + chat
  function grabFrame() {
    const v = $('#share-video');
    if (!v.videoWidth) return null;
    const scale = Math.min(1, 1600 / v.videoWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  }
  function screenshot() {
    const img = grabFrame();
    if (!img) { toast('No hay pantalla compartida para capturar', true); return; }
    toast('Analizando captura…');
    requestAnswer('force', { image: img, question: 'Captura de pantalla' });
  }
  function toggleChat(force) {
    const bar = $('#chatbar');
    const open = force !== undefined ? force : bar.hidden;
    bar.hidden = !open;
    body.classList.toggle('chat-open', open);
    if (open) $('#chat-input').focus();
  }
  function sendChat(withShot) {
    if (S.busy && !activeRequest?.automatic) { toast('Espera a que termine la respuesta'); return; }
    const input = $('#chat-input');
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    const img = withShot || S.attachShot ? grabFrame() : null;
    if ((withShot || S.attachShot) && !img) toast('Sin pantalla compartida: se envía sin captura', true);
    input.value = '';
    S.attachShot = false;
    $('[data-cmd="attach"]').classList.remove('on');
    queueLog('chat', text);
    requestAnswer('chat', { chat: text, image: img });
  }
  $('#chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); sendChat(false); }
  });

  // ---------------------------------------------------------------- commands
  const CMD = {
    answer: () => S.connected ? requestAnswer('force') : toggleChat(true),
    screenshot,
    chat: () => toggleChat(),
    'chat-send': () => sendChat(false),
    'chat-screenshot': () => sendChat(true),
    'chat-close': () => toggleChat(false),
    attach: (b) => { S.attachShot = !S.attachShot; b.classList.toggle('on', S.attachShot); toast(S.attachShot ? 'La captura se adjuntará al próximo mensaje' : 'Captura quitada'); },
    minimize: () => body.classList.toggle('minimized'),
    'collapse-transcript': () => body.classList.toggle('hide-transcript'),
    'expand-answers': () => body.classList.toggle('expand-answers'),
    'clear-transcript': () => { $$('.tl', tBox).forEach((e) => e.remove()); S.lines = []; liveEl.interviewer = liveEl.you = null; $('#transcript-empty').hidden = false; },
    'clear-answers': () => { S.answers = []; S.idx = -1; renderAnswer(); },
    prev: () => go(-1),
    next: () => go(1),
    'opacity-up': () => savePrefs({ opacity: Math.min(1, +(S.prefs.opacity + 0.05).toFixed(2)) }),
    'opacity-down': () => savePrefs({ opacity: Math.max(0.4, +(S.prefs.opacity - 0.05).toFixed(2)) }),
    'opacity-reset': () => savePrefs({ opacity: 0.92 }),
    exit: () => openModal('exit-modal'),
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    if (b && CMD[b.dataset.cmd]) CMD[b.dataset.cmd](b);
  });

  $('#btn-mic').addEventListener('click', () => {
    if (!S.mic) { toast(S.connected ? 'El micrófono no está conectado' : 'Conecta la llamada primero', true); return; }
    S.micMuted = !S.micMuted;
    if (S.device === 'mic' && S.micMuted) {
      S.buf.interviewer = S.interim.interviewer = '';
      liveEl.interviewer?.remove();
      liveEl.interviewer = null;
    }
    S.mic.getAudioTracks().forEach((t) => { t.enabled = !S.micMuted; });
    $('#btn-mic').classList.toggle('muted', S.micMuted);
    $('#btn-mic').classList.toggle('on', !S.micMuted);
    toast(S.micMuted ? 'Micrófono silenciado para la transcripción' : 'Micrófono activo');
  });
  $('#btn-share').addEventListener('click', () => {
    if (!S.connected) { $('#connect-modal').hidden = false; body.classList.add('phase-connect'); return; }
    toast(S.share ? 'Escuchando la pestaña compartida' : 'Escuchando por el micrófono (modo teléfono)');
  });

  document.addEventListener('keydown', (e) => {
    const typing = e.target.matches('input, textarea, select');
    if (e.key === 'Escape') {
      $$('.dd-menu.open').forEach((m) => m.classList.remove('open'));
      if ($$('.modal').some((m) => !m.hidden && m.id !== 'connect-modal')) closeTopModal();
      else if (!$('#chatbar').hidden) toggleChat(false);
      return;
    }
    if (!e.ctrlKey && !e.metaKey) return;
    if (e.key === 'Enter' && e.altKey) { e.preventDefault(); toggleChat(true); if ($('#chat-input').value.trim()) sendChat(true); return; }
    if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); screenshot(); return; }
    if (e.key === 'Enter') { e.preventDefault(); requestAnswer('force'); return; }
    if (e.code === 'Space' && e.shiftKey) { e.preventDefault(); toggleChat(); return; }
    if (e.shiftKey && (e.key === 'L' || e.key === 'l')) { e.preventDefault(); setLanguage(S.session.language === 'en' ? 'es' : 'en'); return; }
    if (typing) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    else if (e.key === 'Backspace' && e.shiftKey) { e.preventDefault(); CMD['clear-transcript'](); }
    else if (e.key === 'Backspace') { e.preventDefault(); CMD['clear-answers'](); }
  });

  // ---------------------------------------------------------------- drag overlay
  (() => {
    const ov = $('#overlay');
    const h = $('#drag-handle');
    let sx, sy, ox, oy, dragging = false;
    h.addEventListener('pointerdown', (e) => {
      const r = ov.getBoundingClientRect();
      ov.classList.add('dragged');
      ov.style.left = r.left + 'px';
      ov.style.top = r.top + 'px';
      sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top; dragging = true;
      h.setPointerCapture(e.pointerId);
    });
    h.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const x = Math.max(-ov.offsetWidth + 120, Math.min(innerWidth - 120, ox + e.clientX - sx));
      const y = Math.max(50, Math.min(innerHeight - 80, oy + e.clientY - sy));
      ov.style.left = x + 'px';
      ov.style.top = y + 'px';
    });
    h.addEventListener('pointerup', () => { dragging = false; });
    h.addEventListener('dblclick', () => { ov.classList.remove('dragged'); ov.style.left = ''; ov.style.top = ''; });
  })();

  // ---------------------------------------------------------------- clock + timer
  function tickClock() { $('#clock').textContent = new Date().toLocaleTimeString('es-CL', { hour: 'numeric', minute: '2-digit' }); }
  tickClock();
  setInterval(tickClock, 15000);
  let timerI;
  function startTimer() {
    clearInterval(timerI);
    const el = $('#timer');
    const tick = () => {
      const elapsed = Math.max(0, now() - (S.startedAt || now()));
      let sec = elapsed;
      if (S.session.is_free && BOOT.free_limit > 0) {
        sec = Math.max(0, BOOT.free_limit - elapsed);
        el.classList.toggle('warn', sec <= 60);
        if (sec === 0 && !S.timeUp) {
          S.timeUp = true;
          status('Se acabó el tiempo de la sesión gratis. Mejora tu plan para sesiones sin límite.', true);
        }
      }
      const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
      el.querySelector('b').textContent = (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    };
    tick();
    timerI = setInterval(tick, 1000);
  }

  // ---------------------------------------------------------------- exit
  $('#btn-end').addEventListener('click', async () => {
    const b = $('#btn-end');
    b.disabled = true;
    cancelAnswer();
    stopAll();
    try {
      await flushLog();
      if (S.session.status === 'live') await api('end_session', { id: S.session.id });
      S.session.status = 'ended';
      if (isMeeting() && S.prefs.save_transcript && S.lines.length && !S.privateInterval) {
        b.textContent = 'Generando resumen…';
        const who = (r) => (r === 'you' ? 'Tú' : themLabel());
        try {
          await api('summarize_session', { id: S.session.id, transcript: S.lines.map((l) => `${who(l.role)}: ${l.text}`).join('\n') });
        } catch (err) {
          toast('Resumen: ' + err.message + ' — puedes generarlo desde la transcripción', true);
          await new Promise((r) => setTimeout(r, 2500));
        }
      }
      location.href = '/session.php?id=' + S.session.id;
    } catch (e) {
      toast(e.message, true);
      b.disabled = false;
    }
  });
  window.addEventListener('beforeunload', () => { stopAll(); if (S.log.length) flushLog(); });

  // ---------------------------------------------------------------- answer preferences modal
  const PREF_OPTS = {
    format: {
      title: '¿Cómo quieres que se presenten las respuestas?',
      sub: 'Elige el formato que mejor se adapta a tu forma de responder.',
      opts: [
        ['full', 'Guion completo', 'Una respuesta que puedes leer palabra por palabra.'],
        ['script', 'Guion + viñetas', 'Frase inicial y luego viñetas de apoyo.'],
        ['bullets', 'Viñetas', 'Puntos breves para decir con tus propias palabras.'],
      ],
    },
    length: {
      title: '¿Qué tan largas deben ser las respuestas?',
      sub: 'Las respuestas más cortas aparecen más rápido durante la llamada.',
      opts: [
        ['short', 'Corta', 'Respuesta rápida, solo lo esencial.'],
        ['balanced', 'Equilibrada', 'Lo central con contexto útil.'],
        ['detailed', 'Larga', 'Más explicación y detalles de apoyo.'],
      ],
    },
    tone: {
      title: '¿Cómo deben sonar las respuestas?',
      sub: 'Elige el tono que se usará al generar las respuestas.',
      opts: [
        ['simple', 'Simple', 'Palabras sencillas, sin tecnicismos.'],
        ['professional', 'Formal', 'Redacción precisa y profesional.'],
        ['technical', 'Técnico', 'Terminología exacta y detalles de implementación.'],
        ['friendly', 'Cercano', 'Cálido y conversacional, como con un colega.'],
      ],
    },
  };
  const label = (k, v) => (PREF_OPTS[k].opts.find((o) => o[0] === v) || [])[1] || v;
  let draft = null;   // values shown in the main list (saved with Guardar)
  let screen = null;  // { key, value, star, filler } while a selection screen is open
  function openPrefsModal() {
    draft = { format: S.prefs.format === 'paragraph' ? 'full' : S.prefs.format, length: S.prefs.length, tone: S.prefs.tone, star: !!S.prefs.star, filler: !!S.prefs.filler };
    closeScreen();
  }
  function refreshPrefsModal() {
    $$('[data-pref-label]').forEach((e) => {
      const k = e.dataset.prefLabel;
      let t = label(k, draft[k]);
      if (k === 'format') {
        const extra = [draft.star && 'STAR', draft.filler && draft.format === 'full' && 'muletillas'].filter(Boolean);
        if (extra.length) t += ' · ' + extra.join(' · ');
      }
      e.textContent = t;
    });
    renderPreview();
  }
  function current() { return screen ? Object.assign({}, draft, { [screen.key]: screen.value, star: screen.star, filler: screen.filler }) : draft; }
  function closeScreen() {
    screen = null;
    $('#pref-screen').hidden = true;
    $('#pref-main').hidden = false;
    refreshPrefsModal();
  }
  function renderScreen() {
    const k = screen.key;
    $('#ps-title').textContent = PREF_OPTS[k].title;
    $('#ps-sub').textContent = PREF_OPTS[k].sub;
    $('#ps-opts').innerHTML = PREF_OPTS[k].opts.map(([v, t, d]) =>
      `<button class="ps-opt${screen.value === v ? ' sel' : ''}" role="radio" aria-checked="${screen.value === v}" data-v="${v}"><i class="radio"></i><span><b>${t}</b><em>${d}</em></span></button>`).join('');
    const isFormat = k === 'format';
    $('#ps-toggles').hidden = !isFormat;
    if (isFormat) {
      $('[data-ps-toggle="star"]').checked = screen.star;
      const f = $('[data-ps-toggle="filler"]');
      f.disabled = screen.value !== 'full';
      f.checked = screen.filler && screen.value === 'full';
      $('#ps-filler').classList.toggle('disabled', f.disabled);
    }
    renderPreview();
  }
  $$('[data-pref-open]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.prefOpen;
    screen = { key: k, value: draft[k], star: draft.star, filler: draft.filler };
    $('#pref-main').hidden = true;
    $('#pref-screen').hidden = false;
    renderScreen();
  }));
  $('#ps-opts').addEventListener('click', (e) => {
    const o = e.target.closest('.ps-opt');
    if (!o) return;
    screen.value = o.dataset.v;
    renderScreen();
  });
  $$('[data-ps-toggle]').forEach((c) => c.addEventListener('change', () => { screen[c.dataset.psToggle] = c.checked; renderPreview(); }));
  $('#ps-back').addEventListener('click', closeScreen);
  $('#ps-select').addEventListener('click', () => {
    draft[screen.key] = screen.value;
    if (screen.key === 'format') { draft.star = screen.star; draft.filler = screen.filler && screen.value === 'full'; }
    closeScreen();
  });
  $('#qtype').addEventListener('change', renderPreview);
  $('#prefs-save').addEventListener('click', () => { savePrefs(draft); $('#prefs-modal').hidden = true; toast('Preferencias guardadas'); });
  $('#prefs-default').addEventListener('click', async () => {
    savePrefs(draft);
    try { await api('set_default_prefs', { prefs: S.prefs }); toast('Guardadas como preferencias por defecto'); $('#prefs-modal').hidden = true; }
    catch (e) { toast(e.message, true); }
  });

  // Preview samples (Spanish). points: 4 talking points; script: full answer to read;
  // star: S/T/A/R for experience questions; steps + code: coding questions.
  const SAMPLES = {
    behavioral: {
      q: 'Cuéntame de una vez que no estuviste de acuerdo con un compañero sobre una decisión técnica.',
      intro: 'Una vez discrepé con un compañero sobre usar una base de datos de grafos o una relacional para una nueva funcionalidad.',
      points: ['Él quería grafos para manejar relaciones complejas; yo prefería la relacional porque el equipo ya la dominaba.', 'Nos sentamos a listar lo que de verdad necesitábamos.', 'Probamos ambas opciones con datos reales para comparar.', 'La relacional cumplía todo con menos riesgo, así que fuimos por ella.'],
      script: 'Una vez discrepé con un compañero sobre si usar una base de datos de grafos o una relacional para una nueva funcionalidad. Él quería grafos para manejar relaciones complejas con facilidad, mientras yo pensaba que la relacional era más segura porque el equipo ya la conocía bien. Nos sentamos juntos, escribimos la lista de necesidades reales e hicimos una prueba rápida con ambas opciones. Al final, la prueba mostró que la relacional cumplía todo con mucho menos riesgo y sin tiempo extra de aprendizaje, así que fuimos por esa.',
      star: ['En un proyecto nuevo, debíamos elegir entre una base de datos de grafos y una relacional.', 'Mi rol era asegurar que la decisión no pusiera en riesgo los plazos del equipo.', 'Propuse listar los requisitos y hacer una prueba con datos reales de ambas opciones.', 'La relacional cumplió todo con menos riesgo; la adoptamos y entregamos a tiempo.'],
    },
    coding: {
      q: 'Dos sumas: encuentra dos números del arreglo que sumen el objetivo.',
      intro: 'Lo resuelvo en una sola pasada usando un mapa hash para recordar los números que ya vi.',
      points: ['Para cada número calculo cuánto me falta para llegar al objetivo.', 'Si ese complemento ya está en el mapa, encontré el par.', 'Si no, guardo el número con su índice y sigo.', 'Queda en O(n) de tiempo y O(n) de memoria.'],
      script: 'Lo resuelvo en una sola pasada con un mapa hash. Recorro el arreglo y, para cada número, calculo cuánto me falta para llegar al objetivo. Si ese complemento ya está en el mapa, tengo la respuesta; si no, guardo el número con su índice y sigo. Así queda en tiempo lineal en vez de revisar todos los pares.',
      steps: ['Crear un mapa vacío de número → índice.', 'Recorrer el arreglo una vez.', 'Calcular el complemento: objetivo − número actual.', 'Si el complemento está en el mapa, devolver ambos índices.', 'Si no, guardar el número actual en el mapa.'],
      code: 'def dos_sumas(nums, objetivo):\n    vistos = {}\n    for i, n in enumerate(nums):\n        falta = objetivo - n\n        if falta in vistos:\n            return [vistos[falta], i]\n        vistos[n] = i\n    return []',
    },
    experience: {
      q: 'Experiencia práctica con Kubernetes',
      intro: 'Tengo experiencia práctica usando Kubernetes para desplegar y operar aplicaciones en producción.',
      points: ['Escribo los manifiestos de pods, servicios y deployments de nuestras aplicaciones.', 'Monitoreo los clústeres con Prometheus para detectar problemas a tiempo.', 'Configuré pipelines que construyen y despliegan directo al clúster.', 'Ajusto recursos y autoescalado según la carga real.'],
      script: 'Tengo experiencia práctica con Kubernetes desplegando y operando aplicaciones en producción. Escribo los manifiestos de pods, servicios y deployments, monitoreo los clústeres con Prometheus y configuré pipelines que construyen y publican el código directo en el clúster. También ajusto recursos y autoescalado según la carga real.',
    },
    howdo: {
      q: '¿Cómo abordas normalmente un incidente en producción?',
      intro: 'Sigo un método tranquilo y paso a paso cuando algo falla en un sistema en vivo.',
      points: ['Primero reviso monitoreo y logs para ver qué falló y desde cuándo.', 'Luego veo a quién afecta y contengo el daño, por ejemplo con un rollback.', 'Después pruebo hipótesis en un ambiente seguro hasta dar con la causa raíz.', 'Al final documento lo aprendido y la acción para que no se repita.'],
      script: 'Sigo un método tranquilo y paso a paso. Primero reviso el monitoreo y los logs para entender qué falló y desde cuándo. Luego identifico a quién afecta y contengo el daño, por ejemplo con un rollback. Con el servicio estable, pruebo hipótesis en un ambiente seguro hasta encontrar la causa raíz y dejo documentado qué haremos para que no se repita.',
    },
    situational: {
      q: 'Un bug crítico aparece justo antes del lanzamiento',
      intro: 'Evaluaría el impacto de inmediato y trabajaría con el equipo para corregirlo o retroceder de forma segura.',
      points: ['Reviso qué tan grave es: si rompe funciones clave o datos de usuarios.', 'Converso con producto y líderes para sopesar atrasar versus lanzar con el error.', 'Si hay arreglo rápido y seguro, lo pruebo y lanzamos; si no, posponemos.', 'Comunico la decisión con claridad a todos los involucrados.'],
      script: 'Evaluaría el impacto de inmediato: si el error rompe funciones clave o afecta datos de usuarios. Con eso conversaría con producto y los líderes del equipo para sopesar atrasar el lanzamiento contra salir con el problema. Si existe un arreglo rápido y seguro, lo probamos y lanzamos; si no, posponemos y lo comunicamos con claridad.',
      star: ['A días del lanzamiento apareció un error que afectaba el pago en algunos navegadores.', 'Debía decidir con el equipo si lanzábamos igual o atrasábamos.', 'Medí el impacto, preparé un arreglo y lo probé en un ambiente aparte.', 'Lanzamos solo un día después y sin incidentes en producción.'],
    },
    design: {
      q: 'Diseña un acortador de URLs con mil millones de redirecciones al mes',
      intro: 'Lo diseñaría con una API detrás de un balanceador, una caché en memoria y una base clave-valor.',
      points: ['Un gateway recibe las solicitudes y las reparte entre servidores sin estado.', 'Uso Redis para guardar las URLs más visitadas y responder al instante.', 'Guardo el mapeo código → URL en una base clave-valor replicada.', 'Registro los clics de forma asíncrona para no frenar las redirecciones.'],
      script: 'Lo diseñaría como un servicio de lectura masiva. Un gateway recibe las solicitudes y las reparte entre servidores sin estado. Los códigos cortos se generan en base62 a partir de un ID único y el mapeo se guarda en una base clave-valor replicada. Delante pongo Redis para las URLs más populares, y los clics se registran de forma asíncrona para no frenar las redirecciones.',
    },
    technical: {
      q: 'Diferencia entre HTML y CSS',
      intro: 'HTML y CSS trabajan juntos para crear páginas web, pero cumplen funciones distintas.',
      points: ['HTML define la estructura y el contenido: textos, imágenes y botones.', 'CSS controla la apariencia: colores, tipografías y distribución.', 'Separarlos facilita mantener y reutilizar estilos.', 'Juntos permiten páginas ordenadas y que se adaptan a cualquier pantalla.'],
      script: 'HTML y CSS trabajan juntos pero hacen cosas distintas. HTML define la estructura y el contenido de la página, como textos, imágenes y botones, mientras que CSS se encarga de la apariencia: colores, tipografías y cómo se distribuye todo. Tenerlos separados hace que el sitio sea más fácil de mantener.',
    },
    about: {
      q: 'Háblame de ti',
      intro: 'Soy ingeniero de software enfocado en construir servicios backend y aplicaciones web confiables.',
      points: ['En los últimos años he creado sistemas estables y he mejorado su rendimiento.', 'Me importa escribir código limpio y fácil de mantener.', 'Disfruto resolver problemas técnicos complejos.', 'Trabajo muy de cerca con el equipo para entregar buenas experiencias.'],
      script: 'Soy ingeniero de software con foco en servicios backend y aplicaciones web. En los últimos años he trabajado creando sistemas confiables, mejorando su rendimiento y escribiendo código limpio y mantenible. Disfruto resolver problemas técnicos complejos y trabajar de cerca con el equipo para entregar buenas experiencias a los usuarios.',
    },
  };
  function withFiller(text) {
    const sentences = text.split(/(?<=\.)\s+/);
    if (sentences.length > 1) sentences[1] = 'La verdad es que ' + sentences[1].charAt(0).toLowerCase() + sentences[1].slice(1);
    if (sentences.length > 3) sentences[3] = 'O sea, ' + sentences[3].charAt(0).toLowerCase() + sentences[3].slice(1);
    const t = sentences.join(' ');
    return 'Bueno, ' + t.charAt(0).toLowerCase() + t.slice(1);
  }
  function renderPreview() {
    const p = current();
    const smp = SAMPLES[$('#qtype').value];
    const n = { short: 2, balanced: 3, detailed: 4 }[p.length];
    const useStar = p.star && smp.star;
    const li = (arr) => '<ul>' + arr.map((x) => `<li>${x}</li>`).join('') + '</ul>';
    const starItems = useStar ? ['Situación', 'Tarea', 'Acción', 'Resultado'].map((k, i) => `<strong>${k}:</strong> ${esc(smp.star[i])}`) : null;
    let html = '';
    if (p.format === 'full') {
      let text = useStar ? smp.star.join(' ') : smp.script;
      const sent = text.split(/(?<=\.)\s+/);
      if (p.length === 'short') text = sent.slice(0, 2).join(' ');
      if (p.filler) text = withFiller(text);
      html = `<p>${esc(text)}</p>`;
    } else {
      const items = useStar ? starItems : smp.points.slice(0, n).map(esc);
      html = (p.format === 'script' ? `<p>${esc(smp.intro)}</p>` : '') + li(items);
    }
    if (smp.steps) {
      html += `<div class="pv-sec">${'PASOS CLAVE'}</div>` + li(smp.steps.slice(0, p.length === 'short' ? 3 : 5).map(esc));
      html += `<pre><code>${esc(smp.code)}</code></pre>`;
    }
    $('#pref-preview').innerHTML = `<div class="ans-q">${esc(smp.q)}</div>${html}`;
  }

  // ---------------------------------------------------------------- edit session modal
  const form = $('#edit-form');
  let modelsLoaded = false;
  function step(n) {
    $$('.step', form).forEach((s) => { s.hidden = s.dataset.step !== String(n); });
    $$('[data-step-dot]', form).forEach((d) => d.classList.toggle('on', +d.dataset.stepDot <= n));
  }
  $$('[data-step-go]', form).forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.stepGo === '2' && !form.company.value.trim()) { form.company.focus(); return; }
    step(+b.dataset.stepGo);
    form.scrollTop=0;
  }));
  function docsLabel() {
    const n = $$('input[name="documents"]:checked', form).length;
    const total = $$('input[name="documents"]', form).length;
    $('#docs-label').textContent = !total ? 'No hay documentos' : n ? `${n} seleccionado${n > 1 ? 's' : ''}` : 'Ninguno';
  }
  form.addEventListener('change', (e) => { if (e.target.name === 'documents') docsLabel(); });
  $('#instr-toggle').addEventListener('click', () => {
    const t = form.instructions;
    t.hidden = !t.hidden;
    if (!t.hidden) t.focus();
  });
  const EDIT_TEXT = {
    meeting: { company: 'Nombre de la reunión', notes: 'Contexto de las conversaciones' },
    class: { company: 'Curso o materia', notes: 'Contexto de la clase' },
    other: { company: 'Empresa', notes: 'Descripción del cargo / contexto' },
  };
  function applyEditKind() {
    const kind = form.kind.value || S.session.kind;
    $$('[data-kind-only]', form).forEach((el) => { el.hidden = !el.dataset.kindOnly.split(' ').includes(kind); });
    const t = EDIT_TEXT[kind] || EDIT_TEXT.other;
    $('[data-kind-label="company"]', form).textContent = t.company;
    $('[data-kind-label="notes"]', form).textContent = t.notes;
  }
  form.addEventListener('change', (e) => { if (e.target.name === 'kind') applyEditKind(); });
  async function openEditModal() {
    const s = S.session, p = S.prefs;
    step(1);
    $('#edit-error').hidden = true;
    $$('input[name="kind"]', form).forEach((r) => {
      r.checked = r.value === s.kind;
      r.disabled = r.value === 'mock' && s.kind !== 'mock' && s.status !== 'ready';
    });
    $('#kind-note').hidden = !(s.status !== 'ready' && s.kind !== 'mock');
    form.company.value = s.company;
    form.role.value = s.role;
    form.notes.value = s.notes;
    form.user_name.value = p.user_name || '';
    form.resume_file_id.value = s.resume || '';
    $$('input[name="documents"]', form).forEach((c) => { c.checked = p.documents.includes(+c.value); });
    docsLabel();
    form.language.value = s.language;
    form.instructions.value = p.instructions;
    form.instructions.hidden = !p.instructions;
    form.auto_answer.checked = p.auto_answer;
    form.save_transcript.checked = p.save_transcript;
    if (!modelsLoaded || Date.now()-modelsLoaded>600000) {
      modelsLoaded = Date.now();
      try {
        const r = await api('models');
        const sel = $('#f-model');
        sel.innerHTML = `<option value="">Recomendado (${esc(r.default)})</option>` +
          r.models.filter((m) => m !== r.default).map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
      } catch (_) { modelsLoaded = false; }
    }
    $('#f-model').value = p.model || '';
    if ($('#f-model').selectedIndex<0) {
      $('#f-model').selectedIndex=0;
      toast('Modelo no disponible. Revisa la selección.');
    }
    applyEditKind();
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    const data = {
      id: S.session.id,
      kind: (form.kind.value || S.session.kind),
      company: form.company.value.trim(),
      role: form.role.value.trim(),
      notes: form.notes.value.trim(),
      resume_file_id: form.resume_file_id.value ? +form.resume_file_id.value : 0,
      language: form.language.value,
      prefs: {
        model: form.model.value,
        instructions: form.instructions.value.trim(),
        auto_answer: form.auto_answer.checked,
        save_transcript: form.save_transcript.checked,
        documents: $$('input[name="documents"]:checked', form).map((c) => +c.value),
      },
    };
    if (['meeting', 'class'].includes(data.kind)) data.prefs.user_name = form.user_name.value.trim();
    try {
      const r = await api('update_session', data);
      const langChanged = data.language !== S.session.language;
      Object.assign(S.session, { kind: data.kind, company: data.company, role: data.role, notes: data.notes, resume: data.resume_file_id || null, language: data.language });
      S.prefs = Object.assign(S.prefs, r.prefs);
      applyPrefs();
      renderCallInfo();
      $('#edit-modal').hidden = true;
      toast('Sesión actualizada');
      if (langChanged && S.connected) await startStt().catch(err=>reconnect(err.message));
    } catch (err) {
      const el = $('#edit-error');
      el.textContent = err.message;
      el.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  // ---------------------------------------------------------------- boot
  const small = matchMedia('(max-width:760px), (max-height:500px) and (pointer:coarse)');
  const micFirst = small.matches || !navigator.mediaDevices?.getDisplayMedia;
  body.classList.toggle('mic-first',micFirst);
  $('#mobile-guide').hidden = !micFirst;
  setDevice(micFirst ? 'mic' : 'tab');
  if (micFirst && !isMeeting() && !BOOT.explicit_auto) S.prefs.auto_answer = false;
  $('#keep-log').onchange = e => {
    S.prefs.save_transcript = e.target.checked;
    applyPrefs();
  };
  const imageSheet = $('#image-sheet'), preview = $('#image-preview');
  let photoVersion = 0;
  function discardPhoto() {
    photoVersion++;
    preview.hidden=true;
    preview.removeAttribute('src');
    $('#mobile-image').classList.remove('on');
    $('#image-question').value='';
    $('#send-photo').disabled=true;
    $('#image-status').textContent='Selecciona una imagen para verla antes de enviarla.';
  }
  async function preparePhoto(file) {
    if(!file)return;
    discardPhoto();
    const version=photoVersion;
    const url=URL.createObjectURL(file);
    try {
      $('#image-status').textContent='Preparando imagen…';
      if(file.size>15*1024*1024 || !/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type))
        throw Error('Usa JPEG, PNG, WebP o HEIC compatible de hasta 15 MB.');
      const img=new Image();
      img.src=url;
      await img.decode();
      if(version!==photoVersion)return;
      const canvas=document.createElement('canvas');
      const ratio=Math.min(1,1800/Math.max(img.width,img.height));
      canvas.width=Math.max(1,Math.round(img.width*ratio));
      canvas.height=Math.max(1,Math.round(img.height*ratio));
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='white';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',.85);
      if(data.length>4500000 || !data.startsWith('data:image/jpeg;'))throw Error('Reduce el tamaño de la imagen.');
      preview.src=data;
      preview.hidden=false;
      $('#mobile-image').classList.add('on');
      $('#send-photo').disabled=false;
      $('#image-status').textContent='Se reenviará esta imagen solo al confirmar cada pregunta aquí.';
    } catch(err) {
      if(version===photoVersion) $('#image-status').textContent=err.name==='EncodingError'?'No se pudo leer la imagen. Convierte a JPEG o PNG.':err.message;
    } finally {URL.revokeObjectURL(url);}
  }
  $('#mobile-image').onclick=()=>imageSheet.showModal();
  $('#close-image').onclick=()=>imageSheet.close();
  $('#forget-photo').onclick=discardPhoto;
  for(const [button,input] of [['pick-photo','gallery'],['take-photo','camera-photo']]){
    $('#'+button).onclick=()=>$('#'+input).click();
    $('#'+input).onchange=e=>{preparePhoto(e.target.files[0]);e.target.value='';};
  }
  $('#send-photo').onclick=()=>{
    if(S.busy || S.timeUp){$('#image-status').textContent=S.timeUp?'Tiempo agotado.':'Espera a que termine la respuesta.';return;}
    const chat=$('#image-question').value.trim() || 'Analiza la imagen y explica cómo resolver el problema.';
    imageSheet.close();
    $('#image-question').value='';
    queueLog('chat',chat);
    requestAnswer('chat',{chat,image:preview.src,question:chat});
  };
  window.addEventListener('pagehide',discardPhoto);
  const sheet = $('#mobile-sheet');
  const vp = window.visualViewport;
  function fitKeyboard() {
    const keyboard = small.matches && vp && vp.scale===1 ? Math.max(0,innerHeight-vp.height-vp.offsetTop) : 0;
    body.style.setProperty('--keyboard',keyboard+'px');
  }
  vp?.addEventListener('resize',fitKeyboard);
  vp?.addEventListener('scroll',fitKeyboard);
  $('#mobile-settings').onclick = () => sheet.showModal();
  sheet.onclick = e => { if (e.target.closest('[data-dismiss],[data-open]')) sheet.close(); };
  $('#mobile-theme').onchange = e => savePrefs({theme:e.target.value});
  $('#mobile-lang').onchange = e => setLanguage(e.target.value);
  for (const [id,step] of [['smaller',-1],['larger',1]]) {
    $('#'+id).onclick = () => {
      const sizes = ['s','m','l','xl'];
      savePrefs({text_size:sizes[Math.max(0,Math.min(3,sizes.indexOf(S.prefs.text_size)+step))]});
    };
  }
  $('#mobile-clear').onclick = () => {
    cancelAnswer();
    discardPhoto();
    S.buf = {interviewer:'', you:''};
    S.interim = {interviewer:'', you:''};
    CMD['clear-transcript']();
    CMD['clear-answers']();
    S.notes = [];
    renderNotes();
    toast('Vista limpia. El historial guardado se conserva.');
  };
  $('#retry-mic').onclick = () => { sheet.close(); reconnect('Pulsa Conectar para retomar la escucha.'); };
  window.addEventListener('offline',()=>status('Sin red. La transcripción puede tener interrupciones.',true));
  window.addEventListener('online',()=>{ if (S.connected && S.stt.interviewer?.ws?.readyState === 1) status(''); });
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden || !S.connected) return;
    if (S.audio?.state !== 'running' || S.mic?.getAudioTracks()[0]?.muted)
      reconnect('Audio interrumpido. Vuelve a conectar para continuar.');
  });
  window.addEventListener('pagehide',()=>{ cancelAnswer(); stopAll(); });
  window.addEventListener('pageshow',e=>{ if (e.persisted) reconnect('Retoma la sesión para volver a escuchar.'); });
  setInterval(()=>{
    if (S.connected && S.device==='mic' && !S.micMuted && Date.now()-lastSound>15000) {
      toast('Sin señal de voz. Comprueba el volumen o escribe la pregunta.');
      lastSound = Date.now();
    }
  },15000);
  applyPrefs();
  renderCallInfo();
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyPrefs);
  if (S.session.status === 'live') {
    $('#btn-connect').innerHTML = $('#btn-connect').innerHTML.replace('Conectar', 'Reconectar');
    startTimer();
  }
  // Resume: previous transcript and answers of this session.
  let pendingQ = null;
  for (const m of BOOT.history || []) {
    if (m.role === 'interviewer' || m.role === 'you') addLine(m.role, m.content, +m.ts, false);
    else if (m.role === 'note') S.notes.push({ text: m.content, ts: +m.ts });
    else if (m.role === 'question') pendingQ = m;
    else if (m.role === 'answer') {
      S.answers.push({ q: pendingQ ? pendingQ.content : '', body: m.content, ts: +m.ts, meta: m.meta || 'Respuesta', streaming: false });
      pendingQ = null;
    }
  }
  S.idx = S.answers.length - 1;
  renderAnswer();
  renderNotes();
})();
