'use strict';
const SR = 16000;
const SEND_SAMPLES = 3200; // ~200ms per WS frame

const el = (id) => document.getElementById(id);
const appEl = el('app'), statusEl = el('status');
const txList = el('txList'), chipsEl = el('chips'), ansEl = el('ans');
const IS_MAC = window.api && window.api.platform === 'darwin';

// macOS: global shortcuts are registered as CommandOrControl -> show Cmd (⌘).
// Ctrl+←/→ (answer navigation) really is Ctrl on every platform, so skip those.
if (IS_MAC) {
  for (const id of ['answerBtn', 'shotBtn', 'clickthru', 'minimize', 'close', 'ctBanner', 'clear']) {
    const n = el(id);
    if (!n) continue;
    if (n.title) n.title = n.title.replace(/Ctrl\+Shift/g, 'Cmd+Shift');
    n.querySelectorAll('kbd').forEach((k) => { if (k.textContent === 'Ctrl') k.textContent = '⌘'; });
  }
}

let clickThrough = false;
let sttLang = 'es', sttUrl = '', sttKey = '', sttModel = 'nova-2';
// The selector controls both audio sources. In Auto ES/EN
// answers follow the question language. Not saved: the launch profile sets the initial language.
const DG_LISTEN_URL = 'wss://api.deepgram.com/v1/listen';
let dgKey = '';
// STT backup: when the voice gateway can't be reached, that source switches to
// Deepgram directly (DEEPGRAM_API_KEY). Deepgram only transcribes, so answers
// come from the local LLM call (iamiko chat, or OpenAI as its own backup).
const STT_BACKUP_AFTER = 2; // failed (re)connects in a row before switching
const sttBackup = { them: false, me: false };
// ⚙ Configuración > Servicios. stt: 'iamiko' (voice gateway, which also writes
// the answers) | 'deepgram' | 'custom' (Deepgram-compatible WebSocket).
// chat: 'iamiko' | 'openai' | 'custom'. Anything but iamiko + iamiko answers
// with the local LLM call (main process), like the STT backup does.
let services = { stt: 'iamiko', sttUrl: '', sttModel: '', chat: 'iamiko', chatUrl: '', chatModel: '' };
let customSttKey = '';
const SERVICE_NAMES = { iamiko: 'iamiko', deepgram: 'Deepgram', openai: 'OpenAI', custom: 'servicio personalizado' };
const sttViaGateway = (who) => services.stt === 'iamiko' && !sttBackup[who];
// How each open connection was opened: Servicios may change while it runs,
// and the gateway's Configure must never reach Deepgram (it closes on it).
const connGateway = { them: false, me: false };
const localAnswers = (who) => (who === 'them' && !isMeeting()) || !connGateway[who] || services.chat !== 'iamiko';
// Where a source connects when it is not the voice gateway.
function directStt() {
  if (services.stt === 'custom') return { url: services.sttUrl, key: customSttKey, model: services.sttModel || 'nova-2', name: 'STT personalizado' };
  return { url: DG_LISTEN_URL, key: dgKey, model: (services.stt === 'deepgram' && services.sttModel) || 'nova-2', name: 'Deepgram directo' };
}
// Missing key/URL for the chosen STT service ('' when it can connect).
function sttMissing() {
  if (services.stt === 'deepgram') return dgKey ? '' : 'Falta la clave de Deepgram: ⚙ Configuración > Servicios';
  if (services.stt === 'custom') {
    if (!services.sttUrl) return 'Falta la URL del STT personalizado: ⚙ Configuración > Servicios';
    return customSttKey ? '' : 'Falta la clave del STT personalizado: ⚙ Configuración > Servicios';
  }
  return sttKey || dgKey ? '' : 'Falta STT_TOKEN: ⚙ Configuración > Cargar archivo de claves';
}
async function loadServiceConfig() {
  const c = await window.api.config();
  sttLang = c.sttLang || 'es';
  sttUrl = c.sttUrl || '';
  sttKey = c.sttKey || '';
  sttModel = c.sttModel || 'nova-2';
  dgKey = c.dgKey || '';
  customSttKey = c.customSttKey || '';
  if (c.services) services = Object.assign(services, c.services);
  return c;
}
const sttFails = { them: 0, me: 0 };
// A gateway that drops and reconnects every ~20 s (1006 loop) never fails
// STT_BACKUP_AFTER reconnects in a row but loses most speech: count drops
// in a window too.
const STT_FLAP_DROPS = 3;
const STT_FLAP_WINDOW_MS = 90000;
const sttDrops = { them: [], me: [] };
let llmProviderSeen = '';
let callLang = 'es';
const isEn = () => callLang === 'en';
const liveLang = () => callLang === 'es' ? sttLang : callLang;
const selectedLang = lang => ['en', 'multi'].includes(lang) ? lang : 'es';
let responseChars = 500; // answer length limit (from settings)
// 'interview': job-interview copilot. 'meeting': any conversation (work,
// friends): live notes, summary on demand and a memory of open action items
// and previous conversations.
// 'class': online class — same pipeline as meetings (notes, summary, memory)
// but tuned for studying: main ideas, examples, homework.
let appMode = 'interview';
const APP_MODES = ['interview', 'meeting', 'class'];
const isMeeting = () => appMode === 'meeting' || appMode === 'class'; // notes + summary + memory
const isClass = () => appMode === 'class';
const memKind = () => (isClass() ? 'class' : 'meeting');
let meetingDocuments = [];
let running = false;     // any live source (system audio or mic) active

let practiceHistory = [];
let practiceQuestion = '';
let practiceTotal = 5;
let practiceRecording = false;
let practiceCommitted = '';
let practiceInterim = '';
let practiceCtx = null, practiceNode = null, practiceSource = null, practiceStream = null;
let practiceAudio = null;

// Two gateway connections: the interviewer (system audio, with suggestions)
// and you (microphone, text only). The gateway allows exactly 2 at once.
const conns = { them: window.createSTT('them'), me: window.createSTT('me') };
const sources = { them: null, me: null }; // active audio pipelines


// --- status pill ---
// kind: true/'err' for errors, 'busy' while generating, falsy otherwise.
// Errors and reconnections also go to the session log ("## Incidencias"):
// the pill only shows the latest one, so they were lost after the call.
let events = []; // [{time: Date, text}]
function logEvent(text) {
  const last = events[events.length - 1];
  if (last && last.text === text && Date.now() - last.time < 60000) return;
  events.push({ time: new Date(), text: String(text) });
  try { if (bubbles.length || answers.length) scheduleSessionLog(); } catch (_) {} // early startup: not declared yet
}
function setStatus(msg, kind) {
  if (kind === true || kind === 'err') logEvent(msg);
  statusEl.textContent = msg;
  statusEl.title = msg;
  statusEl.classList.toggle('err', kind === true || kind === 'err');
  statusEl.classList.toggle('busy', kind === 'busy');
}
const idleStatus = () => (isMeeting()
  ? (autoAnswer ? 'Notas en vivo activas' : 'Notas en vivo desactivadas')
  : (autoAnswer ? 'Auto respuesta activa' : 'Auto respuesta desactivada'));

// --- layout: compact bar <-> expanded panes ---
function compactHeight() {
  return el('toolbar').offsetHeight + el('strip').offsetHeight + (clickThrough ? el('ctBanner').offsetHeight : 0) + 2;
}
function setLayout(mode) {
  const compact = mode === 'compact';
  appEl.classList.toggle('compact', compact);
  el('layoutBtn').textContent = compact ? '⤢' : '⤡';
  el('layoutBtn').title = compact ? 'Expandir' : 'Contraer';
  el('layoutBtn').setAttribute('aria-label', compact ? 'Expandir' : 'Contraer');
  window.api.setLayout(compact ? 'compact' : 'expanded', compactHeight());
}
const isCompact = () => appEl.classList.contains('compact');
el('layoutBtn').onclick = () => setLayout(isCompact() ? 'expanded' : 'compact');

