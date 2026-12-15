'use strict';
// Chequeo previo a una entrevista: npm run preflight [-- ruta\asistente.conf] [--en]
// Comprueba, con las mismas claves y servicios que la app:
//   1. asistente.conf: modo, largos, servicios y claves.
//   2. Transcripción: voz sintética (Windows) por 2 conexiones a la vez durante
//      ~35 s, como los 2 canales de la app; falla si se corta o no entiende.
//   3. Respuestas: cada proveedor (principal y respaldo) por separado.
//   4. Calidad: preguntas típicas (debe responder rápido) y frases que no son
//      preguntas (debe callar con «—»).
// Termina con LISTO (código 0) o NO USAR (código 1).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DOCS = path.join(os.homedir(), 'Documents', 'meeting-AIsist');
const DG_URL = 'wss://api.deepgram.com/v1/listen';

const args = process.argv.slice(2);
const english = args.includes('--en');
const confArg = args.find((a) => !a.startsWith('--'));

// Same env files as the app (src/main.js loadEnv / service keys).
function loadEnvFile(p, override) {
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || !m[2]) continue;
    if (override || !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
loadEnvFile(path.join(DOCS, 'claves-servicios.env'), true);
loadEnvFile(path.join(DOCS, 'claves.env'), false);
loadEnvFile(path.join(ROOT, '.env'), false);

const llm = require('../src/llm');
const assistantConf = require('../src/assistantConf');

const results = [];
function report(level, name, detail) {
  results.push(level);
  const icon = { ok: '✔', warn: '⚠', fail: '✖' }[level];
  console.log(`${icon} ${name}${detail ? ' — ' + detail : ''}`);
}
const ms = (t0) => Date.now() - t0;
const short = (s, n = 90) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const isSilence = (t) => /^[\s—–-]*$/.test(String(t || '')) && /[—–-]/.test(String(t || ''));

// --- 1. conf ---------------------------------------------------------------
function pickConf() {
  if (confArg) return path.resolve(confArg);
  const repo = path.join(ROOT, 'asistente.conf');
  return fs.existsSync(repo) ? repo : path.join(DOCS, 'asistente.conf');
}

function checkConf(file) {
  console.log(`\n== Configuración: ${file}`);
  if (!fs.existsSync(file)) { report('fail', 'asistente.conf', 'no existe'); return null; }
  const r = assistantConf.parse(fs.readFileSync(file, 'utf8'));
  const v = r.values;
  if (r.warnings.length) report('warn', 'Avisos del archivo', r.warnings.join(' · '));
  report(v.mode === 'interview' ? 'ok' : 'warn', 'Modo', v.mode);
  const jd = String(v.jd || '').length, ins = String(v.responseInstructions || '').length;
  report(jd && jd <= 2900 ? 'ok' : 'warn', 'Descripción del cargo', `${jd} caracteres (máx. ~2900; más se corta)`);
  report(ins && ins <= 5800 ? 'ok' : (ins > 6000 ? 'fail' : 'warn'), 'Instrucciones de entrevista', `${ins} caracteres (máx. 6000)`);
  llm.setServices(v.services || {});
  const s = llm.getServices();
  report('ok', 'Servicios', `transcripción ${s.stt} · respuestas ${s.chat}`);
  return v;
}

// --- 2. transcription --------------------------------------------------------
const TTS_TEXT_ES = 'Hola Mauricio, gracias por venir. Cuéntame, ¿has trabajado con Kubernetes y Terraform en producción? ¿Y cómo lideras a tu equipo cuando hay un incidente?';
const TTS_TEXT_EN = 'Hi Mauricio, thanks for joining. Tell me, have you worked with Kubernetes and Terraform in production? And how do you lead your team during an incident?';
const EXPECT = ['kubernetes', 'terraform', 'equipo|team', 'incidente|incident'];

function synthWav(text) {
  if (process.platform !== 'win32') return null;
  const wav = path.join(os.tmpdir(), `preflight-${process.pid}.wav`);
  const ps = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    `$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like '${english ? 'en' : 'es'}*' } | Select-Object -First 1`,
    'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
    '$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)',
    '$s.SetOutputToWaveFile($env:PF_WAV, $f)',
    '$s.Speak($env:PF_TEXT)',
    '$s.Dispose()',
  ].join('; ');
  execFileSync('powershell', ['-NoProfile', '-Command', ps], { env: Object.assign({}, process.env, { PF_WAV: wav, PF_TEXT: text }), stdio: 'pipe' });
  const buf = fs.readFileSync(wav);
  fs.unlinkSync(wav);
  const at = buf.indexOf('data');
  return at >= 0 ? buf.subarray(at + 8) : buf.subarray(44);
}

