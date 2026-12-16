// Run with Electron. Isolated renderer, fake IPC, no microphone or user data.
const {app,BrowserWindow}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'meeting-smoke-'));
app.setPath('userData',tmp);
const preload=path.join(tmp,'mock.js');
fs.writeFileSync(preload,`
window.api=new Proxy({platform:'win32',historyRead:async()=>({
 ok:true,info:{title:'Caso',mode:'interview',files:['transcripcion.md']},
 files:{'transcripcion.md':'# Entrevista\\n**[12:00:00] Entrevistador:** ¿Cómo trabajas?\\n**[12:01:00] Yo:** Con pruebas.'}
})},{get:(a,k)=>a[k]||(()=>Promise.resolve({}))});
`);
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:960,height:620,webPreferences:{preload,contextIsolation:false,nodeIntegration:false}});
  const errors=[];
  win.webContents.on('console-message',(_,details)=>{if(details.level==='error') errors.push(details.message);});
  await win.loadFile(path.resolve(__dirname,'../src/renderer/index.html'));
  const result=await win.webContents.executeJavaScript(`(async()=>{
    onGatewaySuggestion('them',{id:'mock',status:'start',transcript:'¿Cómo evaluarías RAG?'});
    onGatewaySuggestion('them',{id:'mock',status:'delta',delta:'Evaluaría RAG.'});
    const streamed=el('ans').textContent.includes('RAG') && el('followUp').hidden;
    onGatewaySuggestion('them',{id:'mock',status:'end',suggestion:'Evaluaría RAG.'});
    const visible=!el('followUp').hidden && el('followUpText').textContent.includes('recuperación');
    await selectHistory('mock');
    const tab=[...el('histTabs').children].find(t=>t.textContent==='Para practicar');
    tab?.click();
    return [streamed,visible,!!tab,document.body.textContent.includes('Con pruebas.')];
  })()`);
  console.log(result,errors);
  app.exit(result.every(Boolean)&&!errors.length?0:1);
}).catch(e=>{console.error(e.message);app.exit(1);});