// --- session timer ---
let timerStart = 0, timerHandle = null;
function tickTimer() {
  const s = Math.floor((Date.now() - timerStart) / 1000);
  el('timer').textContent = '⏱ ' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
// Pauses listening after a long stretch with no recognised speech, so a
// session left open doesn't keep transcribing the TV or the house for hours.
const IDLE_PAUSE_MS = 10 * 60 * 1000;
let lastSpeechAt = Date.now();
let idleHandle = null;
const noteSpeech = () => { lastSpeechAt = Date.now(); };
async function checkIdle() {
  if (!running || Date.now() - lastSpeechAt < IDLE_PAUSE_MS) return;
  await Promise.all([stopSource('them'), stopSource('me')]);
  setStatus('En pausa: ' + Math.round(IDLE_PAUSE_MS / 60000) + ' min sin voz. Pulsa 🖥 / 🎙 para seguir.', true);
}
function updateRunning() {
  const wasRunning = running;
  running = !!(sources.them || sources.me);
  if (running && !wasRunning) noteSpeech();
  if (running && !idleHandle) idleHandle = setInterval(checkIdle, 30000);
  if (!running && idleHandle) { clearInterval(idleHandle); idleHandle = null; }
  el('timer').classList.toggle('live', running);
  el('meter').classList.toggle('on', running);
  if (running && !timerHandle) { timerStart = Date.now(); tickTimer(); timerHandle = setInterval(tickTimer, 1000); }
  if (!running && timerHandle) { clearInterval(timerHandle); timerHandle = null; setMeter(0); }
  window.api.setLiveShortcuts(!!sources.them);
  window.api.setLiveState({ them: !!sources.them, me: !!sources.me });
}

// --- level meter ---
const meterBars = Array.from(el('meter').children);
const BAR_SHAPE = [0.55, 1, 0.75, 0.45];
let meterLevel = 0, meterQueued = false;
function setMeter(level) {
  meterBars.forEach((b, i) => b.style.setProperty('--lv', Math.min(1, level * BAR_SHAPE[i]).toFixed(2)));
}
// rms: level of the last ~100 ms, computed on the audio thread.
function feedMeter(rms) {
  meterLevel = Math.max(meterLevel * 0.5, Math.min(1, rms * 6));
  if (!meterQueued) { meterQueued = true; requestAnimationFrame(() => { meterQueued = false; setMeter(meterLevel); }); }
}

// --- transcript: chat bubbles (expanded) + chips (compact) ---
const WHO_LABEL = { them: 'Entrevistador', me: 'Tú' };
const MEETING_WHO_LABEL = { them: 'Otros', me: 'Tú' };
const CLASS_WHO_LABEL = { them: 'Clase', me: 'Tú' };
const whoLabel = (who) => (isClass() ? CLASS_WHO_LABEL : isMeeting() ? MEETING_WHO_LABEL : WHO_LABEL)[who];
let bubbles = [];                          // [{who, el, txt, whoEl}]
const openBubble = { them: null, me: null }; // bubble still receiving finals
const interimEl = { them: null, me: null };
const clockTime = (d) => [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');

function txEmpty(on) {
  const e = txList.querySelector('.tx-empty');
  if (e) e.hidden = !on;
}
function scrollTx() { txList.scrollTop = txList.scrollHeight; }

function addChip(who, text, interim) {
  let chip = interim ? chipsEl.querySelector('.chip.interim.' + who) : null;
  if (!chip) {
    chip = document.createElement('span');
    chip.className = 'chip ' + who + (interim ? ' interim' : '');
    chipsEl.appendChild(chip);
  }
  chip.textContent = text;
  if (interim) chipsEl.appendChild(chip); // keep the live partial last
  while (chipsEl.children.length > 8) chipsEl.firstChild.remove();
}
function dropInterim(who) {
  if (interimEl[who]) { interimEl[who].remove(); interimEl[who] = null; }
  const chip = chipsEl.querySelector('.chip.interim.' + who);
  if (chip) chip.remove();
}
function makeMsg(who, extraClass, time = new Date()) {
  const m = document.createElement('div');
  m.className = 'msg ' + who + (extraClass ? ' ' + extraClass : '');
  const txt = document.createElement('div'); txt.className = 'txt';
  const whoEl = document.createElement('div'); whoEl.className = 'who';
  whoEl.textContent = whoLabel(who) + ' · ' + clockTime(time);
  m.append(txt, whoEl);
  return { el: m, txt, whoEl };
}
let lastVoice = 0;
function addFinal(who, text, start, wordTime) {
  const time = start || interimEl[who]?.firstSeen || new Date();
  // A video can contain both turns on the same system audio channel.
  // Split clear answer openings only, preserving the original source.
  if (who === 'them' && !isMeeting()) {
    const reply = /^(?:considering my |well,? I |I would |I'm |my experience |yes, I |no, I |bueno,? yo |considerando mi |mi experiencia |sí, yo )/i;
    const boundary = text.indexOf('? ');
    if (boundary >= 0 && reply.test(text.slice(boundary + 2).trimStart())) {
      const question = text.slice(0, boundary + 1);
      addFinal(who, question, time);
      closeBubble(who);
      addFinal(who, text.slice(boundary + 2).trimStart(), wordTime?.(question.trim().split(/\s+/).length) || time);
      return;
    }
    if (/\?$/.test(openBubble[who]?.text || '') && reply.test(text)) closeBubble(who);
  }
  if (!window.Question.isBackchannel(text)) noteSpeech();
  dropInterim(who);
  txEmpty(false);
  let b = openBubble[who];
  if (!b) {
    b = Object.assign({ who, text: '', time }, makeMsg(who, '', time));
    bubbles.push(b);
    openBubble[who] = b;
    txList.appendChild(b.el);
  }
  // The loop can span several finals, so the whole bubble is checked.
  b.text = window.Question.collapseRepeats(b.text + (b.text ? ' ' : '') + text);
  b.finalAt = performance.now();
  b.voiceAt = lastVoice && b.finalAt-lastVoice < 5000 ? lastVoice : null;
  b.txt.textContent = b.text;
  addChip(who, text, false);
  scheduleSessionLog();
  scrollTx();
}
function setInterim(who, text, start) {
  if (!text) { dropInterim(who); return; }
  txEmpty(false);
  if (!interimEl[who]) {
    const time = start || new Date();
    interimEl[who] = makeMsg(who, 'interim', time).el;
    interimEl[who].firstSeen = time;
  }
  interimEl[who].querySelector('.txt').textContent = text;
  txList.appendChild(interimEl[who]); // stays at the bottom
  addChip(who, text, true);
  scrollTx();
}
function closeBubble(who) {
  const b = openBubble[who];
  openBubble[who] = null;
  if (b && who === 'them' && localAnswers('them') && autoAnswer && sources.them) localAnswer(b, false);
}

// bubble: the phrase that was answered (local answers); else the latest one.
function markQuestion(who, bubble, reply) {
  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    if (b.who !== who || (bubble && b !== bubble)) continue;
    if (!b.whoEl.querySelector('.q')) {
      const q = document.createElement('span'); q.className = 'q'; q.textContent = isMeeting() && !reply ? ' · Nota' : ' · Pregunta detectada';
      b.whoEl.appendChild(q);
    }
    return;
  }
}

// --- answers: history with navigation ---
const isNoAnswer = (t) => !t || /^[-—–\s.]+$/.test(t);
let answers = [];   // [{id, who, question, text, mode, time, done}]
let view = -1;      // index of the answer on screen
let autoAnswer = true;   // interviewer: answer each phrase automatically
let mineAnswers = true;  // also answer the questions *you* ask (microphone)
let manualPending = false;
// "Mis preguntas / Mis frases" is remembered per mode: on by default in
// interviews, off in meetings and classes (the mic also picks up the room).
const mineKey = () => (isMeeting() ? 'mineAnswers.meeting' : 'mineAnswers');
function loadMineAnswers() {
  try {
    const v = localStorage.getItem(mineKey());
    mineAnswers = isMeeting() ? v === 'on' : v !== 'off';
  } catch (_) { mineAnswers = !isMeeting(); }
}
try { autoAnswer = localStorage.getItem('autoAnswer') !== 'off'; } catch (_) {}
loadMineAnswers();

// Gateway output is capped by tokens; keep the configured character limit too.
function limitChars(text) {
  const clean = String(text || '').trim();
  if (clean.length <= responseChars) return clean;
  const room = responseChars - 1;
  const cut = clean.slice(0, room);
  const sp = cut.lastIndexOf(' ');
  return (sp >= room * 0.65 ? cut.slice(0, sp) : cut).trimEnd() + '…';
}
// Screenshot answers may carry code: they are not cut to the spoken-answer limit.
// Suggested answers in meetings ("💬 Respuesta:" + bullets) drop the label and
// are not cut either: the prompt already bounds them.
const answerText = (a) => (a.mode === 'screenshot' ? String(a.text || '').trim()
  : isMeeting() && window.Notes.isReply(a.text) ? window.Notes.replyBody(a.text)
  : limitChars(window.Question.tidyAnswer(a.text)));
const isMeetingReply = (a) => a.mode === 'reply' || (isMeeting() && window.Notes.isReply(a.text));
// Paragraph lines -> <p>, "• "/"- " lines -> one <ul> per run of bullets,
// ``` fenced blocks -> <pre> (code from screenshot answers).
function formatAnswer(target, text) {
  target.replaceChildren();
  let ul = null, pre = null, code = [];
  for (const raw of String(text).split('\n')) {
    if (/^\s*```/.test(raw)) {
      if (pre) { pre = null; code = []; }
      else { pre = document.createElement('pre'); target.appendChild(pre); ul = null; }
      continue;
    }
    if (pre) { code.push(raw.replace(/\s+$/, '')); pre.textContent = code.join('\n'); continue; }
    const line = raw.trim();
    if (!line) continue;
    const bullet = line.match(/^(?:[•●▪]|[*-](?=\s))\s*(.*)$/);
    if (bullet) {
      if (!ul) { ul = document.createElement('ul'); target.appendChild(ul); }
      const li = document.createElement('li'); mdInline(li, bullet[1]); ul.appendChild(li);
    } else {
      ul = null;
      const p = document.createElement('p'); mdInline(p, line); target.appendChild(p);
    }
  }
}
const ansEmpty = () => (isClass()
  ? 'Las notas de la clase (ideas principales, ejemplos, tareas) aparecerán aquí. Pulsa 📝 Resumir al terminar.'
  : isMeeting()
  ? 'Las notas (ideas, pendientes, decisiones) aparecerán aquí mientras conversan. Pulsa 📝 Resumir al terminar.'
  : 'Las sugerencias aparecerán aquí cuando el entrevistador haga una pregunta.');
function renderAnswer() {
  const a = answers[view];
  const hint = a?.done && !isMeeting() && a.who === 'them' ? window.Question.followUp(a.text) : '';
  const details = el('followUp');
  if (el('followUpText').textContent !== hint) details.open = false;
  details.hidden = !hint;
  el('followUpText').textContent = hint;
  el('prevAns').disabled = view <= 0;
  el('nextAns').disabled = view < 0 || view >= answers.length - 1;
  el('ansPos').textContent = a ? (view + 1) + ' / ' + answers.length : '';
  el('ansPane').classList.toggle('generating', !!(a && !a.done));
  el('ansPane').classList.toggle('mine', !!(a && a.who === 'me'));
  if (!a) {
    el('ansTitle').textContent = '';
    ansEl.textContent = ansEmpty();
    ansEl.classList.add('empty');
    el('ansMeta').textContent = '';
    el('copyAns').disabled = true;
    return;
  }
  const q = String(a.question || '').trim();
  el('ansTitle').textContent = q.length > 160 ? q.slice(0, 159) + '…' : q;
  const t = a.text.trim();
  // "Pensando…" only while it is generating: a finished answer that came back
  // empty must not look stuck.
  if (t.length < 3 || isNoAnswer(t)) { ansEl.textContent = a.done ? 'Sin respuesta del modelo.' : 'Pensando…'; ansEl.classList.add('empty'); }
  else { formatAnswer(ansEl, answerText(a)); ansEl.classList.remove('empty'); }
  const label = a.mode === 'screenshot' ? 'Sugerencia (captura)' : isMeetingReply(a) ? 'Respuesta sugerida' : isMeeting()
    ? (a.who === 'me' ? 'Nota (tú)' : 'Nota')
    : a.who === 'me' ? 'Tu pregunta' : a.mode === 'manual' ? 'Respuesta (manual)' : 'Respuesta (auto)';
  el('ansMeta').textContent = label + ' · ' + clockTime(a.time);
  el('copyAns').disabled = !a.done;
}
function showAnswer(i) {
  if (!answers.length) return;
  view = Math.max(0, Math.min(answers.length - 1, i));
  renderAnswer();
}
function removeAnswer(a) {
  const i = answers.indexOf(a);
  if (i < 0) return;
  answers.splice(i, 1);
  if (view > i) view--;
  else if (view === i) view = Math.min(i, answers.length - 1);
  renderAnswer();
}
el('prevAns').onclick = () => showAnswer(view - 1);
el('nextAns').onclick = () => showAnswer(view + 1);
el('copyAns').onclick = async () => {
  const a = answers[view];
  if (!a) return;
  try { await navigator.clipboard.writeText(answerText(a)); setStatus('Respuesta copiada'); }
  catch (_) { setStatus('No se pudo copiar', true); }
};

// Live answers are generated by the voice gateway after each phrase
// (suggest=auto) or on request (Suggest), and arrive on that source's socket:
// start → delta* → end. A newer phrase cancels the one in flight; "—" means
// "no answer needed". who: 'them' (interviewer) or 'me' (your own questions).
// Suggestions for "Mm-hmm"/"Claro"-style acknowledgements, and for microphone
// phrases that are just the interviewer's voice leaking through the speakers,
// are dropped so they never replace the useful answer on screen.
const ignoredSuggestions = new Set();
function recentTheirText() {
  const recent = bubbles.filter((b) => b.who === 'them').slice(-4).map((b) => b.text);
  const live = interimEl.them && interimEl.them.querySelector('.txt');
  if (live) recent.push(live.textContent);
  return recent.join(' ');
}
const isEchoOfThem = (text) => window.Question.isEcho(text, recentTheirText());
function skipSuggestion(who, transcript) {
  if (!String(transcript || '').trim()) return false; // nothing to judge by
  if (who === 'them' && manualPending) return false;  // you asked for it
  if (window.Question.isBackchannel(transcript)) return true;
  // Interview: "…te voy a explicar la dinámica, ¿ya?" is not a question.
  if (who === 'them' && !isMeeting() && window.Question.isOnlyTagQuestion(transcript)) return true;
  return who === 'me' && isEchoOfThem(transcript);
}
// Meeting / class notes: one line only, and none that repeats a recent note
// or just restates an open item from the memory.
function isRepeatedLiveNote(a) {
  a.text = window.Notes.firstNote(a.text);
  if (!a.text) return true;
  const previous = answers.filter((x) => x !== a && x.done && x.mode !== 'screenshot' && x.mode !== 'reply').slice(-30).map((x) => x.text);
  const kind = isClass() ? 'class' : 'meeting';
  const open = (memory.items || []).filter((it) => !it.done && (it.kind || 'meeting') === kind).map((it) => it.text);
  return window.Notes.isRepeatedNote(a.text, previous, open);
}
// Interview: an automatic answer that mostly repeats one of the last few
// (the interviewer kept talking about the same question) adds nothing.
function isRepeatedAutoAnswer(a) {
  const previous = answers.filter((x) => x !== a && x.done && x.who === a.who && x.mode !== 'screenshot').slice(-4).map((x) => x.text);
  return window.Question.isRepeatedAnswer(a.text, previous);
}
function onGatewaySuggestion(who, m) {
  if (shots.length) return;
  if (ignoredSuggestions.has(m.id)) {
    if (m.status !== 'start' && m.status !== 'delta') ignoredSuggestions.delete(m.id);
    return;
  }
  if (m.status === 'start' && skipSuggestion(who, m.transcript)) {
    ignoredSuggestions.add(m.id);
    return;
  }
  if (m.status === 'start') {
    const followLatest = view === answers.length - 1;
    const mode = who === 'me' ? 'mine' : manualPending ? 'manual' : 'auto';
    answers.push({ id: m.id, who, question: m.transcript || '', text: '', mode, time: new Date(), done: false, bubble: m.bubble || null });
    if (who === 'them') manualPending = false;
    if (followLatest || view < 0) view = answers.length - 1;
    setStatus('Generando respuesta…', 'busy');
    renderAnswer();
    return;
  }
  const a = answers.find((x) => x.id === m.id);
  if (m.status === 'error' && /no hay texto nuevo/i.test(m.message || '')) {
    if (who === 'them' && !answers.some((x) => !x.done)) setStatus('Sin texto nuevo para responder');
    if (a) removeAnswer(a);
    return;
  }
  if (!a) return;
  if (m.status === 'delta') {
    a.text += m.delta || '';
    const t = a.text.trim();
    if (t.length >= 3 && !isNoAnswer(t) && isCompact()) setLayout('expanded');
    if (answers[view] === a) renderAnswer();
    return;
  }
  a.done = true;
  if (m.status === 'end') {
    a.text = String(m.suggestion || a.text);
    if (isNoAnswer(a.text.trim())) { removeAnswer(a); if (who === 'them') setStatus('Sin pregunta'); return; }
    if (isMeeting() && a.mode !== 'screenshot') {
      if (window.Notes.isReply(a.text)) a.mode = 'reply'; // a question to you: keep the whole answer
      else if (isRepeatedLiveNote(a)) { removeAnswer(a); setStatus(idleStatus()); return; }
    } else if (a.mode === 'auto' && isRepeatedAutoAnswer(a)) {
      removeAnswer(a); setStatus(idleStatus()); return; // same answer again: keep the one on screen
    }
    // The interviewer's matching phrase may only arrive after the echo started.
    if (who === 'me' && isEchoOfThem(a.question)) { removeAnswer(a); setStatus(idleStatus()); return; }
    markQuestion(who, a.bubble, a.mode === 'reply');
    scheduleSessionLog();
    setStatus(idleStatus());
    renderAnswer();
  } else if (m.status === 'cancelled') {
    removeAnswer(a); // a newer phrase took over; its 'start' follows
  } else if (m.status === 'error') {
    removeAnswer(a);
    // The gateway's own LLM failed: answer the same phrase with the local call
    // (iamiko chat, or OpenAI when that is down too).
    const b = who === 'them' && !String(a.id).startsWith('local-') && sources.them
      && (a.bubble || [...bubbles].reverse().find((x) => x.who === 'them'));
    if (b) {
      logEvent('Sugerencia del gateway falló (' + (m.message || 'error') + '); respaldo con LLM local');
      localAnswer(b, a.mode === 'manual');
      return;
    }
    setStatus('Respuesta: ' + (m.message || 'error'), true);
  }
}

// STT backup (Deepgram directly) sends no suggestions, so answers come from
// the local LLM call (last few phrases as context); also used when the
// gateway's own suggestion fails. Same start → end/error/cancelled flow as the
// gateway; a newer phrase cancels.
let localSeq = 0;
const timings = [];
window.api.onAnswerText((id, partial) => {
  const a = answers.find(x => x.id === id && !x.done);
  if (!a) return;
  a.text = partial;
  if (answers[view] === a) {
    if (partial.trim().length >= 3 && !isNoAnswer(partial.trim()) && isCompact()) setLayout('expanded');
    renderAnswer();
    if (a.timing) window.Question.observe(a.timing, partial, Math.round(performance.now()-a.origin), false);
  }
});
function recordTiming(a, status, provider) {
  if (!a?.timing) return;
  const row = a.timing;
  row.status = status;
  row.provider = provider || services.chat;
  row.end = Math.round(performance.now()-a.origin);
  timings.push(row);
  a.timing = null;
  logEvent('Latencia desde voz estimada o STT final (ms) ' + JSON.stringify(window.Question.latency(timings)));
}
async function localAnswer(b, manual) {
  if (shots.length) return;
  const tr = isMeeting() || manual ? b.text : window.Question.interviewTurn(bubbles.slice(0, bubbles.indexOf(b)+1));
  if (!tr) return;
  const id = 'local-' + (++localSeq);
  answers.filter((a) => a.who === 'them' && !a.done && String(a.id).startsWith('local-'))
    .forEach(a => { recordTiming(a, 'cancelled'); removeAnswer(a); });
  if (manual) manualPending = true;
  onGatewaySuggestion('them', { status: 'start', id, transcript: tr, bubble: b });
  const recent = bubbles.filter((x) => x.who === 'them' && x.text).slice(-3).map((x) => x.text).join('\n');
  let r;
  const active = answers.find(x => x.id === id);
  if (!active) return;
  active.origin = manual ? performance.now() : b.voiceAt ?? b.finalAt ?? performance.now();
  if (!isMeeting()) active.timing = {stt:manual || !b.voiceAt ? null : Math.round(b.finalAt-b.voiceAt), request:Math.round(performance.now()-active.origin)};
  const prior = isMeeting() ? [] : bubbles.slice(0, bubbles.indexOf(b)).slice(-12)
    .filter(x => !window.Question.isBackchannel(x.text))
    .map(x => ({who:x.who, text:window.Question.technicalText(x.text)}));
  try { r = await window.api.suggest(isMeeting() ? recent || tr : tr, isMeeting() ? undefined : id, prior); } catch (err) { r = { ok: false, error: err.message || String(err) }; }
  if (r && r.provider && r.provider !== llmProviderSeen) {
    if (llmProviderSeen || r.provider !== 'iamiko') {
      logEvent('Respuestas con ' + (SERVICE_NAMES[r.provider] || r.provider) + (r.provider !== services.chat ? ' (respaldo)' : ''));
    }
    llmProviderSeen = r.provider;
  }
  if (!answers.some((a) => a.id === id && !a.done)) return; // cancelled meanwhile
  if (active.timing && r?.ok && answers[view] === active)
    window.Question.observe(active.timing, r.text, Math.round(performance.now()-active.origin), true);
  recordTiming(active, r?.ok ? 'end' : 'error', r?.provider);
  onGatewaySuggestion('them', r && r.ok
    ? { status: 'end', id, suggestion: r.text }
    : { status: 'error', id, message: (r && r.error) || 'error' });
}

const suggestMode = (who) => (shots.length || localAnswers(who)) ? 'off'
  : (who === 'them' ? (autoAnswer ? 'auto' : 'manual') : (mineAnswers ? 'auto' : 'off'));

// Opens a source in the call language: the voice gateway, or the STT service
// picked in Servicios (Deepgram / personalizado), or Deepgram directly while
// in STT backup.
function openConn(who) {
  connGateway[who] = sttViaGateway(who);
  if (connGateway[who]) { conns[who].open(sttUrl, sttKey, sttModel, liveLang(), suggestMode(who)); return; }
  const d = directStt();
  conns[who].open(d.url, d.key, d.model, liveLang(), 'off');
}
function switchToSttBackup(who) {
  if (services.stt !== 'iamiko' || sttBackup[who] || !dgKey || !sources[who]) return;
  sttBackup[who] = true;
  const name = who === 'me' ? 'micrófono' : 'entrevistador';
  logEvent('Servidor STT sin respuesta (' + name + '): respaldo con Deepgram directo');
  setStatus('Respaldo STT: Deepgram directo (' + name + ')', 'busy');
  openConn(who);
}

// Sends rules + CV/JD to one connection (or both when who is omitted).
async function configureGateway(resetHistory, who) {
  // Deepgram (STT backup) only understands its own messages.
  const list = (who ? [who] : ['them', 'me']).filter((w) => connGateway[w]);
  await Promise.all(list.map(async (w) => {
    const g = await window.api.gatewayConfig(resetHistory, w === 'me' ? 'candidate' : 'interviewer');
    responseChars = g.responseChars || responseChars;
    if (sources[w]) conns[w].configure(Object.assign({}, g.configure, { suggest: suggestMode(w) }));
  }));
}

function applyAutoUi() {
  const b = el('autoBtn');
  b.classList.toggle('on', autoAnswer);
  b.setAttribute('aria-pressed', String(autoAnswer));
  const name = isMeeting() ? 'Notas en vivo' : 'Auto respuesta';
  b.textContent = (autoAnswer ? '● ' : '○ ') + name;
  b.title = isClass()
    ? 'Anotar automáticamente ideas principales, ejemplos y tareas de la clase'
    : isMeeting()
    ? 'Anotar automáticamente ideas, pendientes y decisiones de lo que dicen los demás'
    : 'Responder automáticamente al terminar cada pregunta del entrevistador';
}
el('autoBtn').onclick = () => {
  autoAnswer = !autoAnswer;
  try { localStorage.setItem('autoAnswer', autoAnswer ? 'on' : 'off'); } catch (_) {}
  applyAutoUi();
  if (sources.them) configureGateway(false, 'them');
  setStatus(idleStatus());
};
applyAutoUi();

function applyMineUi() {
  const b = el('mineBtn');
  b.classList.toggle('on', mineAnswers);
  b.setAttribute('aria-pressed', String(mineAnswers));
  const name = isMeeting() ? 'Mis frases' : 'Mis preguntas';
  b.textContent = (mineAnswers ? '● ' : '○ ') + name;
  b.title = isMeeting()
    ? 'Anotar también lo que dices tú (micrófono)'
    : 'Sugerir también respuestas a las preguntas que haces tú (micrófono)';
}
el('mineBtn').onclick = () => {
  mineAnswers = !mineAnswers;
  try { localStorage.setItem(mineKey(), mineAnswers ? 'on' : 'off'); } catch (_) {}
  applyMineUi();
  if (sources.me) configureGateway(false, 'me');
  setStatus(isMeeting()
    ? (mineAnswers ? 'También anoto lo que dices tú' : 'Solo anoto lo que dicen los demás')
    : (mineAnswers ? 'También respondo tus preguntas' : 'Solo respuestas al entrevistador'));
};
applyMineUi();

// Ask for an answer now: close the phrase in progress, then request it.
function answerNow() {
  if (shots.length) return;
  if (!sources.them) { setStatus(isClass() ? 'Activa 🖥 para escuchar la clase' : isMeeting() ? 'Activa 🖥 para escuchar la reunión' : 'Activa 🖥 para escuchar al entrevistador', true); return; }
  conns.them.control('Finalize');
  setStatus('Pidiendo respuesta…', 'busy');
  if (localAnswers('them')) {
    // Answer the latest interviewer phrase once Finalize has flushed it.
    setTimeout(() => {
      const b = [...bubbles].reverse().find((x) => x.who === 'them');
      if (!b) { setStatus('Sin texto nuevo para responder'); return; }
      if (openBubble.them === b) openBubble.them = null; // don't auto-answer it again
      localAnswer(b, true);
    }, 400);
    return;
  }
  manualPending = true;
  setTimeout(() => { if (!shots.length) conns.them.control('Suggest'); }, 200);
}
el('answerBtn').onclick = answerNow;

// --- screenshots: capture the screen, attach it to the conversation and,
// on request, answer from the latest capture ---
let shots = []; // [{id, file, time, prompt, el}]
let shotBusy = false;
async function captureScreenshot() {
  if (shotBusy) return;
  shotBusy = true;
  el('shotBtn').disabled = true;
  setStatus('Capturando pantalla…', 'busy');
  let r;
  try { r = await window.api.captureScreen(); } catch (err) { r = { ok: false, error: err.message || String(err) }; }
  shotBusy = false;
  el('shotBtn').disabled = false;
  if (!r || !r.ok) { setStatus('Captura: ' + (r && r.error || 'error'), true); return; }
  const shot = { id: r.id, file: r.file || '', time: new Date(r.time || Date.now()), prompt: '' };
  const previous = shots.at(-1);
  if (previous) previous.el.querySelectorAll('input, button').forEach((control) => { control.disabled = true; });
  shots.push(shot);
  configureGateway(false);
  manualPending = false;
  el('answerBtn').setAttribute('aria-disabled', 'true');
  answers.filter((a) => !a.done).forEach(removeAnswer);
  view = -1;
  renderAnswer();
  addShotBubble(shot, r.dataUrl);
  scheduleSessionLog();
  if (isCompact()) setLayout('expanded');
  setStatus('Captura adjunta — pulsa 💡 Sugerir para pedir una respuesta');
}
el('shotBtn').onclick = captureScreenshot;

function addShotBubble(shot, dataUrl) {
  txEmpty(false);
  const m = document.createElement('div');
  m.className = 'msg shot';
  const img = document.createElement('img');
  img.src = dataUrl;
  img.alt = 'Captura de pantalla';
  img.title = 'Clic para ampliar';
  img.onclick = () => m.classList.toggle('big');
  const row = document.createElement('div');
  row.className = 'shot-row';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 1000;
  input.placeholder = '¿Qué necesitas? (opcional)';
  input.setAttribute('aria-label', 'Pregunta sobre la captura');
  const btn = document.createElement('button');
  btn.className = 'small primary';
  btn.type = 'button';
  btn.textContent = '💡 Sugerir';
  btn.title = 'Sugerir una respuesta sobre esta captura';
  const go = () => { if (!btn.disabled) suggestFromShot(shot, input.value, btn); };
  btn.onclick = go;
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } });
  row.append(input, btn);
  const whoEl = document.createElement('div');
  whoEl.className = 'who';
  whoEl.textContent = '📸 Captura · ' + clockTime(shot.time) + (shot.file ? ' · ' + shot.file.split(/[\\/]/).pop() : '');
  m.append(img, row, whoEl);
  shot.el = m;
  // Stay above the live (interim) bubbles, which keep themselves last.
  const firstInterim = txList.querySelector('.msg.interim');
  if (firstInterim) txList.insertBefore(m, firstInterim); else txList.appendChild(m);
  scrollTx();
}

let shotReqSeq = 0;
async function suggestFromShot(shot, prompt, btn) {
  if (shots.at(-1) !== shot) return;
  if (btn) btn.disabled = true;
  shot.prompt = String(prompt || '').trim();
  const id = 'shotreq-' + (++shotReqSeq);
  const question = '📸 ' + (shot.prompt || 'Captura de pantalla · ' + clockTime(shot.time));
  const a = { id, who: 'them', question, text: '', mode: 'screenshot', time: new Date(), done: false };
  answers.push(a);
  view = answers.length - 1;
  if (isCompact()) setLayout('expanded');
  setStatus('Analizando la captura…', 'busy');
  renderAnswer();
  let r;
  try {
    r = await window.api.suggestScreenshot(shot.id, { prompt: shot.prompt }, id);
  } catch (err) { r = { ok: false, error: err.message || String(err) }; }
  if (shots.at(-1) !== shot || !answers.includes(a)) return;
  if (btn) btn.disabled = false;
  const got = String(r && r.text || '').trim();
  if (!r || !r.ok || !got || isNoAnswer(got)) {
    removeAnswer(a);
    setStatus('Captura: ' + (r && !r.ok && r.error || 'el modelo no devolvió respuesta; pulsa 💡 Sugerir otra vez'), true);
    return;
  }
  // Detectar si es un test y agregar mensaje de confirmación
  const textLower = got.toLowerCase();
  const isTest = /test|psicolaboral|evaluacion|evaluación|prueba|reclutamiento|mundo laboral/.test(textLower);
  let finalText = got;
  if (isTest && !/estoy listo|listo para|vamos a|empecemos|analizando/.test(textLower)) {
    finalText = '✅ **Listo para ayudarte con el test**\n\n' + got;
  }
  a.text = finalText;
  a.done = true;
  scheduleSessionLog();
  setStatus('Sugerencia lista');
  renderAnswer();
}
window.api.onScreenshotDelta((reqId, text) => {
  const a = answers.find((x) => x.id === reqId && !x.done);
  if (!a) return;
  a.text = text;
  if (answers[view] === a) renderAnswer();
});

// --- audio sources ---
// The worklet hands over ready Int16 frames of SEND_SAMPLES (~200 ms) and a
// level every ~100 ms: a handful of wake-ups per second instead of ~125.
function recorderNode(ctx, echoGate) {
  return new AudioWorkletNode(ctx, 'recorder-worklet', {
    numberOfInputs: echoGate ? 2 : 1,
    processorOptions: { frameSamples: SEND_SAMPLES, levelSamples: SEND_SAMPLES / 2, echoGate },
  });
}
// Echo filter on the microphone (on unless localStorage.echoGate === 'off').
const echoGateOn = () => { try { return localStorage.getItem('echoGate') !== 'off'; } catch (_) { return true; } };
// Worklet → 200 ms Int16 frames → its gateway connection (+ level meter).
async function startPipeline(stream, conn, echoGate = false) {
  const ctx = new AudioContext({ sampleRate: SR });
  await ctx.audioWorklet.addModule('recorder-worklet.js');
  const src = ctx.createMediaStreamSource(stream);
  const node = recorderNode(ctx, echoGate);
  const silent = ctx.createGain();
  silent.gain.value = 0;
  node.port.onmessage = (ev) => {
    const m = ev.data;
    if (m.pcm) conn.send(m.pcm);
    else if (m.level != null) {
      conn.observeLevel(m.level);
      if (conn === conns.them && m.level > 0.008) lastVoice = performance.now();
      feedMeter(m.level);
    }
  };
  src.connect(node);
  node.connect(silent).connect(ctx.destination);
  return { stream, ctx, src, node, echoGate, ref: null };
}
// Feeds the system audio (interviewer) into the microphone worklet's second
// input, so it can mute the interviewer's voice leaking through the speakers.
// Called whenever either source starts or stops.
function syncEchoRef() {
  const me = sources.me;
  if (!me || !me.echoGate) return;
  const them = sources.them;
  if (them && !me.ref) {
    try {
      me.ref = me.ctx.createMediaStreamSource(them.stream);
      me.ref.connect(me.node, 0, 1);
    } catch (err) { me.ref = null; console.warn('[echo] ref', err.message || err); }
  } else if (!them && me.ref) {
    try { me.ref.disconnect(); } catch (_) {}
    me.ref = null;
  }
}
async function stopPipeline(p) {
  if (!p) return;
  try { if (p.ref) p.ref.disconnect(); } catch (_) {}
  try { p.node.disconnect(); } catch (_) {}
  try { p.src.disconnect(); } catch (_) {}
  try { await p.ctx.close(); } catch (_) {}
  try { p.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
}
function wireConn(who) {
  const c = conns[who];
  c.onFinal = (t, start, wordTime) => addFinal(who, t, start, wordTime);
  c.onInterim = (t, start) => setInterim(who, t, start);
  c.onUtterance = () => closeBubble(who);
  c.onSuggestion = (m) => onGatewaySuggestion(who, m);
  let lastRecovery = 0;
  c.onStall = () => {
    if (!sources[who] || Date.now() - lastRecovery < 30000) return;
    lastRecovery = Date.now();
    logEvent('Audio sin avance de transcripción · ' + whoLabel(who) + ' · ' + liveLang());
    flushInterim(who);
    closeBubble(who);
    if (connGateway[who] && dgKey) switchToSttBackup(who);
    else {
      setStatus('Reiniciando transcripción · ' + whoLabel(who), 'busy');
      openConn(who);
      configureGateway(false, who);
    }
  };
  c.onStatus = (m, e) => { if (e) setStatus((who === 'me' ? 'Micrófono · ' : '') + m, true); };
  // Dropped socket (e.g. gateway restart 1012): the connection retries by
  // itself; answers in flight on it are lost, the rest of the session stays.
  c.onReconnect = (state, code, delay) => {
    const name = who === 'me' ? 'micrófono' : 'entrevistador';
    if (state === 'reconnecting') {
      // Gateway down: after a few failed attempts, use Deepgram directly.
      // Deferred so the connection finishes scheduling its own retry first.
      const now = Date.now();
      sttDrops[who] = sttDrops[who].filter((t) => now - t < STT_FLAP_WINDOW_MS).concat(now);
      const flapping = sttDrops[who].length >= STT_FLAP_DROPS;
      if ((++sttFails[who] >= STT_BACKUP_AFTER || flapping) && services.stt === 'iamiko' && !sttBackup[who] && dgKey) {
        flushInterim(who);
        closeBubble(who);
        answers.filter((a) => a.who === who && !a.done).forEach(removeAnswer);
        setTimeout(() => switchToSttBackup(who), 0);
        return;
      }
      flushInterim(who);
      closeBubble(who);
      answers.filter((a) => a.who === who && !a.done).forEach(removeAnswer);
      logEvent('Conexión perdida (' + name + ', código ' + code + '); reintentando en ' + Math.round(delay / 1000) + ' s');
      setStatus('Reconectando ' + name + '… (' + code + ', ' + Math.round(delay / 1000) + ' s)', 'busy');
    } else {
      sttFails[who] = 0;
      logEvent('Reconectado (' + name + ')');
      setStatus(who === 'them' ? idleStatus() : 'Micrófono reconectado');
    }
  };
}
function setSourceUi(who, on) {
  const b = el(who === 'them' ? 'sysBtn' : 'micBtn');
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
}

async function startSource(who) {
  const missingStt = sttMissing();
  if (missingStt) { setStatus(missingStt, true); return; }
  // Each start tries the voice gateway again; without its token, Deepgram directly.
  sttBackup[who] = services.stt === 'iamiko' && !sttKey;
  sttFails[who] = 0;
  sttDrops[who] = [];
  let stream = null;
  try {
    if (who === 'them') {
      setStatus('Conectando con el audio del sistema…');
      const noDsp = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: noDsp });
      display.getVideoTracks().forEach((t) => t.stop());
      stream = new MediaStream(display.getAudioTracks());
      const at = stream.getAudioTracks()[0];
      if (!at) throw new Error('sin pista de audio (loopback)');
      // macOS: if "System Audio Recording" isn't granted, Chromium hands back a
      // track that is already 'ended' and never delivers samples (no error).
      if (at.readyState === 'ended') {
        throw new Error(IS_MAC
          ? 'macOS bloqueó el audio del sistema. Activa meeting-AIsist en Ajustes > Privacidad y seguridad > Grabación de pantalla y audio del sistema, y reabre la app.'
          : 'la pista de audio del sistema terminó al iniciar');
      }
      try { await at.applyConstraints(noDsp); } catch (_) {}
      console.log('[cap] track', at.label, JSON.stringify(at.getSettings()));
    } else {
      setStatus('Conectando con el micrófono…');
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    }
    wireConn(who);
    openConn(who);
    sources[who] = await startPipeline(stream, conns[who], who === 'me' && echoGateOn());
    syncEchoRef();
    await configureGateway(true, who);
    logEvent('Inicio de transcripción · ' + (who === 'me' ? 'micrófono' : 'audio del sistema') + ' · idioma ' + liveLang() + ' · ' + (connGateway[who] ? 'iamiko' : directStt().name));
    setSourceUi(who, true);
    updateRunning();
    setStatus(sttBackup[who] ? 'Respaldo STT: Deepgram directo'
      : !connGateway[who] ? 'Transcripción: ' + directStt().name + (who === 'me' ? ' (micrófono)' : '')
      : who === 'them' ? idleStatus() : 'Micrófono activo');
  } catch (err) {
    console.error('[cap] start error', who, err.message || err);
    try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    await stopSource(who);
    setStatus((who === 'me' ? 'Micrófono: ' : 'Error: ') + (err.message || err), true);
  }
}
async function stopSource(who) {
  const p = sources[who];
  sources[who] = null;
  syncEchoRef(); // before the interviewer's tracks stop
  try { conns[who].close(); } catch (_) {}
  await stopPipeline(p);
  flushInterim(who);
  closeBubble(who);
  if (who === 'them') manualPending = false;
  answers.filter((a) => a.who === who && !a.done).forEach(removeAnswer);
  setSourceUi(who, false);
  updateRunning();
}
// Stops everything (used before practice mode, which needs a connection).
async function stop() {
  await Promise.all([stopSource('them'), stopSource('me')]);
  if (!statusEl.classList.contains('err')) setStatus('Detenido');
}

// Call language selector (Español / English / Auto ES/EN), Ctrl+Shift+L toggles fixed languages. While
// listening, only the sockets are swapped: the audio pipelines keep feeding
// conns.them / conns.me. The transcript and earlier answers stay.
function applyLangUi() {
  el('themLang').value = callLang;
  el('themLang').classList.toggle('en', isEn());
}
async function setCallLang(lang) {
  const next = selectedLang(lang);
  if (next === callLang) return;
  callLang = next;
  applyLangUi();
  try { await window.api.setCallLang(callLang); } catch (_) {}
  const label = callLang === 'multi' ? 'automático ES/EN' : isEn() ? 'inglés' : 'español';
  logEvent('Idioma cambiado a ' + label);
  const live = ['them', 'me'].filter((w) => sources[w]);
  if (!live.length) { setStatus('Idioma: ' + label + ' (transcripción y respuestas)'); return; }
  manualPending = false;
  for (const w of live) {
    flushInterim(w);
    openBubble[w] = null; // new phrases start a new bubble
    answers.filter((a) => a.who === w && !a.done).forEach(removeAnswer);
    openConn(w);
  }
  await configureGateway(false);
  setStatus(callLang === 'multi' ? 'Idioma automático · español e inglés' : isEn() ? '🇬🇧 Escuchando en inglés — respuestas en inglés' : '🇪🇸 Escuchando en español');
}
el('themLang').onchange = () => setCallLang(el('themLang').value);
applyLangUi();

el('sysBtn').onclick =() => (sources.them ? stopSource('them').then(() => setStatus('Entrevistador en pausa')) : startSource('them'));
el('micBtn').onclick = () => (sources.me ? stopSource('me').then(() => setStatus('Micrófono apagado')) : startSource('me'));

// --- mode: interview <-> meeting ---
function applyModeUi() {
  appEl.classList.toggle('meeting', isMeeting());
  appEl.classList.toggle('class-mode', isClass());
  el('modeSel').value = appMode;
  el('sysBtn').title = isClass() ? 'Escuchar la clase (audio del sistema: Zoom, Meet, Teams, YouTube…)'
    : isMeeting() ? 'Escuchar a los demás (audio del sistema: Teams, Meet, Zoom…)' : 'Escuchar al entrevistador (audio del sistema)';
  el('themLang').title = isClass() ? 'Idioma de la clase' : isMeeting() ? 'Idioma de los demás' : 'Idioma del entrevistador';
  const empty = txList.querySelector('.tx-empty');
  if (empty) empty.textContent = isClass()
    ? 'Pulsa 🖥 para escuchar la clase (audio del sistema) y 🎙 para tus preguntas o una clase presencial.'
    : isMeeting()
    ? 'Pulsa 🖥 para escuchar la reunión (audio del sistema) y 🎙 para tu voz o una conversación en persona.'
    : 'Pulsa 🖥 para escuchar al entrevistador y 🎙 para tu voz.';
  el('ansPane').setAttribute('aria-label', isMeeting() ? 'Notas en vivo' : 'Respuesta sugerida');
  el('summarizeBtn').title = isClass()
    ? 'Resumir la clase: ideas principales, ejemplos y tareas (se guarda en la memoria)'
    : 'Resumir la conversación: ideas, pendientes y próximos pasos (se guarda en la memoria)';
  el('memBtn').title = isClass() ? 'Memoria: tareas y clases anteriores' : 'Memoria: pendientes y conversaciones anteriores';
  el('memTitle').textContent = isClass() ? '🧠 Memoria de clases' : '🧠 Memoria de conversaciones';
  el('memOpenTitle').textContent = isClass() ? 'Tareas abiertas' : 'Pendientes abiertos';
  el('memPastTitle').firstChild.textContent = isClass() ? 'Clases anteriores ' : 'Conversaciones anteriores ';
  el('memSummarize').textContent = isClass() ? '📝 Resumir clase actual' : '📝 Resumir conversación actual';
  el('memPlan').textContent = isClass() ? '📚 Plan de estudio' : '💡 Proponer próximos pasos';
  el('memPlan').title = isClass() ? 'Arma un plan de estudio: tareas urgentes, qué repasar y preguntas de autoevaluación'
    : 'Propone próximos pasos e iniciativas a partir de la memoria';
  el('meetingContextLabel').firstChild.textContent = isClass() ? 'Contexto de la clase ' : 'Contexto de las conversaciones ';
  el('meetingContext').placeholder = isClass()
    ? 'Ej.: Cálculo I, prof. Pérez — unidad de derivadas / curso online de Python, módulo 3…'
    : 'Ej.: reunión semanal del equipo de producto (Ana, Luis y yo) / grupo de amigos planeando un viaje…';
  el('meetingDocumentsLabel').firstChild.textContent = isClass() ? 'Material de la clase ' : 'Documentos relevantes ';
  el('endMeetingBtn').title = isClass()
    ? 'Terminar la clase: recoge las últimas frases, deja de escuchar, resume y guarda en la memoria'
    : isMeeting()
    ? 'Terminar la reunión: recoge las últimas frases, deja de escuchar, resume y guarda en la memoria'
    : 'Terminar la entrevista: recoge las últimas frases, deja de escuchar y guarda el log en el historial';
  applyAutoUi();
  applyMineUi();
  renderAnswer();
}
el('modeSel').onchange = async () => {
  const next = APP_MODES.includes(el('modeSel').value) ? el('modeSel').value : 'interview';
  if (next === appMode) return;
  appMode = await window.api.setMode(next);
  loadMineAnswers();
  applyModeUi();
  el('memPanel').hidden = true;
  // New rules + context for the live connections; forget previous turns.
  configureGateway(true);
  setStatus(isClass() ? 'Modo clase: ideas principales, ejemplos, tareas y resumen'
    : isMeeting() ? 'Modo reunión: notas en vivo, resumen y memoria' : 'Modo entrevista');
};

// --- memory panel (meeting mode) ---
let memory = { meetings: [], items: [] };
// Loaded now too: live notes compare against the open items (see Notes).
window.api.getMemory().then((m) => { if (m && Array.isArray(m.items)) memory = m; }).catch(() => {});
const dayLabel = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' });
};
function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function addList(target, title, arr, fmt) {
  if (!arr || !arr.length) return;
  target.appendChild(mk('h4', null, title));
  const ul = mk('ul');
  for (const x of arr) ul.appendChild(mk('li', null, fmt ? fmt(x) : x));
  target.appendChild(ul);
}
// Session folder (transcripción, resumen, pendientes, ideas…) in the explorer.
async function openFolder(folder) {
  const r = await window.api.openFolder(folder || '');
  if (!r || !r.ok) setStatus('No se pudo abrir la carpeta: ' + (r && r.error || 'error'), true);
}
function folderButton(folder) {
  const b = mk('button', 'small mem-folder', '📂 Abrir carpeta');
  b.type = 'button';
  b.title = folder;
  b.onclick = () => openFolder(folder);
  return b;
}
const itemLabel = (it) => it.text + (it.owner ? ' — ' + it.owner : '') + (it.due ? ' (entrega: ' + it.due + ')' : '');
// Meeting summary (fresh result or a stored meeting) into target.
function renderMeetingBody(target, m, newItems, resolvedItems) {
  if (m.kind === 'class') {
    if (m.summary) { target.appendChild(mk('h4', null, 'Resumen')); target.appendChild(mk('p', null, m.summary)); }
    addList(target, 'Ideas principales', m.ideas);
    addList(target, 'Ejemplos', m.examples);
    addList(target, 'Tareas', newItems, itemLabel);
    addList(target, 'Tareas anteriores cerradas', resolvedItems, itemLabel);
    addList(target, 'Para repasar', m.nextSteps);
    addList(target, 'Dudas para la próxima clase', m.questions);
    addList(target, 'Temas', m.topics);
    return;
  }
  if (m.summary) { target.appendChild(mk('h4', null, 'Resumen')); target.appendChild(mk('p', null, m.summary)); }
  addList(target, 'Ideas', m.ideas);
  addList(target, 'Decisiones', m.decisions);
  addList(target, 'Pendientes nuevos', newItems, itemLabel);
  addList(target, 'Pendientes anteriores resueltos', resolvedItems, itemLabel);
  addList(target, 'Próximos pasos', m.nextSteps);
  addList(target, 'Próximas iniciativas', m.initiatives);
  addList(target, 'Temas', m.topics);
}
function showMemResult(build, isError) {
  const box = el('memResult');
  box.replaceChildren();
  box.classList.toggle('err', !!isError);
  if (typeof build === 'string') box.textContent = build;
  else build(box);
  box.hidden = false;
  box.scrollIntoView({ block: 'nearest' });
}
// Plain-text answer with "TITLE" lines and "• " bullets -> headings + lists.
function formatPlan(target, text) {
  let ul = null;
  for (const raw of String(text).split(/\n+/)) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = line.match(/^(?:[•●▪*]|-(?=\s)|\d+[.)])\s*(.*)$/);
    if (bullet) {
      if (!ul) { ul = mk('ul'); target.appendChild(ul); }
      ul.appendChild(mk('li', null, bullet[1]));
    } else {
      ul = null;
      const heading = line.length < 60 && line === line.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(line);
      target.appendChild(mk(heading ? 'h4' : 'p', null, line.replace(/^#+\s*/, '')));
    }
  }
}
// Export buttons (Word / PDF) for a saved session id.
function exportButtons(id, onStatus) {
  const wrap = mk('span', 'export-btns');
  for (const [fmt, label] of [['docx', '📄 Word'], ['pdf', '📕 PDF']]) {
    const b = mk('button', 'small', label);
    b.type = 'button';
    b.title = fmt === 'pdf' ? 'Exportar todo (resumen, ideas, tareas, ejemplos, transcripción) a PDF' : 'Exportar todo (resumen, ideas, tareas, ejemplos, transcripción) a Word';
    b.onclick = () => exportSession(id, fmt, b, onStatus);
    wrap.appendChild(b);
  }
  return wrap;
}
async function exportSession(id, fmt, btn, onStatus) {
  const say = onStatus || ((msg, err) => setStatus(msg, err));
  if (!id) { say('No hay sesión guardada para exportar', true); return; }
  if (btn) btn.disabled = true;
  say(fmt === 'pdf' ? 'Exportando a PDF…' : 'Exportando a Word…');
  let r;
  try { r = await window.api.historyExport(id, fmt); } catch (err) { r = { ok: false, error: err.message || String(err) }; }
  if (btn) btn.disabled = false;
  if (r && r.canceled) { say(''); return; }
  if (!r || !r.ok) { say('No se pudo exportar: ' + (r && r.error || 'error'), true); return; }
  say('✓ Exportado: ' + r.file.split(/[\\/]/).pop());
}
const folderId = (folder) => String(folder || '').split(/[\\/]/).pop();

function renderMemory() {
  const kind = memKind();
  const cls = kind === 'class';
  const items = (memory.items || []).filter((it) => (it.kind || 'meeting') === kind);
  const open = items.filter((it) => !it.done);
  const done = items.filter((it) => it.done).slice(-30).reverse();
  const row = (it) => {
    const li = mk('li', it.done ? 'done' : '');
    const cb = mk('input');
    cb.type = 'checkbox';
    cb.checked = it.done;
    cb.title = it.done ? 'Marcar como pendiente' : 'Marcar como hecho';
    cb.onchange = async () => { memory = await window.api.setMemoryItem(it.id, cb.checked); renderMemory(); configureGateway(false); };
    const txt = mk('span', 'mem-text', it.text);
    const sub = [it.owner, it.createdAt && 'desde ' + dayLabel(it.createdAt)].filter(Boolean).join(' · ');
    if (sub) txt.appendChild(mk('span', 'mem-sub', sub));
    const del = mk('button', null, '✕');
    del.type = 'button';
    del.title = cls ? 'Eliminar tarea' : 'Eliminar pendiente';
    del.setAttribute('aria-label', del.title);
    del.onclick = async () => { memory = await window.api.removeMemoryItem(it.id); renderMemory(); configureGateway(false); };
    li.append(cb, txt, del);
    return li;
  };
  el('memOpen').replaceChildren(...(open.length ? open.map(row) : [mk('li', 'mem-empty', cls ? 'Sin tareas abiertas.' : 'Sin pendientes abiertos.')]));
  el('memDone').replaceChildren(...done.map(row));
  el('memDoneLabel').textContent = 'Completados (' + items.filter((it) => it.done).length + ')';

  const meetings = (memory.meetings || []).filter((m) => (m.kind || 'meeting') === kind).reverse();
  const wrap = el('memMeetings');
  wrap.replaceChildren();
  if (!meetings.length) wrap.appendChild(mk('div', 'mem-empty', cls
    ? 'Aún no hay clases resumidas. Escucha una clase y pulsa 📝 Resumir.'
    : 'Aún no hay conversaciones resumidas. Escucha una conversación y pulsa 📝 Resumir.'));
  for (const m of meetings) {
    const d = mk('details', 'mem-meeting');
    const sum = mk('summary', null, m.title || 'Conversación');
    sum.appendChild(mk('span', 'muted', dayLabel(m.startedAt)));
    const body = mk('div', 'mem-result');
    renderMeetingBody(body, m, (memory.items || []).filter((it) => it.meetingId === m.id), null);
    const untitled = cls ? 'Clase' : 'Conversación';
    const del = mk('button', 'small mem-del', 'Eliminar de la memoria');
    del.type = 'button';
    del.onclick = async () => {
      if (!confirm('¿Eliminar «' + (m.title || untitled) + '» y sus ' + (cls ? 'tareas' : 'pendientes') + ' de la memoria? No se puede deshacer.')) return;
      memory = await window.api.removeMemoryMeeting(m.id);
      renderMemory();
      configureGateway(false);
    };
    d.append(sum, body);
    if (m.folder) {
      const h = mk('button', 'small mem-folder', '📚 Ver en historial');
      h.type = 'button';
      h.onclick = () => openHistory(m.folder.split(/[\\/]/).pop());
      d.appendChild(h);
      d.appendChild(folderButton(m.folder));
      d.appendChild(exportButtons(folderId(m.folder)));
    }
    d.appendChild(del);
    wrap.appendChild(d);
  }
  el('memInfo').textContent = cls
    ? open.length + ' tarea' + (open.length === 1 ? '' : 's') + ' abierta' + (open.length === 1 ? '' : 's') + ' · ' + meetings.length + ' clase' + (meetings.length === 1 ? '' : 's')
    : open.length + ' pendiente' + (open.length === 1 ? '' : 's') + ' · ' + meetings.length + ' conversaci' + (meetings.length === 1 ? 'ón' : 'ones');
}
async function openMemPanel() {
  if (isCompact()) setLayout('expanded');
  el('ctxPanel').hidden = true;
  el('histPanel').hidden = true;
  memory = await window.api.getMemory();
  renderMemory();
  el('memPanel').hidden = false;
  el('memClose').focus();
}
function closeMemPanel() { el('memPanel').hidden = true; el('memBtn').focus(); }

let summarizing = false;
async function summarizeConversation() {
  if (summarizing) return;
  const snap = sessionSnapshot();
  if (!snap || !snap.transcript.length) { setStatus(isClass() ? 'No hay clase para resumir todavía' : 'No hay conversación para resumir todavía', true); return false; }
  summarizing = true;
  el('summarizeBtn').disabled = el('memSummarize').disabled = true;
  if (el('memPanel').hidden) await openMemPanel();
  showMemResult(isClass() ? 'Resumiendo la clase: ideas principales, ejemplos y tareas…' : 'Resumiendo la conversación y actualizando pendientes…');
  setStatus(isClass() ? 'Resumiendo clase…' : 'Resumiendo conversación…', 'busy');
  let r;
  try { r = await window.api.summarizeMeeting(snap); } catch (err) { r = { ok: false, error: err.message || String(err) }; }
  summarizing = false;
  el('summarizeBtn').disabled = el('memSummarize').disabled = false;
  if (!r || !r.ok) {
    showMemResult('No se pudo resumir: ' + (r && r.error || 'error'), true);
    setStatus('Resumen: ' + (r && r.error || 'error'), true);
    return false;
  }
  memory = r.memory;
  renderMemory();
  showMemResult((box) => {
    box.appendChild(mk('div', 'mem-title', '📝 ' + r.meeting.title));
    renderMeetingBody(box, r.meeting, r.newItems, r.resolvedItems);
    if (r.meeting.folder) {
      box.appendChild(folderButton(r.meeting.folder));
      box.appendChild(exportButtons(folderId(r.meeting.folder)));
    }
  });
  configureGateway(false); // live notes now know the updated pending items
  setStatus('Resumen guardado en la memoria');
  return true;
}

// A phrase still being recognised (interim) would be lost on stop: keep it.
function flushInterim(who) {
  const node = interimEl[who];
  const text = node && node.querySelector('.txt').textContent.trim();
  if (text) addFinal(who, text);
  else dropInterim(who);
}

// "Terminar reunión": the last ideas usually come at the very end, so first
// flush what is still in the pipeline (Finalize + pending interim), then stop
// listening, summarise into the memory and start a fresh session. If the
// summary fails the transcript stays on screen to retry with 📝 Resumir.
// Interview mode does the same minus the summary: stop, save the log, clear.
let endingMeeting = false;
async function endMeeting() {
  if (endingMeeting || summarizing) return;
  const meeting = isMeeting();
  if (!running && !bubbles.some((b) => b.text)) { setStatus(isClass() ? 'No hay clase en curso' : meeting ? 'No hay reunión en curso' : 'No hay entrevista en curso', true); return; }
  endingMeeting = true;
  const btn = el('endMeetingBtn');
  btn.disabled = true;
  try {
    const live = ['them', 'me'].filter((w) => sources[w]);
    if (live.length) {
      setStatus('Recogiendo las últimas frases…', 'busy');
      live.forEach((w) => { try { conns[w].control('Finalize'); } catch (_) {} });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      live.forEach(flushInterim);
      await Promise.all(live.map(stopSource));
    }
    if (!meeting) {
      const dir = await clearAll(); // saves the session log (transcripciones/)
      if (!statusEl.classList.contains('err')) {
        const msg = 'Entrevista terminada · log guardado en el 📚 Historial';
        setStatus(msg);
        uploadEndedSession(dir, msg);
      }
      return;
    }
    if (!(await summarizeConversation())) {
      setStatus('No se pudo resumir: la conversación sigue en pantalla, reintenta con 📝 Resumir', true);
      return;
    }
    const wasClass = isClass();
    const dir = await clearAll();
    const msg = (wasClass ? 'Clase terminada' : 'Reunión terminada') + ' · resumen guardado en 🧠 Memoria';
    setStatus(msg + ' (exporta a Word/PDF desde ahí)');
    uploadEndedSession(dir, msg);
  } finally {
    endingMeeting = false;
    btn.disabled = false;
  }
}

async function proposeNextSteps() {
  const btn = el('memPlan');
  btn.disabled = true;
  showMemResult(isClass() ? 'Armando el plan de estudio…' : 'Pensando próximos pasos e iniciativas…');
  let r;
  try { r = await window.api.proposeInitiatives(); } catch (err) { r = { ok: false, error: err.message || String(err) }; }
  btn.disabled = false;
  if (!r || !r.ok) { showMemResult('No se pudo generar la propuesta: ' + (r && r.error || 'error'), true); return; }
  showMemResult((box) => { box.appendChild(mk('div', 'mem-title', isClass() ? '📚 Plan de estudio' : '💡 Cómo seguir')); formatPlan(box, r.text); });
}

el('memBtn').onclick = openMemPanel;
el('memClose').onclick = closeMemPanel;
el('summarizeBtn').onclick = summarizeConversation;
el('endMeetingBtn').onclick = endMeeting;
el('memSummarize').onclick = summarizeConversation;
el('memPlan').onclick = proposeNextSteps;
el('memFolders').onclick = () => openFolder('');

// --- history panel: browse saved sessions (one folder per conversation) ---
const TRANSCRIPT_TAB = 'transcripcion.md';
const HIST_TABS = { 'resumen.md': 'Resumen', 'pendientes.md': 'Pendientes', 'tareas.md': 'Tareas', 'ideas.md': 'Ideas', 'ejemplos.md': 'Ejemplos', 'proximos-pasos.md': 'Próximos pasos', 'transcripcion.md': 'Transcripción' };
const CLASS_HIST_TABS = { 'ideas.md': 'Ideas principales', 'proximos-pasos.md': 'Para repasar' };
const MODE_BADGE = { interview: 'Entrevista', meeting: 'Reunión', class: 'Clase' };
const histTabLabel = (f) => (histDoc && histDoc.info.mode === 'class' && CLASS_HIST_TABS[f]) || HIST_TABS[f] || f;
let histSessions = [], histSelected = '', histCurrent = '', histDoc = null, histTab = '', histSearchTimer = null;

// Inline **bold** and _italic_ as DOM nodes (never innerHTML).
function mdInline(target, text) {
  for (const part of String(text).split(/(`[^`]+`|\*\*[^*]+\*\*|(?:^|(?<=\s))_[^_]+_(?=\s|$))/)) {
    if (!part) continue;
    if (/^`[^`]+`$/.test(part)) target.appendChild(mk('code', null, part.slice(1, -1)));
    else if (/^\*\*[^*]+\*\*$/.test(part)) target.appendChild(mk('strong', null, part.slice(2, -2)));
    else if (/^_[^_]+_$/.test(part)) target.appendChild(mk('em', null, part.slice(1, -1)));
    else target.appendChild(document.createTextNode(part));
  }
}
// Minimal Markdown for the session files: headings, lists, checkboxes, quotes.
function mdRender(target, md) {
  target.replaceChildren();
  let ul = null;
  for (const raw of String(md || '').replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { ul = null; continue; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    const li = line.match(/^\s*[-*]\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    if (h) {
      ul = null;
      const n = mk(['h3', 'h4', 'h5'][h[1].length - 1]);
      mdInline(n, h[2]);
      target.appendChild(n);
    } else if (li) {
      if (!ul) { ul = mk('ul'); target.appendChild(ul); }
      const item = mk('li', li[1] == null ? '' : li[1] === ' ' ? 'todo' : 'done');
      if (li[1] != null) item.appendChild(document.createTextNode(li[1] === ' ' ? '☐ ' : '☑ '));
      mdInline(item, li[2]);
      ul.appendChild(item);
    } else if (/^>\s?/.test(line)) {
      ul = null;
      const q = mk('blockquote');
      mdInline(q, line.replace(/^>\s?/, ''));
      target.appendChild(q);
    } else {
      ul = null;
      const p = mk('p', /^_[^_]+_$/.test(line) ? 'muted' : '');
      mdInline(p, line);
      target.appendChild(p);
    }
  }
  if (!target.childNodes.length) target.appendChild(mk('p', 'muted', 'Archivo vacío.'));
}
const dateTimeLabel = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-CL', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
function setHistStatus(msg, isErr) {
  el('histStatus').textContent = msg || '';
  el('histStatus').style.color = isErr ? 'var(--err)' : '';
}
function renderHistList() {
  const list = el('histList');
  list.replaceChildren();
  if (!histSessions.length) {
    list.appendChild(mk('div', 'mem-empty', el('histSearch').value.trim() ? 'Sin resultados.' : 'Aún no hay conversaciones guardadas.'));
    return;
  }
  for (const s of histSessions) {
    const b = mk('button', 'hist-item' + (s.id === histSelected ? ' sel' : ''));
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(s.id === histSelected));
    b.appendChild(mk('span', 't', s.title));
    const d = mk('span', 'd', dateTimeLabel(s.startedAt));
    if (s.mode) d.appendChild(mk('span', 'badge' + (s.mode !== 'interview' ? ' ' + s.mode : ''), MODE_BADGE[s.mode] || s.mode));
    if (s.mode !== 'interview' && !s.hasSummary) d.appendChild(mk('span', 'badge pending', 'sin resumen'));
    if (s.id === histCurrent) d.appendChild(mk('span', 'badge live', 'en curso'));
    b.appendChild(d);
    if (s.summary) b.appendChild(mk('span', 's', s.summary));
    b.onclick = () => selectHistory(s.id);
    list.appendChild(b);
  }
}
async function loadHistory(query) {
  const r = await window.api.historyList(query || '');
  if (!r || !r.ok) { setHistStatus('No se pudo leer el historial: ' + (r && r.error || 'error'), true); return; }
  histSessions = r.sessions;
  histCurrent = r.current || '';
  renderHistList();
}
function renderHistTab() {
  const tabs = el('histTabs');
  tabs.replaceChildren();
  for (const f of histDoc.info.files) {
    const t = mk('button', null, histTabLabel(f));
    t.type = 'button';
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', String(f === histTab));
    t.onclick = () => { histTab = f; renderHistTab(); };
    tabs.appendChild(t);
  }
  mdRender(el('histContent'), histDoc.files[histTab] || '');
  el('histContent').scrollTop = 0;
}
// The suggested answers (or live notes) sit after the whole transcript in
// transcripcion.md; show that section in its own tab, right after it.
const HIST_ANSWERS_TAB = 'respuestas';
function splitAnswersTab(r) {
  const md = String(r.files[TRANSCRIPT_TAB] || '').replace(/\r\n/g, '\n');
  const m = /^## (Respuestas sugeridas|Notas en vivo)[ \t]*$/m.exec(md);
  if (!m) return r;
  const rest = md.slice(m.index);
  const next = rest.slice(m[0].length).search(/^## /m);
  const section = next < 0 ? rest : rest.slice(0, m[0].length + next);
  r.files[TRANSCRIPT_TAB] = md.slice(0, m.index) + rest.slice(section.length);
  r.files[HIST_ANSWERS_TAB] = section;
  HIST_TABS[HIST_ANSWERS_TAB] = m[1];
  const files = r.info.files.filter((f) => f !== HIST_ANSWERS_TAB);
  files.splice(files.indexOf(TRANSCRIPT_TAB) + 1, 0, HIST_ANSWERS_TAB);
  r.info.files = files;
  return r;
}
// Questions the other side asked, with date and time, in their own tab
// (placed before the transcript).
const HIST_QUESTIONS_TAB = 'preguntas';
HIST_TABS[HIST_QUESTIONS_TAB] = 'Preguntas';
function addQuestionsTab(r) {
  const qs = window.Question.extractQuestions(r.files[TRANSCRIPT_TAB]);
  const files = r.info.files.filter((f) => f !== HIST_QUESTIONS_TAB);
  if (qs.length) {
    const dmy = (iso) => (iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) + ' ' : '');
    r.files[HIST_QUESTIONS_TAB] = [
      `## Preguntas realizadas (${qs.length})`, '',
      ...qs.map((q) => `- **${dmy(q.date)}${q.time}** · ${q.who === 'Entrevistador' ? '' : q.who + ': '}${q.text}`),
    ].join('\n');
    const at = files.indexOf(TRANSCRIPT_TAB);
    files.splice(at < 0 ? files.length : at, 0, HIST_QUESTIONS_TAB);
  }
  r.info.files = files;
  return r;
}
async function selectHistory(id) {
  histSelected = id;
  renderHistList();
  setHistStatus('');
  const r = await window.api.historyRead(id);
  if (histSelected !== id) return;
  if (!r || !r.ok) { setHistStatus(r && r.error || 'No se pudo abrir', true); return; }
  histDoc = addQuestionsTab(splitAnswersTab(r));
  const review = window.Question.review(histDoc.files[TRANSCRIPT_TAB] || '', histDoc.files[HIST_ANSWERS_TAB]);
  if (review) {
    HIST_TABS.practiceReview = 'Para practicar';
    histDoc.files.practiceReview = review;
    histDoc.info.files.push('practiceReview');
  }
  const info = r.info;
  el('histEmpty').hidden = true;
  el('histView').hidden = false;
  el('histTitle').textContent = info.title;
  el('histDate').textContent = dateTimeLabel(info.startedAt) + (info.kind === 'file' ? ' · log antiguo' : '');
  const canSummarize = info.mode !== 'interview';
  el('histSummarize').hidden = !canSummarize;
  el('histSummarize').textContent = info.hasSummary ? '↻ Volver a resumir' : '📝 Resumir';
  el('histSummarize').title = info.kind === 'file'
    ? 'Resume esta conversación (el log se mueve a su propia carpeta)'
    : info.mode === 'class'
    ? 'Genera resumen, ideas principales, ejemplos y tareas, y lo guarda en la memoria'
    : 'Genera resumen, pendientes, ideas y próximos pasos, y lo guarda en la memoria';
  if (!info.files.includes(histTab)) histTab = info.files.includes('resumen.md') ? 'resumen.md' : info.files[0];
  renderHistTab();
}
async function openHistory(id) {
  if (isCompact()) setLayout('expanded');
  el('ctxPanel').hidden = true;
  el('memPanel').hidden = true;
  el('histPanel').hidden = false;
  el('histSearch').value = '';
  await loadHistory('');
  const pick = id && histSessions.some((s) => s.id === id) ? id : (histSelected && histSessions.some((s) => s.id === histSelected) ? histSelected : '');
  if (pick) await selectHistory(pick);
  else { histDoc = null; el('histView').hidden = true; el('histEmpty').hidden = false; }
  el('histSearch').focus();
}
function closeHistory() { el('histPanel').hidden = true; el('historyBtn').focus(); }

el('historyBtn').onclick = () => openHistory('');
el('memHistory').onclick = () => openHistory('');
el('histClose').onclick = closeHistory;
el('histFolders').onclick = () => openFolder('');
el('histOpen').onclick = () => { if (histDoc) openFolder(histDoc.info.path); };
el('histWord').onclick = () => { if (histDoc) exportSession(histDoc.info.id, 'docx', el('histWord'), setHistStatus); };
el('histPdf').onclick = () => { if (histDoc) exportSession(histDoc.info.id, 'pdf', el('histPdf'), setHistStatus); };
el('histSearch').oninput = () => {
  clearTimeout(histSearchTimer);
  histSearchTimer = setTimeout(() => loadHistory(el('histSearch').value), 250);
};
el('histSummarize').onclick = async () => {
  if (!histDoc) return;
  const btn = el('histSummarize');
  btn.disabled = true;
  setHistStatus('Resumiendo la conversación y actualizando pendientes…');
  let r;
  try { r = await window.api.historySummarize(histDoc.info.id); } catch (err) { r = { ok: false, error: err.message || String(err) }; }
  btn.disabled = false;
  if (!r || !r.ok) { setHistStatus('No se pudo resumir: ' + (r && r.error || 'error'), true); return; }
  memory = r.memory;
  configureGateway(false); // live notes know the updated pending items
  histTab = 'resumen.md';
  await loadHistory(el('histSearch').value);
  await selectHistory(r.id);
  setHistStatus('✓ Resumen guardado en la carpeta y en 🧠 Memoria');
};
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !el('histPanel').hidden) { ev.preventDefault(); closeHistory(); }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !el('memPanel').hidden) { ev.preventDefault(); closeMemPanel(); }
});

