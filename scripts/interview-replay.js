'use strict';
// Anonymized, shortened exchanges. The responder only sees the conversation so far.
const cases = [
  ['Estamos creando un centro de excelencia de IA.'],
  ['¿Qué buscamos? Una persona para liderar el equipo.'],
  ['El equipo tendrá cinco personas.'],
  ['Perfecto, muchas gracias.'],
  ['¿Me escuchas?'],
  ['¿Has trabajado?'],
  ['En sectores financieros, por ejemplo banca.', /seguros/i, /seguros/i, /banca/i, 'Trabajé en seguros, no directamente en banca.'],
  ['¿Cuánto tiempo llevas con IA generativa?', /año/i, /dos años/i, /desde/i, 'Dos años, desde octubre.'],
  ['¿Y con Python?', /python/i, /2020/, /api/i, 'Uso Python desde 2020 para desarrollar APIs.'],
  ['¿Cuál es tu pretensión de renta?', /renta/i, /conversable/i, /mensual/i, 'Mi renta mensual es conversable.'],
  ['¿Dónde vives?', /vivo/i, /santiago/i, /^(?!.*renta)/i, 'Vivo en Santiago.'],
  ['¿Cómo evaluarías un sistema RAG?', /recuper/i, /fidelidad/i, /fuente/i, 'Mediría recuperación y fidelidad frente a las fuentes.'],
  ['Cuéntame sobre un proyecto que lideraste.', /lider/i, /equipo/i, /entrega/i, 'Lideré un equipo y coordiné la entrega.'],
  ['¿Tienes alguna duda?', /\?/, /equipo/i, /prioridad/i, '¿Qué prioridad tiene el equipo?'],
  ['Eso sería todo, hasta pronto.']
];
async function replay(respond) {
  const history = [], results = [];
  for (const [text, topic, fact, useful, spoken] of cases) {
    history.push({role:'interviewer', text});
    const answer = (await respond(structuredClone(history))) || '';
    const scores = [topic, fact, useful].map(rule => rule ? rule.test(answer) : !answer);
    results.push({text, expected:!!topic, answered:!!answer, relevant:scores[0], accurate:scores[1], useful:scores[2]});
    if (spoken) history.push({role:'candidate', text:spoken});
  }
  return results;
}
module.exports = {replay};
if (require.main === module) {
  const responder = require(require('node:path').resolve(process.argv[2]));
  replay(responder).then(console.table);
}
