'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, serialize } = require('../src/assistantConf');

const full = {
  mode: 'meeting',
  userName: 'Ana Pérez',
  meetingContext: 'Kick off Odoo 19 con Acme.\nMódulos: Ventas, Inventario.',
  meetingDocuments: [{ name: 'alcance.pdf', text: 'Fase 1: ventas\n[cv]\nFase 2' }],
  cv: '# Ana\n[2020] Consultora Odoo\n\[x] literal',
  jd: '',
  responseChars: 600,
  responseFormat: 'full',
  responseTone: 'technical',
  responseStar: true,
  responseFiller: true,
  responseInstructions: 'viñetas STAR',
  meetingInstructions: 'Eres mi asistente en el kick off.\n\nPRIORIDAD\n1. Responder',
  classInstructions: '',
  shareInterfaceVisible: true,
  transparency: 20,
  logDir: 'D:\Actas',
};

test('serialize -> parse conserva todos los ajustes', () => {
  const { values, warnings } = parse(serialize(full));
  assert.deepEqual(warnings, []);
  for (const k of Object.keys(full)) {
    if (k === 'responseChars' || k === 'transparency') assert.equal(Number(values[k]), full[k], k);
    else assert.deepEqual(values[k], full[k], k);
  }
});

test('parse: archivo escrito a mano, con acentos, CRLF y comentarios', () => {
  const text = '\uFEFF# mi config\r\nModo = Reunión\r\nnombre =  Ana  \r\nformato = párrafo\r\nmostrar_en_pantalla_compartida = sí\r\n\r\n[Instrucciones Reunion]\r\n\r\nHabla corto.\r\n# esto es parte del texto\r\n\r\n[cv]\r\nNada\r\n';
  const { values, warnings } = parse(text);
  assert.deepEqual(warnings, []);
  assert.equal(values.mode, 'meeting');
  assert.equal(values.userName, 'Ana');
  assert.equal(values.responseFormat, 'full'); // "párrafo" = nombre antiguo de guion completo
  assert.equal(values.shareInterfaceVisible, true);
  assert.equal(values.meetingInstructions, 'Habla corto.\n# esto es parte del texto');
  assert.equal(values.cv, 'Nada');
});

test('parse: solo devuelve lo que trae el archivo y avisa lo desconocido', () => {
  const { values, warnings } = parse('modo = fiesta\ncolor = azul\nsin igual\nnombre = Luis\n[otra cosa]\n');
  assert.deepEqual(values, { userName: 'Luis' });
  assert.equal(warnings.length, 4);
  assert.match(warnings[0], /línea 1/);
});

test('parse: secciones desconocidas dentro de un texto quedan como texto', () => {
  const { values } = parse('[cv]\nExperiencia\n[2019 - 2021] Analista\n[instrucciones_clase]\nResume');
  assert.equal(values.cv, 'Experiencia\n[2019 - 2021] Analista');
  assert.equal(values.classInstructions, 'Resume');
});

test('formato, tono, STAR y muletillas: nombres en español', () => {
  const { values, warnings } = parse('formato = Guion + viñetas\ntono = Técnico\nmetodo_star = sí\nmuletillas = no');
  assert.deepEqual(warnings, []);
  assert.equal(values.responseFormat, 'script');
  assert.equal(values.responseTone, 'technical');
  assert.equal(values.responseStar, true);
  assert.equal(values.responseFiller, false);
  assert.equal(parse('formato = guion').values.responseFormat, 'full');
  assert.equal(parse('formato = viñetas').values.responseFormat, 'bullets');
  assert.equal(parse('formato = texto continuo').values.responseFormat, 'full');
  assert.equal(parse('tono = gritón').warnings.length, 1);
});

test('servicios: lee y escribe stt/ia sin claves', () => {
  const { values, warnings } = parse([
    'stt_servicio = deepgram', 'stt_modelo = nova-3',
    'ia_servicio = personalizado', 'ia_url = https://api.groq.com/openai/v1', 'ia_modelo = llama-3.3-70b',
  ].join('\n'));
  assert.deepEqual(warnings, []);
  assert.deepEqual(values.services, { stt: 'deepgram', sttModel: 'nova-3', chat: 'custom', chatUrl: 'https://api.groq.com/openai/v1', chatModel: 'llama-3.3-70b' });
  const text = serialize({ services: { stt: 'custom', sttUrl: 'wss://x/v1/listen', sttModel: '', chat: 'openai', chatUrl: '', chatModel: 'gpt-4o-mini' } });
  assert.match(text, /^stt_servicio = personalizado$/m);
  assert.match(text, /^stt_url = wss:\/\/x\/v1\/listen$/m);
  assert.match(text, /^ia_servicio = openai$/m);
  assert.doesNotMatch(text, /API_KEY/);
  assert.deepEqual(parse(text).values.services.chat, 'openai');
});

test('servicios: valor inválido avisa', () => {
  const { values, warnings } = parse('stt_servicio = openai\nia_servicio = deepgram');
  assert.equal(values.services, undefined);
  assert.equal(warnings.length, 2);
});

test('[mis_respuestas] se lee y se vuelve a escribir', () => {
  const { values } = parse('modo = entrevista\n[cv]\nMi CV\n[mis_respuestas]\nEn SGL lideré equipos.\n[instrucciones_entrevista]\nReglas\n');
  assert.equal(values.cv, 'Mi CV');
  assert.equal(values.myAnswers, 'En SGL lideré equipos.');
  assert.equal(parse(serialize(values)).values.myAnswers, 'En SGL lideré equipos.');
});