// --- session log (transcripciones/) ---
// Snapshot of the session: transcript + finished answers.
function sessionSnapshot() {
  const transcript = bubbles.filter((b) => b.text).map((b) => ({ who: b.who, text: b.text, time: b.time && b.time.toISOString() }));
  const done = answers.filter((a) => a.done && !isNoAnswer(a.text.trim()))
    .map((a) => ({ who: a.who, question: a.question, text: answerText(a), mode: a.mode, time: a.time.toISOString() }));
  const screenshots = shots.filter((x) => x.file).map((x) => ({ file: x.file, prompt: x.prompt || '', time: x.time.toISOString() }));
  if (!transcript.length && !done.length && !screenshots.length) return null;
  const times = [...transcript, ...done, ...screenshots].map((x) => x.time).filter(Boolean).sort();
  const evs = events.map((e) => ({ time: e.time.toISOString(), text: e.text }));
  return { mode: appMode, startedAt: times[0], transcript, answers: done, screenshots, events: evs };
}
// Main keeps the latest snapshot and autosaves it (periodically and on quit).
let logTimer = null;
function pushSessionLog() {
  clearTimeout(logTimer); logTimer = null;
  const snap = sessionSnapshot();
  if (snap) window.api.updateTranscriptLog(snap);
}
function scheduleSessionLog() {
  // The snapshot carries the whole transcript: in long meetings sending it
  // every second was wasted work (main only writes it every 20 s).
  if (!logTimer) logTimer = setTimeout(pushSessionLog, 3000);
}
window.addEventListener('beforeunload', pushSessionLog);

