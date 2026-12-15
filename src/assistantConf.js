'use strict';
// asistente.conf: the app's settings as a plain-text file people can read,
// edit and hand out (one per user). Short values are "clave = valor" lines at
// the top; long texts (CV, instructions, documents) are "[seccion]" blocks
// whose body is taken verbatim until the next known section header.
//
//   modo = reunion
//   nombre = Ana Pérez
//   [instrucciones_reunion]
//   Eres mi asistente…
//
// parse() returns only the settings found, with their internal names; values
// are normalized later by main.js like any other saved context.

const MODE_IN = { entrevista: 'interview', reunion: 'meeting', 'reunión': 'meeting', clase: 'class', interview: 'interview', meeting: 'meeting', class: 'class' };
const MODE_OUT = { interview: 'entrevista', meeting: 'reunion', class: 'clase' };

// [section] -> context key (text values).
const SECTIONS = {
  contexto_reunion: 'meetingContext',
  descripcion_cargo: 'jd',
  cv: 'cv',
  mis_respuestas: 'myAnswers',
  instrucciones_entrevista: 'responseInstructions',
  instrucciones_reunion: 'meetingInstructions',
  instrucciones_clase: 'classInstructions',
};
const DOC_SECTION = 'documento';

// formato: "guion" (para leer tal cual) | "guion + viñetas" | "viñetas".
// "parrafo" / "texto continuo" are the older names of "guion".
function formatIn(v) {
  const t = strip(v).replace(/\s+/g, ' ');
  if (/^(p|texto)/.test(t)) return 'full';
  if (/guion/.test(t)) return /vinet|punto/.test(t) ? 'script' : 'full';
  if (/^(vinet|lista|punto)/.test(t)) return 'bullets';
  return null;
}
const FORMAT_OUT = { full: 'guion', script: 'guion + viñetas', bullets: 'viñetas' };
const TONE_IN = { simple: 'simple', formal: 'professional', profesional: 'professional', tecnico: 'technical', cercano: 'friendly' };
const TONE_OUT = { simple: 'simple', professional: 'formal', technical: 'tecnico', friendly: 'cercano' };

// Servicios: stt_servicio = iamiko | deepgram | personalizado,
// ia_servicio = iamiko | openai | personalizado (keys go in claves-servicios.env).
const SERVICE_IN = { iamiko: 'iamiko', deepgram: 'deepgram', openai: 'openai', personalizado: 'custom', custom: 'custom', otro: 'custom' };
const SERVICE_OUT = { iamiko: 'iamiko', deepgram: 'deepgram', openai: 'openai', custom: 'personalizado' };
const svc = (out) => (out.services = out.services || {});

const YES = /^(si|sí|true|1|yes|on)$/i;
const NO = /^(no|false|0|off)$/i;

function strip(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

// "[cv]" / "[documento: plan.pdf]" -> { name, arg } for known sections only.
function sectionOf(line) {
  const m = /^\[\s*([^\]:]+?)\s*(?::\s*([^\]]*?)\s*)?\]\s*$/.exec(line);
  if (!m) return null;
  const name = strip(m[1]).replace(/\s+/g, '_');
  if (name === DOC_SECTION) return { name, arg: m[2] || 'Documento' };
  return SECTIONS[name] && m[2] === undefined ? { name, arg: '' } : null;
}

// Body lines that look like a header get a leading "\" when written.
const HEADERISH = /^\\*\[.*\]\s*$/;
const escapeLine = (l) => (HEADERISH.test(l) ? '\\' + l : l);
const unescapeLine = (l) => (/^\\+\[.*\]\s*$/.test(l) ? l.slice(1) : l);

function trimBlank(lines) {
  let a = 0, b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b).join('\n');
}

function parseKey(out, warnings, key, value, lineNo) {
  const k = strip(key.trim()).replace(/\s+/g, '_');
  const v = value.trim();
  switch (k) {
    case 'modo': {
      const mode = MODE_IN[strip(v)];
      if (mode) out.mode = mode; else warnings.push(`línea ${lineNo}: modo desconocido "${v}"`);
      break;
    }
    case 'nombre': out.userName = v; break;
    case 'licencia': out.license = v; break;
    case 'cuenta': out.account = v; break;
    case 'caracteres': out.responseChars = v; break;
    case 'formato': {
      const f = formatIn(v);
      if (f) out.responseFormat = f; else warnings.push(`línea ${lineNo}: formato desconocido "${v}"`);
      break;
    }
    case 'tono': {
      const t = TONE_IN[strip(v)];
      if (t) out.responseTone = t; else warnings.push(`línea ${lineNo}: tono desconocido "${v}"`);
      break;
    }
    case 'metodo_star':
    case 'muletillas': {
      const key = k === 'metodo_star' ? 'responseStar' : 'responseFiller';
      if (YES.test(v)) out[key] = true;
      else if (NO.test(v)) out[key] = false;
      else warnings.push(`línea ${lineNo}: usa "si" o "no" en ${k}`);
      break;
    }
    case 'mostrar_en_pantalla_compartida':
      if (YES.test(v)) out.shareInterfaceVisible = true;
      else if (NO.test(v)) out.shareInterfaceVisible = false;
      else warnings.push(`línea ${lineNo}: usa "si" o "no" en ${k}`);
      break;
    case 'transparencia': out.transparency = v; break;
    case 'carpeta_transcripciones': out.logDir = v; break;
    case 'stt_servicio':
    case 'ia_servicio': {
      const s = SERVICE_IN[strip(v)];
      if (s && (k === 'ia_servicio' ? s !== 'deepgram' : s !== 'openai')) svc(out)[k === 'ia_servicio' ? 'chat' : 'stt'] = s;
      else warnings.push(`línea ${lineNo}: servicio desconocido "${v}" en ${k}`);
      break;
    }
    case 'stt_url': svc(out).sttUrl = v; break;
    case 'stt_modelo': svc(out).sttModel = v; break;
    case 'ia_url': svc(out).chatUrl = v; break;
    case 'ia_modelo': svc(out).chatModel = v; break;
    default: warnings.push(`línea ${lineNo}: clave desconocida "${key.trim()}"`);
  }
}

