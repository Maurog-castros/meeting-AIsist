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