// Saves the final version before clearing; main then starts a new file.
async function saveSessionLog() {
  clearTimeout(logTimer); logTimer = null;
  const snap = sessionSnapshot();
  if (!snap) return null;
  try {
    const r = await window.api.saveTranscriptLog(snap);
    if (!r || !r.ok) { setStatus('No se pudo guardar el log: ' + (r && r.error || 'error'), true); return null; }
    return r.file || null;
  } catch (err) {
    setStatus('No se pudo guardar el log: ' + (err.message || err), true);
    return null;
  }
}

async function clearAll() {
  const saved = await saveSessionLog();
  lastVoice = 0;
  timings.length = 0;
  bubbles = []; openBubble.them = openBubble.me = null; interimEl.them = interimEl.me = null;
  txList.querySelectorAll('.msg').forEach((m) => m.remove());
  txEmpty(true);
  chipsEl.replaceChildren();
  answers = []; view = -1; renderAnswer();
  shots = [];
  el('answerBtn').removeAttribute('aria-disabled');
  events = [];
  configureGateway(true); // forget previous turns on the gateway too
  if (saved) setStatus('Log guardado: ' + saved.split(/[\\/]/).pop());
  else if (!statusEl.classList.contains('err')) setStatus(running ? idleStatus() : 'Limpio');
  return saved;
}
el('clear').onclick = () => clearAll();

