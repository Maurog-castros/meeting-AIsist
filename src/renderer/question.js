// Question detection for the interviewer's speech (Spanish).
// Loaded as a plain <script> in the renderer (window.Question) and via
// require() in tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Question = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Unicode-aware word boundaries: plain \b treats á/é/í/ó/ú/ñ as non-letters,
  // so /\bqué\b/ never matched.
  const L = '\\p{L}';
  const word = (alts) => new RegExp(`(?<![${L}])(?:${alts})(?![${L}])`, 'iu');

  // Interrogatives with an accent are unambiguous questions anywhere.
  const INTERROGATIVE = word('qué|cómo|cuál|cuáles|cuándo|dónde|quién|quiénes|cuánto|cuánta|cuántos|cuántas|por qué|para qué');

  // Requests that expect an answer even without a question mark.
  const REQUEST = word([
    'cuéntame', 'cuentame', 'cuénteme', 'cuenteme', 'cuéntanos', 'cuentanos',
    'háblame', 'hablame', 'hábleme', 'hableme', 'háblanos', 'hablanos',
    'explícame', 'explicame', 'explíqueme', 'expliqueme', 'explica', 'explique',
    'descríbeme', 'describeme', 'describe', 'describa', 'descríbenos',
    'coméntame', 'comentame', 'coménteme', 'comenta', 'comente',
    'platícame', 'platicame', 'dime', 'díganos', 'digame', 'dígame',
    'detállame', 'detallame', 'profundiza', 'profundice', 'amplía', 'amplia',
    'menciona', 'mencione', 'nombra', 'da un ejemplo', 'dame un ejemplo', 'deme un ejemplo',
    'podrías', 'podrias', 'podría', 'podria', 'puedes', 'puede usted',
    'me gustaría saber', 'me gustaria saber', 'quisiera saber', 'quiero saber', 'nos gustaría saber',
    'tienes experiencia', 'tiene experiencia', 'has trabajado', 'ha trabajado', 'has tenido', 'ha tenido',
    'estarías dispuesto', 'estarías dispuesta', 'te consideras', 'se considera',
  ].join('|'));

  // Unaccented interrogatives are very common words ("que", "como"), so only
  // count them when they open the utterance ("como manejarías...").
  const LEADING_UNACCENTED = /^\s*(?:y\s+|entonces\s+|bueno\s*,?\s+|ok\s*,?\s+)?(?:que|como|cual|cuales|cuando|donde|quien|cuanto|cuantos|por que|porque)(?![\p{L}])/iu;

  // Polite closers that signal the floor is handed over.
  const CLOSER = word('verdad|cierto|no crees|no cree|me explico|qué opinas|que opinas');

  function needsAnswer(text) {
    const t = String(text || '').trim();
    if (t.length < 4) return false;
    if (/[?¿]/.test(t)) return true;
    return INTERROGATIVE.test(t) || REQUEST.test(t) || LEADING_UNACCENTED.test(t) || CLOSER.test(t);
  }

  // Tag questions ("…, ¿cierto?", "¿ya?", "¿sí?") are a speaking habit, not a
  // request: an interviewer explaining the process ends half her sentences
  // with them. True when the only question signal is such a tag.
  const TAG = /[¿]?\s*(?<![\p{L}])(?:cierto|ya|s[ií]|verdad|ok|okay|vale|no|me sigues|de acuerdo)(?![\p{L}])\s*\?/giu;
  const BARE_TAG = /(?<![\p{L}])(?:cierto|verdad)(?![\p{L}])/giu;
  function isOnlyTagQuestion(text) {
    const t = String(text || '');
    if (!needsAnswer(t)) return false;
    const stripped = t.replace(TAG, ' ').replace(BARE_TAG, ' ');
    return stripped !== t && !needsAnswer(stripped);
  }

  // Stricter test for listing questions afterwards: needsAnswer() fires on any
  // "cómo"/"puedes" ("te comento cómo vamos a avanzar"), which is fine for a
  // live suggestion but clutters a list. Here an accented interrogative only
  // counts when it opens a sentence, and "puedes/podrías" need a "?".
  const LIST_REQUEST = word([
    'cuéntame', 'cuentame', 'cuénteme', 'cuenteme', 'cuéntanos', 'cuentanos',
    'háblame', 'hablame', 'hábleme', 'hableme', 'háblanos', 'hablanos',
    'explícame', 'explicame', 'explíqueme', 'expliqueme', 'descríbeme', 'describeme', 'descríbenos',
    'coméntame', 'comentame', 'coménteme', 'platícame', 'platicame', 'dime', 'díganos', 'digame', 'dígame',
    'detállame', 'detallame', 'da un ejemplo', 'dame un ejemplo', 'deme un ejemplo',
    'me gustaría saber', 'me gustaria saber', 'me gustaría que', 'me gustaria que', 'quisiera saber', 'quiero saber',
    'nos gustaría saber', 'no sé si', 'no se si', 'te consulto', 'le consulto',
  ].join('|'));
  const SENTENCE_INTERROGATIVE = /^(?:(?:y|o|e|entonces|bueno|super|súper|ya|ok|okay|vale)[\s,]+)*(?:qué|cómo|cuál|cuáles|cuándo|dónde|quién|quiénes|cuánto|cuánta|cuántos|cuántas|por qué|para qué)(?![\p{L}])/iu;
  function isAskedQuestion(text) {
    const t = String(text || '').trim();
    if (t.length < 4) return false;
    if (/[?¿]/.test(t) || LIST_REQUEST.test(t) || LEADING_UNACCENTED.test(t)) return true;
    return t.split(/[.!;:]\s*/).some((s) => SENTENCE_INTERROGATIVE.test(s.trim()));
  }

  // A finished chunk that clearly ends a question: answer right away instead
  // of waiting for Deepgram's end-of-utterance silence.
  function isClearQuestionEnd(text) {
    return /\?\s*$/.test(String(text || ''));
  }

  // Lowercase, no accents, words only ("Mm-hmm." -> ["mm", "hmm"]).
  function words(text) {
    return String(text || '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
  }

  // Acknowledgements the other side says while you talk ("Mm-hmm", "Claro",
  // "Súper", "Okay"). They need no answer and must not replace the one on
  // screen. Accents are already stripped by words().
  const FILLER = new Set([
    'mm', 'mmm', 'mmmm', 'hmm', 'hm', 'mhm', 'mmhmm', 'uhm', 'um', 'uh', 'ah', 'eh', 'em', 'oh', 'aha', 'aja', 'ajam',
    'ok', 'okay', 'okey', 'vale', 'ya', 'si', 'claro', 'super', 'perfecto', 'exacto', 'exactamente', 'bien', 'muy',
    'bueno', 'genial', 'entiendo', 'entendido', 'correcto', 'buenisimo', 'buenisima', 'listo', 'dale', 'gracias',
    'muchas', 'excelente', 'interesante', 'de', 'acuerdo', 'yes', 'yeah', 'right', 'sure', 'cierto', 'obvio',
    'efectivamente', 'maravilloso', 'pues', 'okis', 'sale', 'y', 'eso', 'no', 'hay', 'problema',
    'oye', 'oiga', 'mira', 'ahi', 'te', 'preocupes', 'preocupe', 'completamente', 'totalmente',
    'see', 'aye', 'alright', 'all',
  ]);
  // A name said mid-phrase ("Oye, Mauricio, sí, completamente") is the person
  // being addressed, not content: a capitalised word after a comma or space
  // (not after ".", where capitals start a new sentence: "Exacto. Plataforma.").
  function addressedNames(text) {
    const s = String(text || '');
    const out = new Set();
    for (const m of s.matchAll(/\p{Lu}\p{Ll}+/gu)) {
      const before = s.slice(0, m.index).trimEnd();
      if (before && !/[.!?¿¡]$/.test(before)) out.add(words(m[0])[0]);
    }
    return out;
  }
  function isBackchannel(text) {
    const w = words(text);
    if (!w.length) return true;
    if (w.length > 8) return false;
    const names = addressedNames(text);
    const unknown = w.filter((x) => !FILLER.has(x));
    return unknown.length === 0 || (unknown.length === 1 && names.has(unknown[0]));
  }

  // Two suggested answers that say mostly the same thing (the interviewer kept
  // talking about the same question, or the model repeated itself).
  function answerWords(text) {
    return new Set(words(text).filter((x) => x.length >= 4));
  }
  function isRepeatedAnswer(text, previous) {
    const own = answerWords(text);
    if (own.size < 6) return false;
    return (previous || []).some((p) => {
      const other = answerWords(p);
      if (other.size < 6) return false;
      let hits = 0;
      for (const x of own) if (other.has(x)) hits++;
      return hits / Math.min(own.size, other.size) >= 0.7;
    });
  }

  // The microphone picks up the interviewer through the speakers: a "me"
  // phrase whose words mostly appear in what the interviewer just said is that
  // echo, not a question of yours.
  function isEcho(mine, theirs) {
    const own = words(mine).filter((x) => x.length >= 3);
    if (own.length < 3) return false;
    const heard = new Set(words(theirs));
    if (!heard.size) return false;
    const hits = own.filter((x) => heard.has(x)).length;
    return hits / own.length >= 0.7;
  }

  // Model output cleanup: "• • **Situación:**" (the STAR rule and personal
  // instructions both asked for a bullet) -> "• **Situación:**", and no blank
  // lines between bullets.
  function tidyAnswer(text) {
    return String(text || '')
      .replace(/^[ \t]*(?:[•●▪][ \t]*)+(?:[*-][ \t]+)?/gm, '• ')
      .replace(/^[ \t]*[*-][ \t]+(?:[•●▪][ \t]*)+/gm, '• ')
      .replace(/\n[ \t]*\n(?=[ \t]*•)/g, '\n')
      .trim();
  }

  // Speech-to-text sometimes gets stuck and emits the same few words over and
  // over ("de todas estas ideas, de todas estas ideas, …" dozens of times).
  // A run of 1-12 words repeated 3+ times in a row is cut down to one copy.
  // Two in a row is left alone: people do say things twice.
  const MAX_LOOP_WORDS = 12;
  const MIN_LOOP_REPEATS = 3;
  function collapseRepeats(text) {
    const s = String(text || '');
    const tokens = s.split(/\s+/).filter(Boolean);
    if (tokens.length < MIN_LOOP_REPEATS) return s;
    const key = tokens.map((t) => words(t).join(' '));
    const out = [];
    let i = 0;
    while (i < tokens.length) {
      let skipTo = -1;
      for (let n = 1; n <= MAX_LOOP_WORDS && i + n * MIN_LOOP_REPEATS <= tokens.length; n++) {
        if (!key.slice(i, i + n).some(Boolean)) continue;
        let reps = 1;
        while (i + (reps + 1) * n <= tokens.length) {
          let same = true;
          for (let k = 0; k < n; k++) if (key[i + k] !== key[i + reps * n + k]) { same = false; break; }
          if (!same) break;
          reps++;
        }
        if (reps >= MIN_LOOP_REPEATS) { skipTo = i + reps * n; out.push(...tokens.slice(i, i + n)); break; }
      }
      if (skipTo >= 0) i = skipTo;
      else out.push(tokens[i++]);
    }
    return out.length === tokens.length ? s : out.join(' ').replace(/[,;]\s*$/, '');
  }

  // Questions asked by the other side in a saved transcripcion.md, with the
  // date and time of each one. Lines look like "**[15:32:27] Entrevistador:** …";
  // the date comes from "- Inicio: 2026-11-25 15:16:02" and rolls over at
  // midnight. Your own lines ("Yo") are left out: the microphone also picks up
  // the interviewer's voice, so they'd repeat the same questions.
  function extractQuestions(md) {
    const text = String(md || '').replace(/\r\n/g, '\n');
    const start = /^- Inicio:\s*(\d{4})-(\d\d)-(\d\d)/m.exec(text);
    let day = start ? new Date(Date.UTC(+start[1], +start[2] - 1, +start[3])) : null;
    const body = text.split(/^## (?:Respuestas sugeridas|Notas en vivo)\s*$/m)[0];
    const out = [];
    let prev = '';
    for (const line of body.split('\n')) {
      const m = /^\*\*\[(\d\d):(\d\d):(\d\d)\] ([^:*]+):\*\*\s*(.*)$/.exec(line.trim());
      if (!m) continue;
      const time = `${m[1]}:${m[2]}:${m[3]}`;
      if (day && prev && time < prev) day = new Date(day.getTime() + 86400000);
      prev = time;
      const who = m[4].trim();
      const said = m[5].trim();
      if (who === 'Yo' || !isAskedQuestion(said) || isBackchannel(said)) continue;
      out.push({ date: day ? day.toISOString().slice(0, 10) : '', time, who, text: said });
    }
    return out;
  }

  function technicalText(text) {
    return text.replace(/\bdatadoc\b/gi,'Datadog')
      .replace(/\b(?:con[ií]a|con io|io) (generativa|tradicional)\b/gi,(_,kind)=>'con IA '+kind)
      .replace(/\brap\b/gi,m=>/vectoriz|embedding|agentes|llm/i.test(text)?'RAG':m)
      .replace(/\b(?:DCP|estrategias de Cuba)\b/gi,m=>m+' [término dudoso, pedir aclaración]');
  }
  function interviewTurn(turns) {
    const last = turns.at(-1);
    if (!last) return '';
    let q = technicalText(last.text.trim());
    const previous = turns.at(-2);
    const unfinished = /(?:has trabajado|tienes experiencia (?:con|en)|puedes explicar|cuanto tiempo llevas con|cómo resolverías|cómo harías para)[?.,… ]*$/i;
    if (previous?.who === 'them' && last.time - previous.time < 20000 && unfinished.test(previous.text)) {
      q = previous.text.replace(/[?.,… ]+$/, '') + ' ' + q;
    }
    if (unfinished.test(q) || isBackchannel(q) || isOnlyTagQuestion(q)) return '';
    if (/^(?:hola[,. ]*)?¿?(?:me escuchas|se escucha bien|cómo estás|qué tal|can you hear me)[?!. ]*$/i.test(q)) return '';
    if (/¿?qué (?:estamos buscando|buscamos|están buscando ellos)\?\s*(?:pues |una? )/i.test(q) && !/\?.+\?/.test(q)) return '';
    if (/^(?:te (?:cuento|comento|explico)|vamos a ver|te voy a comentar)\b/i.test(q) && !q.includes('?')) return '';
    return needsAnswer(q) || /^(?:ok[,. ]*)?con IA (?:tradicional|generativa)/i.test(q) || /^(?:y con |y en |diseña |implementa |resuelve |tell me |describe |explain |how |what |can you )/i.test(q) ||
      /\b(?:cuanto|cuantos|cuanta|cuantas|cuando) (?:de|tiempo|lleva|años|experiencia)/i.test(q) ? q : '';
  }

  function latency(rows) {
    const result = {};
    for (const provider of new Set(rows.map(r => r.provider))) {
      const group = rows.filter(r => r.provider === provider);
      const stats = { total: group.length, errors: group.filter(r => r.status === 'error').length,
        cancelled: group.filter(r => r.status === 'cancelled').length };
      for (const field of ['stt','request','first','sentence','end']) {
        const values = group.filter(r => r.status === 'end').map(r => r[field]).filter(Number.isFinite).sort((a,b) => a-b);
        const p = n => values[Math.ceil(values.length*n)-1] ?? null;
        stats[field] = { n:values.length, p50:p(.5), p95:p(.95) };
      }
      result[provider] = stats;
    }
    return result;
  }

  function observe(row, text, now, final) {
    if (!text || /^[—\s.-]*$/.test(text)) return;
    row.first ??= now;
    if (final || /[.!?](?:\s|$)|\n/.test(text)) row.sentence ??= now;
  }

  function followUp(text) {
    if (/rag|vectoriz|embedding/i.test(text)) return '¿Cómo separarías un error de recuperación de uno de generación?';
    if (/pipeline|despliegue|ci\/cd/i.test(text)) return '¿Qué señal te haría revertir el despliegue?';
    if (/latencia|caché|cache/i.test(text)) return '¿Con qué métrica comprobarías la mejora?';
    if (/arquitectura|microservicio/i.test(text)) return '¿Qué alternativa descartaste y por qué?';
    return '';
  }

  function review(md, suggestions) {
    if (!/^# Entrevista/m.test(md)) return '';
    const answers=String(suggestions||'').split(/^### /m).slice(1).map(s=>{
      const [,time,question,body]=s.match(/\[(\d\d:\d\d:\d\d)\].*?\n\s*> ([^\n]+)\n+([\s\S]*)/)||[];
      return {time,question,body};
    });
    const samples=[];
    let current;
    for (const [,time,who,text] of md.matchAll(/^\*\*\[(\d\d:\d\d:\d\d)\] ([^:]+):\*\* (.+)$/gm)) {
      if (who==='Yo') {
        if (current && !isBackchannel(text)) current.spoken.push(text);
      } else if (!isBackchannel(text)) {
        current=null;
        if (!interviewTurn([{text}])) continue;
        current={time,text,spoken:[],suggested:answers.find(a=>a.time===time || a.question===text)?.body};
        samples.push(current);
      }
    }
    return samples.filter(s=>s.spoken.length).map(s=>{
      const spoken=s.spoken.join(' ');
      const duration=/cu[aá]nt|desde cu[aá]ndo/i.test(s.text);
      const date=spoken.match(/(?:desde (?:\w+ de )?(?:19|20)\d\d|(?:\d+|un|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez) años?)/i);
      const technical=/arquitectura|técnic|cómo|diseñ/i.test(s.text);
      const advice=duration?'Abre con el periodo confirmado para que se entienda la duración.':
        technical?'Justifica la decisión y explica cómo comprobarías el resultado.':'Haz visible tu aporte con un ejemplo y un resultado comprobable.';
      const draft=duration?(date?date[0]:'[periodo confirmado]')+'. En ese tiempo trabajé en [ejemplo relacionado].':
        technical?'Elegiría [opción] porque [restricción]. Lo validaría con [métrica].':
        'Mi aporte fue [acción concreta]. El resultado fue [evidencia comprobable].';
      const score=Number(duration&&!date)*3+Number(!s.suggested)+Number(spoken.length>450);
      return {score,body:['### '+s.time+' · '+s.text,'Dijiste «'+spoken.slice(0,450)+'»',
        'Sugerencia registrada · '+(s.suggested?.trim().slice(0,300)||'Sin coincidencia'),
        advice,'Guion para completar · '+draft].join('\n\n')};
    }).sort((a,b)=>b.score-a.score).slice(0,3).map(x=>x.body).join('\n\n');
  }

  return { followUp, review, technicalText, interviewTurn, latency, observe, needsAnswer, isOnlyTagQuestion, isAskedQuestion, isClearQuestionEnd, isBackchannel, isRepeatedAnswer, isEcho, tidyAnswer, collapseRepeats, extractQuestions };
});