function parse(text) {
  const out = {};
  const warnings = [];
  const lines = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  let section = null; // { name, arg, lines }
  const docs = [];
  const flush = () => {
    if (!section) return;
    const body = trimBlank(section.lines);
    if (section.name === DOC_SECTION) { if (body) docs.push({ name: section.arg, text: body }); }
    else out[SECTIONS[section.name]] = body;
  };
  lines.forEach((line, i) => {
    const head = sectionOf(line.trim());
    if (head) { flush(); section = Object.assign(head, { lines: [] }); return; }
    if (section) { section.lines.push(unescapeLine(line)); return; }
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith(';')) return;
    const eq = t.indexOf('=');
    if (eq <= 0) { warnings.push(`línea ${i + 1}: se esperaba "clave = valor"`); return; }
    parseKey(out, warnings, t.slice(0, eq), t.slice(eq + 1), i + 1);
  });
  flush();
  if (docs.length) out.meetingDocuments = docs;
  return { values: out, warnings };
}

function block(name, text) {
  const body = String(text || '').replace(/\r\n?/g, '\n').split('\n').map(escapeLine).join('\n').trim();
  return [`[${name}]`, body, ''];
}

function serialize(ctx) {
  const c = ctx || {};
  const one = (v) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim();
  const lines = [
    '# asistente.conf · configuración de meeting-AIsist',
    '# La app lo lee al abrirse y lo reescribe cuando guardas en ⚙ Configuración.',
    '# Puedes editarlo a mano con la app cerrada (o reabre ⚙ Configuración para recargarlo).',
    '# Valores: modo = entrevista | reunion | clase · formato = guion | guion + viñetas | viñetas',
    '#          tono = simple | formal | tecnico | cercano · si/no.',
    '# cuenta / licencia: se completan con «Iniciar sesión» en ⚙ Configuración (asistente.maurocastro.cl).',
    '# Los textos largos van bajo su [seccion], tal cual, hasta la siguiente [seccion].',
    '',
    `modo = ${MODE_OUT[c.mode] || 'entrevista'}`,
    `nombre = ${one(c.userName)}`,
    `cuenta = ${one(c.account)}`,
    `licencia = ${one(c.license)}`,
    `caracteres = ${one(c.responseChars)}`,
    `formato = ${FORMAT_OUT[c.responseFormat === 'paragraph' ? 'full' : c.responseFormat] || 'viñetas'}`,
    `tono = ${TONE_OUT[c.responseTone] || 'simple'}`,
    `metodo_star = ${c.responseStar === true ? 'si' : 'no'}`,
    `muletillas = ${c.responseFiller === true ? 'si' : 'no'}`,
    `mostrar_en_pantalla_compartida = ${c.shareInterfaceVisible === true ? 'si' : 'no'}`,
    `transparencia = ${one(c.transparency || 0)}`,
    `carpeta_transcripciones = ${one(c.logDir)}`,
  ];
  const s = c.services || {};
  lines.push(
    '# Servicios: stt_servicio = iamiko | deepgram | personalizado · ia_servicio = iamiko | openai | personalizado.',
    '# Las claves de API no van aquí: se guardan en claves-servicios.env al guardar en ⚙ Configuración.',
    `stt_servicio = ${SERVICE_OUT[s.stt] || 'iamiko'}`,
    `stt_url = ${one(s.sttUrl)}`,
    `stt_modelo = ${one(s.sttModel)}`,
    `ia_servicio = ${SERVICE_OUT[s.chat] || 'iamiko'}`,
    `ia_url = ${one(s.chatUrl)}`,
    `ia_modelo = ${one(s.chatModel)}`,
    '',
  );
  for (const [name, key] of Object.entries(SECTIONS)) lines.push(...block(name, c[key]));
  for (const d of Array.isArray(c.meetingDocuments) ? c.meetingDocuments : []) {
    const name = one(d && d.name).replace(/[\]:]/g, ' ').trim() || 'Documento';
    lines.push(...block(`${DOC_SECTION}: ${name}`, d && d.text));
  }
  return lines.join('\n').replace(/\n+$/, '\n');
}

module.exports = { parse, serialize, SECTIONS };