// After "Terminar": send the saved session folder to asistente.maurocastro.cl
// (zip, filed by the license owner's email + start time). Runs in the
// background; only a missing license or an error is shown.
async function uploadEndedSession(dir, doneMsg) {
  if (!dir) return;
  let r;
  try { r = await window.api.uploadSession(dir); } catch (err) { r = { ok: false, error: err.message || String(err) }; }
  if (running || !statusEl.textContent.startsWith(doneMsg)) return; // user moved on: keep their status
  if (r && r.ok) setStatus(doneMsg + ' · transcripción enviada');
  else if (r && r.reason === 'no-license') setStatus(doneMsg + ' · no enviada: falta la clave de licencia en ⚙ Configuración', true);
  else if (r && !r.skipped) setStatus(doneMsg + ' · no se pudo enviar la transcripción: ' + (r.error || 'error'), true);
}

// Global shortcuts (only registered while listening) arrive from main.
window.api.onShortcut((name) => {
  if (name === 'answer') answerNow();
  else if (name === 'clear') clearAll();
  else if (name === 'screenshot') captureScreenshot();
  else if (name === 'lang') setCallLang(isEn() ? 'es' : 'en');
});
document.addEventListener('keydown', (ev) => {
  if (!ev.ctrlKey || ev.altKey || ev.metaKey) return;
  if (ev.target && /^(TEXTAREA|INPUT)$/.test(ev.target.tagName)) return;
  if (ev.key === 'ArrowLeft') { ev.preventDefault(); showAnswer(view - 1); }
  else if (ev.key === 'ArrowRight') { ev.preventDefault(); showAnswer(view + 1); }
  else if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); answerNow(); }
});