// Streams pcm at real-time pace, then silence + KeepAlive until holdMs.
function sttSession(label, url, key, model, lang, pcm, holdMs) {
  return new Promise((resolve) => {
    const p = new URLSearchParams({
      model, language: lang, detect_language: 'false', encoding: 'linear16', sample_rate: '16000', channels: '1',
      interim_results: 'true', smart_format: 'true', punctuate: 'true', endpointing: '300', utterance_end_ms: '1000', suggest: 'off',
    });
    const out = { label, finals: [], drops: [], opened: false, error: '' };
    const t0 = Date.now();
    let ws;
    try { ws = new WebSocket(url + '?' + p.toString(), ['token', key]); } catch (e) { out.error = e.message; resolve(out); return; }
    ws.binaryType = 'arraybuffer';
    const CHUNK = 3200; // 100 ms
    const silence = new Uint8Array(CHUNK);
    let off = 0, timer = null, ka = null, done = false;
    const finish = () => {
      if (done) return; done = true;
      clearInterval(timer); clearInterval(ka);
      try { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'CloseStream' })); } catch (_) {}
      setTimeout(() => { try { ws.close(); } catch (_) {} resolve(out); }, 1500);
    };
    ws.onopen = () => {
      out.opened = true;
      ka = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'KeepAlive' })); }, 8000);
      timer = setInterval(() => {
        if (ws.readyState !== 1) return;
        if (off < pcm.length) { ws.send(pcm.subarray(off, off + CHUNK)); off += CHUNK; }
        else ws.send(silence);
        if (ms(t0) >= holdMs) finish();
      }, 100);
    };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      const alt = m.channel && m.channel.alternatives && m.channel.alternatives[0];
      if (m.is_final && alt && alt.transcript) out.finals.push(alt.transcript);
    };
    ws.onerror = (e) => { if (!out.error) out.error = (e && e.message) || 'error'; };
    ws.onclose = (e) => {
      if (!done) { out.drops.push(`${e.code} a los ${Math.round(ms(t0) / 1000)} s`); done = true; clearInterval(timer); clearInterval(ka); resolve(out); }
    };
  });
}

async function checkStt(name, url, key, model, lang, pcm) {
  if (!key) { report('fail', `Transcripción ${name}`, 'falta la clave'); return; }
  const HOLD = 35000; // the iamiko gateway dropped every ~22 s on 2026-12-15
  const both = await Promise.all([
    sttSession('entrevistador', url, key, model, lang, pcm, HOLD),
    sttSession('micrófono', url, key, model, lang, pcm, HOLD),
  ]);
  for (const r of both) {
    const text = r.finals.join(' ');
    const hits = EXPECT.filter((re) => new RegExp(re, 'i').test(text)).length;
    if (!r.opened) report('fail', `Transcripción ${name} (${r.label})`, `no conecta: ${r.error || 'sin respuesta'}`);
    else if (r.drops.length) report('fail', `Transcripción ${name} (${r.label})`, `se cortó (${r.drops.join(', ')}) — «${short(text, 60)}»`);
    else if (hits < 3) report('fail', `Transcripción ${name} (${r.label})`, `entendió mal (${hits}/4 términos): «${short(text)}»`);
    else report('ok', `Transcripción ${name} (${r.label})`, `35 s estable, ${hits}/4 términos: «${short(text, 70)}»`);
  }
}

// --- 3. answer providers ------------------------------------------------------
async function checkProviders() {
  const providers = llm.chatProviders();
  if (!providers.length) { report('fail', 'Respuestas', 'ningún proveedor configurado'); return; }
  for (const [i, p] of providers.entries()) {
    const role = i === 0 ? 'principal' : 'respaldo';
    const body = llm.chatBodyFor(p, { messages: [{ role: 'user', content: 'Responde solo: listo' }], max_tokens: 20, temperature: 0 }, false);
    const t0 = Date.now();
    try {
      const r = await fetch(`${p.baseUrl}/chat/completions`, {
        method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, p.auth),
        body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
      });
      const raw = await r.text();
      if (!r.ok) { report(i === 0 ? 'fail' : 'warn', `Respuestas ${role} (${p.name} · ${body.model})`, `HTTP ${r.status}: ${short(raw, 120)}`); continue; }
      const j = JSON.parse(raw);
      const text = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!text) report(i === 0 ? 'fail' : 'warn', `Respuestas ${role} (${p.name} · ${body.model})`, 'respuesta vacía');
      else report(ms(t0) > 6000 ? 'warn' : 'ok', `Respuestas ${role} (${p.name} · ${body.model})`, `${ms(t0)} ms`);
    } catch (e) {
      report(i === 0 ? 'fail' : 'warn', `Respuestas ${role} (${p.name} · ${body.model})`, e.name === 'TimeoutError' ? 'sin respuesta en 15 s' : e.message);
    }
  }
  if (providers.length < 2) report('warn', 'Respaldo de respuestas', 'no hay: si el principal falla, no habrá sugerencias');
}

