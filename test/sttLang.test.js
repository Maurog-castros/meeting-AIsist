'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSttLang, normalizeCallLang, gatewayConfigure, buildInstructions, buildScreenshotPrompt } = require('../src/llm');

test('STT: idioma fijo, sin detección multilenguaje', () => {
  assert.equal(normalizeSttLang(undefined), 'es');
  assert.equal(normalizeSttLang(''), 'es');
  assert.equal(normalizeSttLang('multi'), 'es');
  assert.equal(normalizeSttLang('auto'), 'es');
  assert.equal(normalizeSttLang('es'), 'es');
  assert.equal(normalizeSttLang('es-CL'), 'es-CL');
});

test('Configure del gateway fija language=es y detect_language=false', () => {
  const prev = process.env.STT_LANG;
  process.env.STT_LANG = 'multi';
  try {
    const msg = gatewayConfigure({ cv: '', jd: '' }, false, 'interviewer');
    assert.equal(msg.language, 'es');
    assert.equal(msg.detect_language, false);
  } finally {
    if (prev === undefined) delete process.env.STT_LANG; else process.env.STT_LANG = prev;
  }
});

test('idioma de la llamada: solo es/en, español por defecto', () => {
  assert.equal(normalizeCallLang(undefined), 'es');
  assert.equal(normalizeCallLang('zh'), 'es');
  assert.equal(normalizeCallLang('en'), 'en');
});

test('llamada en inglés: STT en inglés y respuestas en inglés', () => {
  const en = gatewayConfigure({ cv: '', jd: '', callLang: 'en' }, false, 'interviewer');
  assert.equal(en.language, 'en');
  assert.equal(en.detect_language, false);
  assert.match(en.instructions, /CAMBIÓ A INGLÉS/);
  assert.match(en.instructions, /\[your info\]/);
  // The "—" rule stays the last line.
  assert.match(en.instructions, /"—"\.$/);
  const es = gatewayConfigure({ cv: '', jd: '' }, false, 'interviewer');
  assert.equal(es.language, 'es');
  assert.doesNotMatch(es.instructions, /INGLÉS/);
  // Meeting: notes stay in Spanish, suggested replies in English.
  const meeting = buildInstructions({ mode: 'meeting', callLang: 'en' });
  assert.match(meeting, /notas siguen en español/);
  assert.match(buildScreenshotPrompt({ callLang: 'en' }), /INGLÉS/);
  assert.doesNotMatch(buildScreenshotPrompt({}), /INGLÉS/);
});

test('createSTT envía palabras técnicas al STT en español e inglés', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const urls = [];
  class FakeWS { constructor(url) { urls.push(url); this.readyState = 0; } send() {} close() {} }
  const sandbox = { window: {}, WebSocket: FakeWS, console: { log() {} }, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/renderer/deepgram.js'), 'utf8'), sandbox);
  const open = (model, lang) => { const c = sandbox.window.createSTT('t'); c.open('wss://x/v1/listen', 'k', model, lang, 'off'); c.close(); return new URL(urls.pop()).searchParams; };
  const es = open('nova-2', 'es');
  assert.equal(es.get('language'), 'es');
  assert.ok(es.getAll('keywords').includes('Datadog:2'));
  assert.ok(es.getAll('keywords').includes('kubectl:2'));
  const n3 = open('nova-3', 'es');
  assert.ok(n3.getAll('keyterm').includes('Datadog'));
  assert.equal(n3.getAll('keywords').length, 0);
  const en = open('nova-2', 'en');
  assert.equal(en.get('language'), 'en');
  assert.equal(en.get('detect_language'), 'false');
  assert.ok(en.getAll('keywords').includes('Datadog:2'));
  const fr = open('nova-2', 'fr');
  assert.equal(fr.getAll('keywords').length, 0);
});

test('práctica usa el idioma de la llamada', () => {
  const { buildPracticeQuestionPrompt } = require('../src/llm');
  assert.match(buildPracticeQuestionPrompt([], { callLang: 'en' }), /en inglés conversacional/);
  assert.match(buildPracticeQuestionPrompt([], {}), /en español/);
});

test('ES/EN automático mantiene ambos canales y adapta la respuesta', () => {
  for (const role of ['candidate', 'interviewer']) {
    const msg = gatewayConfigure({ callLang: 'multi' }, false, role);
    assert.equal(msg.language, 'multi');
    assert.equal(msg.detect_language, false);
    if (role === 'interviewer') assert.match(msg.instructions, /idioma de la última pregunta/);
  }
});

test('entrevista automática prioriza la última pregunta sobre el idioma previo', () => {
  const { interviewPrompt } = require('../src/llm');
  const ctx = { callLang: 'multi' };
  assert.match(interviewPrompt('What about AWS? ¿Cómo manejas los deployments?', ctx), /solo en español natural/);
  assert.match(interviewPrompt('¿Y Terraform? Can you give me an example?', ctx), /Answer only in simple spoken English/);
  assert.match(interviewPrompt('Kubernetes?', ctx), /IDIOMA AUTOMÁTICO/);
});
test('el audio fija la hora por palabra y un final vacío cierra la intervención', () => {
  const sandbox = { window: {}, WebSocket: class { readyState = 1; send() {} close() {} },
    console: { log() {} }, clearTimeout, clearInterval, URLSearchParams };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../src/renderer/deepgram.js'), 'utf8'), sandbox);
  const c = sandbox.window.DG;
  c.open('wss://example.invalid', 'test', 'nova-3', 'multi', 'off');
  c.send(new Int16Array(160));
  const base = c._audioStart - 10000;
  c._audioStart = base;
  const seen = [];
  c.onFinal = (text, time, wordTime) => seen.push(text, time.getTime(), wordTime(1).getTime());
  c.onUtterance = () => seen.push('end');
  const emit = (transcript, speech_final) => c.ws.onmessage({data: JSON.stringify({
    type: 'Results', is_final: true, speech_final, start: 0,
    channel: { alternatives: [{ transcript, words: [{start: 1}, {start: 3.5}] }] }
  })});
  emit('Ready? Yes.', false);
  emit('', true);
  assert.deepEqual(seen, ['Ready? Yes.', base + 1000, base + 3500, 'end']);
  c.close();
});

test('STT sin avance solicita Finalize y recupera solo si no vuelve texto', () => {
  let now = 10000, recoveries = 0;
  const sent = [];
  const sandbox = { window: {}, Date: class extends Date { static now() { return now; } },
    WebSocket: class { readyState = 1; send(s) { if (typeof s === 'string') sent.push(JSON.parse(s).type); } close() {} },
    console: { log() {} }, clearTimeout, clearInterval, URLSearchParams };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../src/renderer/deepgram.js'), 'utf8'), sandbox);
  const c = sandbox.window.DG;
  c.open('wss://example.invalid', 'test', 'nova-3', 'multi', 'off');
  c.onStall = () => recoveries++;
  c.send(new Int16Array(160));
  const frames = (n, level) => { for (let i=0; i<n; i++) { now += 100; c.observeLevel(level); } };
  const result = final => c.ws.onmessage({data: JSON.stringify({
    type: 'Results', is_final: final, channel: { alternatives: [{ transcript: 'Hello' }] }
  })});
  frames(1000, 0);
  assert.deepEqual(sent, []);
  frames(60, 0.04);
  assert.deepEqual(sent, ['Finalize']);
  result(true);
  frames(100, 0);
  assert.equal(recoveries, 0);
  frames(100, 0.04);
  assert.equal(recoveries, 1);
  result(false);
  frames(100, 0);
  assert.equal(recoveries, 2);
  c.close();
});
