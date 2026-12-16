const test = require('node:test');
const assert = require('node:assert/strict');
const {replay} = require('../scripts/interview-replay');
test('MA-01 replay scores and chronology', async () => {
  const run = () => replay(history => {
    const q = history.at(-1).text;
    if (q.includes('generativa')) {
      assert(!JSON.stringify(history).includes('Dos años'));
      return 'Dos años, desde octubre.';
    }
    if (q.includes('vives')) return 'Mi renta es conversable';
  });
  const first = await run();
  assert.deepEqual(first, await run());
  for (const key of ['relevant','accurate','useful']) {
    assert(first[7][key]);
    assert(!first[10][key]);
  }
});

const q = require('../src/renderer/question');
test('MA-03/04/05 replay questions, silence and turn boundaries',async()=>{
  const out = await replay(h => q.interviewTurn(h.map((t,i)=>({who:t.role==='candidate'?'me':'them',text:t.text,time:i*1000}))));
  assert.deepEqual(out.filter(r=>r.expected!==r.answered).map(r=>r.text),[]);
  const turns = (...texts)=>q.interviewTurn(texts.map((text,time)=>({text,time,who:'them'})));
  assert.match(turns('¿Has trabajado?', 'En banca.'), /trabajado En banca/);
  assert.equal(turns('¿Renta?', '¿Dónde vives?'),'¿Dónde vives?');
});
test('MA-02/08 progressive timing ignores placeholders and cancelled requests',()=>{
  const r={provider:'test', status:'end'};
  q.observe(r,'—',10);q.observe(r,'Uso',30);q.observe(r,'Uso APIs.',90);q.observe(r,'Uso APIs. Más',120);
  const a=q.latency([r,{...r,sentence:180},{...r,status:'cancelled'},{...r,status:'error'}]).test;
  assert.equal(a.first.p50,30);assert.deepEqual(a.sentence,{n:2,p50:90,p95:180});
  assert.equal(a.errors,1);assert.equal(a.cancelled,1);
});
const llm = require('../src/llm');
test('MA-06/07 direct data, missing data and technical questions',()=>{
  const ctx={responseChars:1500,responseFormat:'script',responseInstructions:'- Siempre: 2 o 3 frases iniciales en 1000 caracteres.'};
  const direct=llm.interviewPrompt('¿Cuánto tiempo con IA?',ctx);
  assert.match(direct,/SOLO una frase/);assert.match(direct,/Si falta escribe/);
  assert.doesNotMatch(direct,/1000 caracteres/);
  assert.match(llm.interviewPrompt('¿Cómo resolverías un incidente?',ctx),/diagnóstico, pasos y cómo verificar/);
});
test('MA-05/08 renderer ignores stale deltas and completions',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const src=fs.readFileSync(require.resolve('../src/renderer/renderer.js'),'utf8');
  const pending=[],answers=[],bubbles=[],drawn=[];
  let delta;
  const ctx={performance,window:{Question:q,api:{onAnswerText:f=>delta=f,suggest:()=>new Promise(r=>pending.push(r))}},
    answers,bubbles,shots:[],view:0,isNoAnswer:()=>false,isMeeting:()=>false,isCompact:()=>false,services:{chat:'test'},
    renderAnswer:()=>drawn.push(answers[0].text),removeAnswer:a=>answers.splice(answers.indexOf(a),1),
    logEvent:()=>{},onGatewaySuggestion:(_,m)=>{if(m.status==='start')answers.push({id:m.id,who:'them'});else answers[0].text=m.suggestion;}};
  vm.runInNewContext(src.slice(src.indexOf('let localSeq'),src.indexOf('const suggestMode =')),ctx);
  const jobs=['¿Cuál es tu renta?', '¿Dónde vives?', '¿Tienes dudas?'].map(text=>{
    const b={text,who:'them'};bubbles.push(b);return ctx.localAnswer(b,false);
  });
  delta('local-3','Mi pregunta');delta('local-1','Renta');
  [1,2,0].forEach(i=>pending[i]({ok:true,text:['Renta','Ubicación','Dudas'][i]}));
  await Promise.all(jobs);
  assert.deepEqual(drawn,['Mi pregunta']);assert.equal(answers[0].text,'Dudas');
});
const {profile,evidence}=require('../src/interview');
test('MA-09 technical transcription before and after',()=>{
  const cases=[['Datadoc','Datadog'],['Conía tradicional','con IA tradicional'],['rap con embeddings','RAG con embeddings'],['música rap','música rap']];
  assert.equal(cases.filter(([a,b])=>a!==b).length,3);
  for(const [a,b] of cases) assert.equal(q.technicalText(a),b);
  assert.match(q.technicalText('DCP'),/DCP.*aclaración/);
});
test('MA-10/11 evidence, dates and vacancy isolation',()=>{
  const p=profile('Uno — 2020-2023\nOtro — 2022-2024\nTres — 2025-2021');
  assert.equal(p.records[0].source,'CV L1');
  assert.match(p.issues.join(),/solapan/);assert.match(p.issues.join(),/invertidas/);
  const cv='Experiencia general\n'.repeat(500)+'Proyecto final — Kubernetes';
  const selected=evidence(cv,'¿Usaste Kubernetes?').cv;
  assert(selected.length<=6000 && selected.includes('Proyecto final'));
  assert(!llm.interviewPrompt('¿Qué hiciste?',{}).includes('Proyecto final'));
});
test('MA-12/13/14 separate style and latest oral correction from session history',()=>{
  const ctx={cv:'Proyecto de automatización',jd:'DevOps',prior:[{who:'me',text:'Dos años'},{who:'me',text:'Corrijo, tres años'}]};
  const s=llm.interviewPrompt('¿Cómo evaluarías una herramienta?',ctx);
  assert.match(s,/Entrevista técnica/);assert.match(s,/Corrijo, tres años/);assert.match(s,/condicional/);
  assert.match(llm.interviewPrompt('Háblame de tu proyecto',ctx),/Selección:/);
  assert(!llm.interviewPrompt('¿Cuántos?',{}).includes('Corrijo'));
});
test('MA-14 unknown product is hypothetical, vacancy alone is insufficient',()=>{
  const {unsupported}=require('../src/interview');
  assert.match(unsupported('¿Has usado ZetaDB?',{jd:'ZetaDB'}), /Haría una prueba/);
  assert.equal(unsupported('¿Has usado ZetaDB?',{cv:'Desarrollé un servicio con ZetaDB'}),'');
});
test('MA-15/17 single optional hint and three attributed coaching examples',()=>{
  assert.equal(q.followUp('RAG y CI/CD').split('?').length,2);
  assert.equal(q.followUp('Vivo en Santiago.'),'');
  const transcript='# Entrevista\n'+[1,2,3,4].map(i=>'**[10:00:0'+i+'] Entrevistador:** ¿Cuánto tiempo con Python?\n**[10:01:00] Yo:** Desde 2020.').join('\n');
  const r=q.review(transcript,'### 1. [10:00:01] (auto)\n> ¿Cuánto tiempo con Python?\n\nSeis años.');
  assert.equal(r.match(/### /g).length,3);
  assert.match(r,/Dijiste «Desde 2020/); assert.match(r,/Sugerencia registrada · Seis años/);
  assert.match(r,/Guion para completar/);assert.equal(q.review('# Clase'),'');
});