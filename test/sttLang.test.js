'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSttLang, gatewayConfigure } = require('../src/llm');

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

test('createSTT envía palabras técnicas al STT en español, no en chino', () => {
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
  const zh = open('nova-2', 'zh-CN');
  assert.equal(zh.getAll('keywords').length, 0);
});
