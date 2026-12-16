'use strict';
// node --env-file=.env scripts/interview-benchmark.js
// Synthetic data only. Prices optional, USD per million input/output tokens.
const llm = require('../src/llm');
const {latency} = require('../src/renderer/question');
const tests = [
  ['duración','¿Desde cuándo usas Python?',/2020/],
  ['ubicación','¿Dónde vives?',/santiago/i],
  ['técnica','¿Cómo verificarías una API con errores 500?',/logs|trazas|registros/i]
];
async function run() {
  const base=(process.env.IAMIKO_BASE_URL||'https://ia.iamiko.cl/vscode/v1').replace(/\/+$/,'');
  const models=[...new Set([process.env.CHAT_MODEL||'auto-vscode',...(await llm.probe()).models||[]])].slice(0,2);
  const rates=JSON.parse(process.env.INTERVIEW_USD_PER_MILLION||'{}');
  const rows=[];
  for(const [type,question,check] of tests) for(const provider of models) {
    const start=Date.now(), row={type,provider,status:'error'};
    rows.push(row);
    try {
      const system=llm.interviewPrompt(question,{cv:'Vivo en Santiago. Uso Python desde 2020.'});
      const r=await fetch(base+'/chat/completions',{method:'POST',signal:AbortSignal.timeout(15000),
        headers:{'X-Iamiko-Token':process.env.IAMIKO_TOKEN,'Content-Type':'application/json'},
        body:JSON.stringify({model:provider,messages:[{role:'system',content:system},{role:'user',content:question}],temperature:0.3,max_tokens:350,stream:false})});
      if (!r.ok) {row.http=r.status;continue;}
      const {model,choices,usage}=await r.json();
      const text=choices?.[0]?.message?.content;
      if (!text?.trim()) continue;
      const rate=rates[model]||rates[provider];
      Object.assign(row,{status:'end',end:Date.now()-start,model,match:check.test(text),
        tokens:usage?.total_tokens??null,usd:usage?.cost??(rate&&usage?
          (usage.prompt_tokens*rate[0]+usage.completion_tokens*rate[1])/1e6:null)});
    } catch (e) {row.error=e.name;}
  }
  console.log(JSON.stringify(rows));
  for(const [name,r] of Object.entries(latency(rows))) console.log(name,r.end,'fallos',r.errors);
}
run();