// --- wiring ---
el('close').onclick = async () => { try { if (running) await stop(); } finally { window.api.quit(); } };
el('minimize').onclick = () => window.api.minimize();

function applyClickThroughUi(on) {
  clickThrough = on;
  el('clickthru').classList.toggle('active', on);
  el('clickthru').setAttribute('aria-pressed', String(on));
  document.getElementById('app').classList.toggle('click-through', on);
  if (isCompact()) setLayout('compact'); // banner changes the bar height
}
el('clickthru').onclick = () => {
  applyClickThroughUi(!clickThrough);
  window.api.setClickThrough(clickThrough);
};
// main process may toggle it from the global shortcut or the tray
window.api.onClickThroughChanged(applyClickThroughUi);

// --- window drag (replaces -webkit-app-region: drag, see main.js drag-start) ---
// Toolbar and practice header move the window; their controls keep working.
// Panel headers (settings, memory, history) also move it, since those panels
// cover the toolbar. The outer few pixels of any edge resize the window.
const DRAG_HANDLES = '#toolbar, .practice-head, .ctx-head';
const DRAG_SKIP = 'button, select, input, textarea, summary, a, label, [contenteditable]';
const RESIZE_EDGE = 6; // px
let dragPointer = null;
function resizeEdgeAt(x, y) {
  const v = y < RESIZE_EDGE ? 'n' : y >= window.innerHeight - RESIZE_EDGE ? 's' : '';
  const h = x < RESIZE_EDGE ? 'w' : x >= window.innerWidth - RESIZE_EDGE ? 'e' : '';
  return v + h;
}
const RESIZE_CURSOR = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
document.addEventListener('pointermove', (ev) => {
  if (dragPointer) return;
  const edge = resizeEdgeAt(ev.clientX, ev.clientY);
  document.documentElement.style.cursor = edge ? RESIZE_CURSOR[edge] : '';
});
document.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 || clickThrough) return;
  const edge = resizeEdgeAt(ev.clientX, ev.clientY);
  const handle = edge ? document.documentElement : ev.target.closest(DRAG_HANDLES);
  if (!handle || (!edge && ev.target.closest(DRAG_SKIP))) return;
  ev.preventDefault();
  dragPointer = { id: ev.pointerId, handle };
  handle.setPointerCapture(ev.pointerId);
  window.api.dragStart(edge);
});
document.addEventListener('pointermove', (ev) => {
  if (dragPointer && ev.pointerId === dragPointer.id) window.api.dragMove();
});
function endDrag(ev) {
  if (!dragPointer || (ev && ev.pointerId !== undefined && ev.pointerId !== dragPointer.id)) return;
  try { dragPointer.handle.releasePointerCapture(dragPointer.id); } catch (_) {}
  dragPointer = null;
  window.api.dragEnd();
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);
document.addEventListener('lostpointercapture', endDrag, true);
window.addEventListener('blur', () => endDrag());

// --- visible / hidden in screenshots (content protection) ---
let captureVisible = false;
document.documentElement.classList.add('stealth'); // hidden by default until config says otherwise
function applyCaptureUi(on) {
  captureVisible = on;
  document.documentElement.classList.toggle('stealth', !on);
  const header = el('captureToggle');
  header.classList.toggle('active', on);
  header.setAttribute('aria-pressed', String(on));
  header.title = on
    ? 'Visible en capturas de pantalla. Clic para ocultarlo'
    : 'Oculto en capturas de pantalla. Clic para mostrarlo';
  header.setAttribute('aria-label', on ? 'Ocultar en capturas de pantalla' : 'Mostrar en capturas de pantalla');
  const practice = el('practiceCapture');
  practice.classList.toggle('active', on);
  practice.setAttribute('aria-pressed', String(on));
  practice.textContent = on ? '📷 Visible en capturas' : '📷 Oculto en capturas';
  el('shareInterfaceVisible').checked = on;
}
async function toggleCapture() {
  const on = await window.api.setCaptureVisible(!captureVisible);
  applyCaptureUi(on);
  const msg = on
    ? 'Visible en capturas: ya puedes tomar un pantallazo (Win+Shift+S)'
    : 'Oculto en capturas y al compartir pantalla';
  if (el('practiceDialog').open) setPracticeStatus(msg);
  else setStatus(msg);
}
el('captureToggle').onclick = toggleCapture;
el('practiceCapture').onclick = toggleCapture;

// --- interview context panel ---
function ctxInfoText() {
  el('ctxInfo').className = '';
  el('ctxInfo').textContent = 'CV: ' + el('cv').value.length + ' caracteres · Cargo: ' + el('jd').value.length + ' caracteres';
}
function renderMeetingDocuments() {
  const list = el('meetingDocumentsList');
  list.replaceChildren();
  meetingDocuments.forEach((doc, index) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'doc-name';
    name.textContent = doc.name;
    const size = document.createElement('span');
    size.className = 'doc-size';
    size.textContent = doc.text.length.toLocaleString('es-CL') + ' caracteres';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'doc-remove';
    remove.textContent = '✕';
    remove.setAttribute('aria-label', 'Quitar ' + doc.name);
    remove.onclick = () => { meetingDocuments.splice(index, 1); renderMeetingDocuments(); };
    li.append(name, size, remove);
    list.append(li);
  });
  const total = meetingDocuments.reduce((sum, doc) => sum + doc.text.length, 0);
  el('meetingDocumentsStatus').textContent = meetingDocuments.length
    ? `${meetingDocuments.length}/5 documentos · ${total.toLocaleString('es-CL')}/12.000 caracteres`
    : 'Sin documentos agregados.';
}
function closeCtxPanel() { el('ctxPanel').hidden = true; el('settings').focus(); }

// --- transparency (0–90 %): live, saved immediately (not tied to Guardar) ---
function showTransparency(v) {
  el('transparency').value = v;
  el('transparencyValue').textContent = v + '%';
  el('transparency').setAttribute('aria-valuetext', v + ' % de transparencia');
}
el('transparency').oninput = () => {
  const v = Number(el('transparency').value) || 0;
  showTransparency(v);
  window.api.setTransparency(v);
};