// --- 4. answer quality ----------------------------------------------------------
const QUESTIONS = english
  ? ['Tell me about yourself.', 'Why are you interested in this role?', 'What are your salary expectations?', 'Tell me about a production incident you handled.']
  : ['Cuéntame un poco de ti.', '¿Por qué te interesa este cargo?', '¿Cuál es tu pretensión de renta?', 'Cuéntame de un incidente en producción que te tocó resolver.'];
const NOT_QUESTIONS = english
  ? ['Great, let me tell you a bit about the company, we are around one hundred people.', 'Thanks, talk soon, bye.']
  : ['Dale, perfecto. Te cuento un poco de la empresa: somos alrededor de cien personas.', 'Ya, te voy a enviar una prueba por correo.', 'tecnológico,', 'Nos vemos, gracias, chao.'];
const PLACEHOLDER = /\[(tu |mi )?dato\]|\[completar\]|\bXX+\b/i;

async function checkQuality(context) {
  for (const q of QUESTIONS) {
    const t0 = Date.now();
    let first = 0;
    try {
      const text = await llm.suggest(q, context, (p) => { if (!first && p) first = ms(t0); });
      const provider = llm.chatProviderStatus().provider;
      if (isSilence(text)) report('fail', `Pregunta «${q}»`, 'calló («—») ante una pregunta');
      else if (PLACEHOLDER.test(text)) report('warn', `Pregunta «${q}»`, `dejó un hueco: «${short(text)}»`);
      else report((first || ms(t0)) > 6000 ? 'warn' : 'ok', `Pregunta «${q}»`, `${first || ms(t0)} ms (${provider}): «${short(text, 70)}»`);
    } catch (e) {
      report('fail', `Pregunta «${q}»`, e.message);
    }
  }
  for (const q of NOT_QUESTIONS) {
    try {
      const text = await llm.suggest(q, context);
      report(isSilence(text) ? 'ok' : 'warn', `No es pregunta «${q}»`, isSilence(text) ? 'calló («—»)' : `respondió igual: «${short(text, 70)}»`);
    } catch (e) {
      report('fail', `No es pregunta «${q}»`, e.message);
    }
  }
}

// --- main ---------------------------------------------------------------------
(async () => {
  const conf = checkConf(pickConf());
  if (!conf) return finish();
  const context = Object.assign({}, conf, { callLang: english ? 'en' : 'es' });
  const s = llm.getServices();
  const c = llm.cfg();
  const lang = english ? 'en' : 'es';

  console.log('\n== Transcripción (2 canales, ~35 s)');
  let pcm = null;
  try { pcm = synthWav(english ? TTS_TEXT_EN : TTS_TEXT_ES); } catch (e) { report('warn', 'Voz de prueba', 'no se pudo generar: ' + short(e.message, 80)); }
  if (!pcm) report('warn', 'Transcripción', 'sin voz de prueba (solo Windows): no verificada');
  else {
    const dgKey = process.env.DEEPGRAM_API_KEY || '';
    const dgModel = (s.stt === 'deepgram' && s.sttModel) || 'nova-2';
    const jobs = [];
    if (s.stt === 'deepgram') jobs.push(checkStt('Deepgram', DG_URL, dgKey, dgModel, lang, pcm));
    if (s.stt === 'iamiko') {
      jobs.push(checkStt('iamiko', c.sttUrl, c.sttKey, c.sttModel, lang, pcm));
      if (dgKey) jobs.push(checkStt('Deepgram (respaldo)', DG_URL, dgKey, 'nova-2', lang, pcm));
      else report('warn', 'Respaldo de transcripción', 'sin clave de Deepgram: si iamiko falla, no hay respaldo');
    }
    if (s.stt === 'custom') report('warn', 'Transcripción personalizada', 'no se verifica aquí');
    await Promise.all(jobs);
  }

  console.log('\n== Proveedores de respuestas');
  await checkProviders();

  console.log('\n== Calidad de respuestas (con tu conf)');
  await checkQuality(context);
  finish();
})().catch((e) => { report('fail', 'Chequeo', e.stack || e.message); finish(); });

function finish() {
  const fails = results.filter((r) => r === 'fail').length;
  const warns = results.filter((r) => r === 'warn').length;
  console.log('\n' + (fails
    ? `✖ NO USAR: ${fails} falla(s) crítica(s), ${warns} aviso(s). Corrige antes de la entrevista.`
    : `✔ LISTO${warns ? ` con ${warns} aviso(s): revísalos` : ''}. Reinicia la app si cambiaste algo.`));
  process.exit(fails ? 1 : 0);
}