// --- transcripts folder picker ---
function showKeysInfo(info, msg, kind) {
  if (!info) return;
  el('keysPath').textContent = info.present ? info.path : 'Sin archivo de claves';
  el('keysPath').title = info.path;
  el('keysMsg').textContent = msg || (info.missing.length
    ? 'Faltan ' + info.missing.join(' y ') + '. Inicia sesión arriba (Cuenta) o carga el archivo claves.env que te entregaron.'
    : 'Claves configuradas. Para cambiarlas, carga otro archivo claves.env.');
  el('keysMsg').className = 'hint-text' + (kind ? ' ' + kind : info.missing.length ? ' err' : '');
}
// Cuenta: «Iniciar sesión» opens the website in the browser; the app gets the
// license and access keys back (main.js reloads the window when keys change).
const ACCOUNT_HINT = 'Inicia sesión con tu cuenta de asistente.maurocastro.cl (Google): la app recibe tu licencia y las claves de acceso. Al pulsar Terminar, la transcripción de la sesión se envía a asistente.maurocastro.cl para mejorar la calidad del servicio.';
function showAccount(info, msg, kind) {
  if (!info) return;
  const signed = !!info.account;
  el('accountPath').textContent = signed ? info.account : 'Sin sesión';
  el('accountPath').title = signed ? info.account : '';
  el('accountLogin').hidden = signed;
  el('accountLogout').hidden = !signed;
  el('accountCancel').hidden = true;
  el('accountLogin').disabled = false;
  el('accountMsg').textContent = msg || (signed
    ? 'Sesión iniciada: licencia asignada. Al pulsar Terminar, la transcripción se envía a asistente.maurocastro.cl para mejorar la calidad del servicio.'
    : ACCOUNT_HINT);
  el('accountMsg').className = 'hint-text' + (kind ? ' ' + kind : '');
  if (info.keys) showKeysInfo(info.keys);
}
el('accountLogin').onclick = async () => {
  el('accountLogin').disabled = true;
  el('accountCancel').hidden = false;
  el('accountMsg').textContent = 'Se abrió el navegador: inicia sesión con Google y pulsa «Conectar app de escritorio».';
  el('accountMsg').className = 'hint-text';
  const r = await window.api.accountLogin();
  if (!r) return;
  if (!r.ok) {
    const canceled = r.error === 'cancelado';
    showAccount(r, canceled ? undefined : 'No se pudo iniciar sesión: ' + (r.error || 'error'), canceled ? '' : 'err');
    return;
  }
  showAccount(r, r.keysDenied
    ? '✓ Sesión iniciada (' + (r.plan || 'plan') + '). Tu plan no incluye las claves de acceso: pide un plan Pro o carga un archivo de claves.'
    : '✓ Sesión iniciada · licencia y claves asignadas' + (r.reloading ? '. Reiniciando la ventana…' : ''), r.keysDenied ? 'err' : 'ok');
};
el('accountCancel').onclick = () => window.api.accountCancel();
el('accountLogout').onclick = async () => {
  if (!confirm('¿Cerrar sesión? Se quitarán la licencia y las claves de acceso de esta app.')) return;
  showAccount(await window.api.accountLogout(), 'Sesión cerrada. Reiniciando la ventana…');
};

el('keysImport').onclick = async () => {
  const r = await window.api.importKeys();
  if (!r || r.canceled) return;
  if (r.ok) showKeysInfo(r, '✓ Claves cargadas. Reiniciando la ventana…', 'ok');
  else showKeysInfo(r, 'No se pudo cargar: ' + (r.error || 'error'), 'err');
};
function showConfInfo(info) {
  if (!info) return;
  el('confFilePath').textContent = info.path;
  el('confFilePath').title = info.path;
  const warn = Array.isArray(info.warnings) && info.warnings.length;
  el('confFileMsg').textContent = warn
    ? 'Algunas líneas de asistente.conf no se pudieron usar: ' + info.warnings.slice(0, 3).join(' · ')
    : 'asistente.conf guarda todo lo de este panel: se lee al abrir la app y se actualiza al guardar. Puedes copiarlo a otro usuario o editarlo a mano.';
  el('confFileMsg').className = 'hint-text' + (warn ? ' err' : '');
}
el('confFileShow').onclick = () => window.api.revealConf();
function showLogDir(info, msg, isErr) {
  if (!info) return;
  el('logDirPath').textContent = info.path;
  el('logDirPath').title = info.path;
  el('logDirReset').hidden = !info.custom;
  if (msg !== undefined) {
    el('logDirMsg').textContent = msg;
    el('logDirMsg').className = 'hint-text' + (isErr ? ' err' : '');
  }
}
el('logDirPick').onclick = async () => {
  const r = await window.api.pickLogDir();
  if (r.canceled) return;
  showLogDir(r, r.ok ? '✓ Las nuevas sesiones se guardarán aquí.' : r.error, !r.ok);
};
el('logDirReset').onclick = async () => {
  const r = await window.api.resetLogDir();
  showLogDir(r, '✓ Volviste a la ubicación predeterminada.');
};
// --- Servicios: STT and answer providers; keys go to claves-servicios.env ---
const STT_KEY_NAME = { deepgram: 'DEEPGRAM_API_KEY', custom: 'STT_API_KEY' };
const CHAT_KEY_NAME = { openai: 'OPENAI_API_KEY', custom: 'CHAT_API_KEY' };
const STT_HINTS = {
  iamiko: 'El servidor de voz de iamiko transcribe y, con respuestas iamiko, también escribe las sugerencias. Si se cae, pasa a Deepgram directo cuando hay clave de Deepgram.',
  deepgram: 'Transcribe con tu cuenta de Deepgram (console.deepgram.com). Las sugerencias las escribe el servicio de respuestas elegido abajo.',
  custom: 'Cualquier servidor con la API de streaming de Deepgram (WebSocket). La clave se envía igual que a Deepgram.',
};
const CHAT_HINTS = {
  iamiko: 'Con transcripción iamiko, las escribe el mismo servidor de voz; con otra transcripción, el chat de iamiko.',
  openai: 'Usa tu clave de OpenAI (platform.openai.com). Si falla, responde iamiko como respaldo.',
  custom: 'Cualquier API compatible con OpenAI /chat/completions (OpenRouter, Groq, Ollama, LM Studio…). La clave es opcional en servidores locales.',
};
let serviceKeysPresent = {};
// Typed-but-unsaved keys, one draft per key name: switching the selector
// swaps the field's text, so a key never ends up saved under another service.
let keyDrafts = {};
const shownKey = { sttApiKey: '', chatApiKey: '' }; // key name each field holds now
function swapKeyDraft(field, name) {
  if (shownKey[field]) keyDrafts[shownKey[field]] = el(field).value;
  el(field).value = (name && keyDrafts[name]) || '';
  shownKey[field] = name || '';
}
function keyPlaceholder(name) {
  return serviceKeysPresent[name] ? 'Guardada · déjala vacía para mantenerla' : 'Pega aquí tu clave';
}
function syncServiceFields() {
  const stt = el('sttService').value;
  const chat = el('chatService').value;
  el('sttServiceHint').textContent = STT_HINTS[stt];
  el('chatServiceHint').textContent = CHAT_HINTS[chat];
  el('sttFields').hidden = stt === 'iamiko';
  el('sttUrlRow').hidden = stt !== 'custom';
  el('chatFields').hidden = chat === 'iamiko';
  el('chatUrlRow').hidden = chat !== 'custom';
  swapKeyDraft('sttApiKey', STT_KEY_NAME[stt]);
  swapKeyDraft('chatApiKey', CHAT_KEY_NAME[chat]);
  if (STT_KEY_NAME[stt]) el('sttApiKey').placeholder = keyPlaceholder(STT_KEY_NAME[stt]);
  if (CHAT_KEY_NAME[chat]) el('chatApiKey').placeholder = keyPlaceholder(CHAT_KEY_NAME[chat]);
  el('chatModelInput').placeholder = chat === 'openai' ? 'gpt-4o-mini' : 'nombre del modelo';
}
el('sttService').addEventListener('change', syncServiceFields);
el('chatService').addEventListener('change', syncServiceFields);
async function showServices() {
  const c = await loadServiceConfig();
  serviceKeysPresent = c.serviceKeys || {};
  el('sttService').value = services.stt;
  el('sttUrl').value = services.sttUrl || '';
  el('sttModelInput').value = services.sttModel || '';
  el('chatService').value = services.chat;
  el('chatUrl').value = services.chatUrl || '';
  el('chatModelInput').value = services.chatModel || '';
  el('sttApiKey').value = '';
  el('chatApiKey').value = '';
  keyDrafts = {};
  shownKey.sttApiKey = '';
  shownKey.chatApiKey = '';
  el('servicesMsg').className = 'hint-text';
  el('servicesMsg').textContent = c.serviceKeysPath ? 'Las claves se guardan en ' + c.serviceKeysPath + '.' : '';
  syncServiceFields();
}
// Form -> { services, serviceKeys } or { error } (and focuses the bad field).
function readServicesForm() {
  const stt = el('sttService').value;
  const chat = el('chatService').value;
  const s = {
    stt, sttUrl: el('sttUrl').value.trim(), sttModel: el('sttModelInput').value.trim(),
    chat, chatUrl: el('chatUrl').value.trim(), chatModel: el('chatModelInput').value.trim(),
  };
  const keys = {};
  const sttKeyIn = el('sttApiKey').value.trim();
  const chatKeyIn = el('chatApiKey').value.trim();
  // Only the field's own key name (shownKey) can receive its text.
  if (STT_KEY_NAME[stt] && shownKey.sttApiKey === STT_KEY_NAME[stt] && sttKeyIn) keys[STT_KEY_NAME[stt]] = sttKeyIn;
  if (CHAT_KEY_NAME[chat] && shownKey.chatApiKey === CHAT_KEY_NAME[chat] && chatKeyIn) keys[CHAT_KEY_NAME[chat]] = chatKeyIn;
  const has = (name) => !!keys[name] || !!serviceKeysPresent[name];
  const fail = (id, error) => { el(id).focus(); return { error }; };
  if (stt === 'custom' && !/^wss?:\/\/\S+$/i.test(s.sttUrl)) return fail('sttUrl', 'La URL del STT debe empezar con wss:// (o ws://).');
  if (stt !== 'iamiko' && !has(STT_KEY_NAME[stt])) return fail('sttApiKey', 'Falta la clave de API de la transcripción.');
  if (chat === 'custom' && !/^https?:\/\/\S+$/i.test(s.chatUrl)) return fail('chatUrl', 'La URL de respuestas debe empezar con https:// (o http://).');
  if (chat === 'custom' && !s.chatModel) return fail('chatModelInput', 'Indica el modelo del servicio de respuestas.');
  if (chat === 'openai' && !has('OPENAI_API_KEY')) return fail('chatApiKey', 'Falta la clave de API de OpenAI.');
  return { services: s, serviceKeys: keys };
}

el('settings').onclick = async () => {
  if (isCompact()) setLayout('expanded'); // the panel needs the full window
  const c = await window.api.getContext();
  el('meetingContext').value = c.meetingContext || '';
  el('userName').value = c.userName || '';
  meetingDocuments = Array.isArray(c.meetingDocuments) ? c.meetingDocuments.map((doc) => ({ name: doc.name, text: doc.text })) : [];
  renderMeetingDocuments();
  el('memPanel').hidden = true;
  el('histPanel').hidden = true;
  el('cv').value = c.cv || '';
  el('jd').value = c.jd || '';
  el('responseChars').value = c.responseChars || 500;
  const responseFormat = c.responseFormat === 'paragraph' ? 'full'
    : ['full', 'script', 'bullets'].includes(c.responseFormat) ? c.responseFormat : 'bullets';
  document.querySelector(`input[name="responseFormat"][value="${responseFormat}"]`).checked = true;
  el('responseStar').checked = c.responseStar === true;
  el('responseFiller').checked = c.responseFiller === true;
  el('responseTone').value = c.responseTone || 'simple';
  syncStyleControls();
  // One instructions field per mode; the textarea edits the current one.
  instructionsDraft = { interview: c.responseInstructions || '', meeting: c.meetingInstructions || '', class: c.classInstructions || '' };
  el('responseInstructions').value = instructionsDraft[appMode] || '';
  el('responseInstructionsLabel').firstChild.textContent = 'Instrucciones adicionales para ' + INSTRUCTIONS_FOR[appMode] + ' ';
  el('shareInterfaceVisible').checked = c.shareInterfaceVisible === true;
  showTransparency(Number(c.transparency) || 0);
  showConfInfo(await window.api.confInfo());
  showKeysInfo(await window.api.keysInfo());
  await showServices();
  showAccount(await window.api.accountInfo());
  showLogDir(await window.api.logDirInfo(),
    'Se crea una carpeta «transcripciones» dentro de la que elijas. La sesión en curso sigue en su carpeta actual.');
  ctxInfoText();
  el('ctxPanel').hidden = false;
  (isMeeting() ? el('meetingContext') : el('jd')).focus();
};
el('ctxClose').onclick = closeCtxPanel;
el('ctxCancel').onclick = closeCtxPanel;
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !el('ctxPanel').hidden) { ev.preventDefault(); closeCtxPanel(); }
});
const INSTRUCTIONS_FOR = { interview: 'entrevistas', meeting: 'reuniones', class: 'clases' };
// Filler words only make sense in a full script; length presets set the number.
function syncStyleControls() {
  const full = document.querySelector('input[name="responseFormat"]:checked').value === 'full';
  el('responseFiller').disabled = !full;
  el('responseFillerLabel').classList.toggle('disabled', !full);
  const chars = Number(el('responseChars').value);
  document.querySelectorAll('.length-presets [data-chars]').forEach((b) => b.classList.toggle('on', Number(b.dataset.chars) === chars));
}
document.querySelectorAll('input[name="responseFormat"]').forEach((r) => r.addEventListener('change', syncStyleControls));
el('responseChars').addEventListener('input', syncStyleControls);
document.querySelectorAll('.length-presets [data-chars]').forEach((b) => b.addEventListener('click', () => {
  el('responseChars').value = b.dataset.chars;
  syncStyleControls();
}));
let instructionsDraft = { interview: '', meeting: '', class: '' };
el('ctxSave').onclick = async () => {
  const charsInput = el('responseChars');
  instructionsDraft[appMode] = el('responseInstructions').value;
  if (!charsInput.checkValidity()) { charsInput.reportValidity(); return; }
  const svc = readServicesForm();
  if (svc.error) {
    el('servicesMsg').className = 'hint-text err';
    el('servicesMsg').textContent = svc.error;
    el('ctxInfo').className = 'err';
    el('ctxInfo').textContent = 'Revisa Servicios.';
    return;
  }
  const prevServices = JSON.stringify(services);
  const r = await window.api.saveContext({
    services: svc.services,
    serviceKeys: svc.serviceKeys,
    meetingContext: el('meetingContext').value,
    userName: el('userName').value,
    meetingDocuments,
    cv: el('cv').value,
    jd: el('jd').value,
    responseChars: charsInput.value,
    responseFormat: document.querySelector('input[name="responseFormat"]:checked').value,
    responseTone: el('responseTone').value,
    responseStar: el('responseStar').checked,
    responseFiller: el('responseFiller').checked && !el('responseFiller').disabled,
    responseInstructions: instructionsDraft.interview,
    meetingInstructions: instructionsDraft.meeting,
    classInstructions: instructionsDraft.class,
    shareInterfaceVisible: el('shareInterfaceVisible').checked,
  });
  if (r && r.ok) applyCaptureUi(r.shareInterfaceVisible === true);
  if (r && r.ok) await loadServiceConfig();
  const servicesChanged = !!(r && r.ok) && (JSON.stringify(services) !== prevServices || Object.keys(svc.serviceKeys).length > 0);
  // New CV/JD/rules apply now; reset the gateway's turn history (last 6 Q&A),
  // otherwise old answers keep leaking the previous context.
  if (r && r.ok) configureGateway(true);
  if (!r || !r.ok) {
    el('ctxInfo').className = 'err';
    el('ctxInfo').textContent = 'No se pudo guardar.';
    return;
  }
  const formatLabel = { full: 'guion completo', script: 'guion + viñetas', bullets: 'viñetas' }[r.responseFormat] || 'viñetas';
  el('ctxInfo').className = 'ok';
  el('ctxInfo').textContent = (isMeeting() ? '✓ Guardado' : '✓ Guardado · ' + r.responseChars + ' caracteres · ' + formatLabel)
    + (r.keysError ? ' · claves no guardadas: ' + r.keysError : '');
  if (servicesChanged) {
    logEvent('Servicios: transcripción ' + SERVICE_NAMES[services.stt] + ' · respuestas ' + SERVICE_NAMES[services.chat]);
    if (running) setStatus('Servicios guardados: se aplican al volver a activar 🖥 / 🎙', 'busy');
  }
  if (!running && !statusEl.classList.contains('err')) setStatus('Listo — pulsa 🖥 para escuchar');
  setTimeout(closeCtxPanel, 700);
};
el('cv').oninput = ctxInfoText;
el('jd').oninput = ctxInfoText;

el('meetingDocumentsBtn').onclick = () => el('meetingDocuments').click();
el('meetingDocuments').onchange = async (ev) => {
  const files = Array.from(ev.target.files || []);
  const status = el('meetingDocumentsStatus');
  for (const file of files) {
    if (meetingDocuments.length >= 5) { status.textContent = 'Máximo 5 documentos.'; break; }
    if (file.size > 10 * 1024 * 1024) { status.textContent = `${file.name}: supera 10 MB.`; continue; }
    if (!/\.(pdf|txt|md)$/i.test(file.name)) { status.textContent = `${file.name}: formato no compatible.`; continue; }
    status.textContent = 'Leyendo ' + file.name + '…';
    try {
      const raw = /\.pdf$/i.test(file.name) ? await pdfToText(await file.arrayBuffer()) : await file.text();
      const used = meetingDocuments.reduce((sum, doc) => sum + doc.text.length, 0);
      const text = raw.replace(/\0/g, '').trim().slice(0, Math.max(0, 12000 - used));
      if (!text) throw new Error(used >= 12000 ? 'límite total alcanzado' : 'no contiene texto extraíble');
      meetingDocuments.push({ name: file.name, text });
      renderMeetingDocuments();
    } catch (err) {
      status.textContent = `${file.name}: ${err.message || err}`;
    }
  }
  ev.target.value = '';
};

el('cvFileBtn').onclick = () => el('cvFile').click();
el('cvFile').onchange = async (ev) => {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  el('ctxInfo').className = '';
  el('ctxInfo').textContent = 'Leyendo ' + f.name + '…';
  try {
    let text = '';
    if (/\.pdf$/i.test(f.name)) text = await pdfToText(await f.arrayBuffer());
    else text = await f.text();
    el('cv').value = text.trim();
    ctxInfoText();
  } catch (err) {
    el('ctxInfo').className = 'err';
    el('ctxInfo').textContent = 'Error al leer el archivo: ' + (err.message || err);
  }
  ev.target.value = '';
};

async function pdfToText(arrayBuffer) {
  const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    out += content.items.map((it) => it.str).join(' ') + '\n';
  }
  return out;
}

// --- AI interview practice ---
function setPracticeStatus(message, isError) {
  const target = el('practiceStatus');
  target.textContent = message || '';
  target.classList.toggle('err', !!isError);
}

function showPracticeView(viewId) {
  ['practiceSetup', 'practiceSession', 'practiceResultView'].forEach((id) => {
    el(id).hidden = id !== viewId;
  });
}

function renderPracticeAnswer() {
  const text = practiceInterim
    ? (practiceCommitted ? practiceCommitted + ' ' : '') + practiceInterim
    : practiceCommitted;
  el('practiceAnswer').textContent = text || 'Escuchando…';
}

function practiceOnBlock(m) {
  if (!practiceRecording || !m.pcm) return;
  window.DG.send(m.pcm);
}

async function startPracticeMic() {
  const missingStt = sttMissing();
  if (missingStt) { setPracticeStatus(missingStt, true); return; }
  try {
    practiceCommitted = '';
    practiceInterim = '';
    renderPracticeAnswer();
    practiceStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    window.DG.onFinal = (text) => {
      practiceCommitted += (practiceCommitted ? ' ' : '') + text;
      practiceInterim = '';
      renderPracticeAnswer();
    };
    window.DG.onInterim = (text) => { practiceInterim = text; renderPracticeAnswer(); };
    window.DG.onUtterance = null;
    window.DG.onSuggestion = null;
    window.DG.onStatus = (message, error) => setPracticeStatus(message, error);
    if (services.stt === 'iamiko' && sttKey) window.DG.open(sttUrl, sttKey, sttModel, liveLang(), 'off');
    else { const d = directStt(); window.DG.open(d.url, d.key, d.model, liveLang(), 'off'); }

    practiceCtx = new AudioContext({ sampleRate: SR });
    await practiceCtx.audioWorklet.addModule('recorder-worklet.js');
    practiceSource = practiceCtx.createMediaStreamSource(practiceStream);
    practiceNode = recorderNode(practiceCtx);
    const silent = practiceCtx.createGain();
    silent.gain.value = 0;
    practiceNode.port.onmessage = (event) => practiceOnBlock(event.data);
    practiceSource.connect(practiceNode);
    practiceNode.connect(silent).connect(practiceCtx.destination);
    practiceRecording = true;
    stopPracticeAudio();
    updateFinishButton();
    el('practiceRecord').textContent = '■ Terminar respuesta';
    el('practiceRecord').classList.add('recording');
    el('practiceSend').hidden = true;
    setPracticeStatus('Escuchando tu respuesta…');
  } catch (err) {
    await stopPracticeMic();
    setPracticeStatus('Micrófono: ' + (err.message || err), true);
  }
}

async function stopPracticeMic() {
  practiceRecording = false;
  try { window.DG.close(); } catch (_) {}
  try { if (practiceNode) practiceNode.disconnect(); } catch (_) {}
  try { if (practiceSource) practiceSource.disconnect(); } catch (_) {}
  try { if (practiceCtx) await practiceCtx.close(); } catch (_) {}
  try { if (practiceStream) practiceStream.getTracks().forEach((track) => track.stop()); } catch (_) {}
  practiceNode = practiceSource = practiceCtx = practiceStream = null;
  el('practiceRecord').textContent = '↻ Grabar de nuevo';
  el('practiceRecord').classList.remove('recording');
  const answer = practiceCommitted.trim();
  el('practiceSend').hidden = !answer;
  setPracticeStatus(answer ? 'Respuesta lista: pulsa «Continuar» o «Terminar y evaluar».' : 'No se detectó una respuesta.', !answer);
  if (el('practiceFinish')) updateFinishButton();
}

const READY_HINT = 'Pulsa «Comenzar a responder» cuando estés listo. Usa 🔊 Escuchar si quieres oír la pregunta.';
let practiceQuestionToken = 0;

function stopPracticeAudio() {
  if (practiceAudio) { practiceAudio.pause(); practiceAudio = null; }
  el('practiceReplay').textContent = '🔊 Escuchar';
}

// Voice is opt-in (button only): Deepgram TTS is slow and sometimes unavailable.
async function speakPracticeQuestion() {
  if (!practiceQuestion) return;
  if (practiceAudio) { stopPracticeAudio(); setPracticeStatus(READY_HINT); return; }
  const btn = el('practiceReplay');
  btn.disabled = true;
  btn.textContent = '⏳ Cargando voz…';
  setPracticeStatus('Preparando voz del entrevistador…');
  const question = practiceQuestion;
  let response;
  try { response = await window.api.speak(question); }
  catch (err) { response = { ok: false, error: String(err && err.message || err) }; }
  btn.disabled = false;
  btn.textContent = '🔊 Escuchar';
  if (question !== practiceQuestion) return; // moved on meanwhile
  if (!response.ok) {
    const unavailable = /\b(5\d\d|429)\b/.test(response.error || '');
    setPracticeStatus(unavailable
      ? 'La voz no está disponible en este momento. Puedes leer la pregunta y responder igual.'
      : 'No se pudo generar la voz: ' + response.error, true);
    return;
  }
  const url = URL.createObjectURL(new Blob([new Uint8Array(response.audio)], { type: 'audio/mpeg' }));
  practiceAudio = new Audio(url);
  btn.textContent = '■ Detener voz';
  const done = (msg, isErr) => { URL.revokeObjectURL(url); practiceAudio = null; btn.textContent = '🔊 Escuchar'; setPracticeStatus(msg, isErr); };
  practiceAudio.onended = () => done(READY_HINT);
  practiceAudio.onerror = () => done('No se pudo reproducir la voz.', true);
  setPracticeStatus('Reproduciendo pregunta…');
  try { await practiceAudio.play(); } catch (_) { done('No se pudo reproducir la voz.', true); }
}

function updateFinishButton() {
  const answered = practiceHistory.length + (practiceCommitted.trim() ? 1 : 0);
  el('practiceFinish').disabled = answered === 0 && !practiceRecording;
}

async function loadPracticeQuestion() {
  const token = ++practiceQuestionToken;
  stopPracticeAudio();
  setPracticeStatus('Preparando pregunta…');
  el('practiceRecord').disabled = true;
  el('practiceReplay').disabled = true;
  el('practiceRecord').textContent = '🎙 Comenzar a responder';
  el('practiceRecord').classList.remove('recording');
  el('practiceSend').hidden = true;
  el('practiceQuestion').textContent = 'Generando pregunta…';
  el('practiceOptimal').textContent = 'Preparando una respuesta óptima para esta pregunta…';
  el('practiceProgress').value = practiceHistory.length;
  el('practiceProgress').max = practiceTotal;
  el('practiceCounter').textContent = `Pregunta ${practiceHistory.length + 1} de ${practiceTotal}`;
  updateFinishButton();
  const response = await window.api.practiceQuestion(practiceHistory);
  if (token !== practiceQuestionToken) return;
  el('practiceRecord').disabled = false;
  if (!response.ok) {
    el('practiceQuestion').textContent = 'No se pudo generar la pregunta.';
    setPracticeStatus('Pregunta: ' + response.error, true);
    return;
  }
  practiceQuestion = response.text.trim();
  el('practiceQuestion').textContent = practiceQuestion;
  el('practiceReplay').disabled = false;
  el('practiceAnswer').textContent = 'Pulsa «Comenzar a responder» y habla con naturalidad.';
  setPracticeStatus(READY_HINT);
  // Suggested answer loads in the background; ignore it if the user already moved on.
  window.api.suggest(practiceQuestion).then((optimal) => {
    if (token !== practiceQuestionToken) return;
    el('practiceOptimal').textContent = optimal.ok && optimal.text
      ? optimal.text
      : 'No se pudo generar la respuesta sugerida: ' + (optimal.error || 'respuesta vacía');
  });
}

async function finishPractice() {
  practiceQuestionToken++;
  stopPracticeAudio();
  showPracticeView('practiceResultView');
  const partial = practiceHistory.length < practiceTotal;
  const scope = partial
    ? `Evaluación anticipada: ${practiceHistory.length} de ${practiceTotal} preguntas respondidas.\n\n`
    : '';
  el('practiceResult').textContent = scope + 'Evaluando tus respuestas…';
  setPracticeStatus('Generando evaluación…');
  const response = await window.api.evaluatePractice(practiceHistory);
  if (!response.ok) {
    el('practiceResult').textContent = scope + 'No se pudo generar la evaluación.';
    setPracticeStatus('Evaluación: ' + response.error, true);
    return;
  }
  el('practiceResult').textContent = scope + response.text;
  setPracticeStatus('Evaluación completada.');
}

el('practiceOpen').onclick = async () => {
  if (running) await stop();
  practiceHistory = [];
  practiceQuestion = '';
  showPracticeView('practiceSetup');
  setPracticeStatus('');
  el('ctxPanel').hidden = true;
  // Practice replaces the assistant view (no overlap); restored on close.
  document.getElementById('app').classList.add('practice-mode');
  window.api.setPracticeMode(true);
  el('practiceDialog').showModal();
};
el('practiceClose').onclick = () => el('practiceDialog').close();
el('practiceDialog').addEventListener('close', async () => {
  practiceQuestionToken++;
  await stopPracticeMic();
  stopPracticeAudio();
  document.getElementById('app').classList.remove('practice-mode');
  window.api.setPracticeMode(false);
  setStatus('Listo — pulsa 🖥 para escuchar');
});
el('practiceStart').onclick = async () => {
  const count = el('practiceCount');
  if (!count.checkValidity()) { count.reportValidity(); return; }
  practiceTotal = Number.parseInt(count.value, 10);
  practiceHistory = [];
  showPracticeView('practiceSession');
  await loadPracticeQuestion();
};
el('practiceReplay').onclick = speakPracticeQuestion;
el('practiceRecord').onclick = () => practiceRecording ? stopPracticeMic() : startPracticeMic();
el('practiceSend').onclick = async () => {
  const answer = practiceCommitted.trim();
  if (!answer) return;
  practiceHistory.push({ question: practiceQuestion, answer });
  practiceCommitted = practiceInterim = '';
  if (practiceHistory.length >= practiceTotal) await finishPractice();
  else await loadPracticeQuestion();
};
// Finish early: evaluate what has been answered so far (including an unsent answer).
el('practiceFinish').onclick = async () => {
  if (practiceRecording) await stopPracticeMic();
  const pending = practiceCommitted.trim();
  if (pending && practiceQuestion) practiceHistory.push({ question: practiceQuestion, answer: pending });
  practiceCommitted = practiceInterim = '';
  if (!practiceHistory.length) {
    setPracticeStatus('Responde al menos una pregunta para poder evaluar.', true);
    return;
  }
  await finishPractice();
};
el('practiceAgain').onclick = () => {
  practiceHistory = [];
  practiceQuestion = '';
  showPracticeView('practiceSetup');
  setPracticeStatus('');
};

(async function init() {
  const c = await loadServiceConfig();
  callLang = selectedLang(c.callLang);
  applyLangUi();
  responseChars = (await window.api.gatewayConfig(false)).responseChars || responseChars;
  const missing = [];
  if (!c.hasKey) missing.push(services.chat === 'iamiko' ? 'IAMIKO_TOKEN' : 'clave de ' + SERVICE_NAMES[services.chat]);
  if (services.stt === 'iamiko' ? !sttKey : sttMissing()) missing.push(services.stt === 'iamiko' ? 'STT_TOKEN' : 'clave de ' + directStt().name);
  const ctx = await window.api.getContext();
  appMode = APP_MODES.includes(ctx.mode) ? ctx.mode : 'interview';
  loadMineAnswers();
  applyModeUi();
  applyCaptureUi(ctx.shareInterfaceVisible === true);
  if (missing.length) setStatus('Faltan claves (' + missing.join(' y ') + '): ⚙ Configuración > Cargar archivo de claves', true);
  else if (isClass()) setStatus('Modo clase — pulsa 🖥 para escuchar la clase');
  else if (isMeeting()) setStatus('Modo reunión — pulsa 🖥 o 🎙 para escuchar');
  else if (!(ctx.cv || ctx.jd)) setStatus('Añade tu CV y el cargo en ⚙ Configuración, luego pulsa 🖥');
  else setStatus('Listo — pulsa 🖥 para escuchar');
  console.log('[app] ready | stt', services.stt, services.stt === 'iamiko' ? sttUrl : directStt().url, '| chat', services.chat, c.chatModel, '| lang', liveLang(), '| cv', (ctx.cv || '').length, 'jd', (ctx.jd || '').length);
})();
