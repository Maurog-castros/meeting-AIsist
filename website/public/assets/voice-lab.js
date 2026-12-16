// Optional pre-call lab. Never contacts the speech gateway or persists a voiceprint.
(() => {
  const modal=document.querySelector('#voice-lab');
  const open=document.querySelector('#open-voice');
  const record=modal.querySelector('#record-voice');
  const keep=modal.querySelector('#keep-voice');
  const status=modal.querySelector('output');
  const progress=modal.querySelector('progress');
  const player=document.createElement('audio');
  player.controls=true;
  player.hidden=true;
  modal.insertBefore(player,record);
  let job=0, timer, stream, recorder, context, clip;
  function stop() {
    clearInterval(timer);
    if(recorder?.state==='recording') recorder.stop();
    stream?.getTracks().forEach(t=>t.stop());
    context?.close().catch(()=>{});
    context=recorder=stream=null;
  }
  function erase() {
    job++;
    stop();
    if(clip) URL.revokeObjectURL(clip);
    clip=null;
    player.pause();
    player.removeAttribute('src');
    player.load();
    player.hidden=true;
    keep.disabled=true;
    record.disabled=false;
    progress.value=0;
    status.textContent='Listo para comenzar';
    open.textContent='Probar muestra de voz';
  }
  record.onclick=async()=>{
    erase();
    const id=job;
    record.disabled=true;
    try {
      context=new AudioContext();
      await context.resume();
      if(id!==job)return;
      const input=await navigator.mediaDevices.getUserMedia({audio:true});
      if(id!==job){input.getTracks().forEach(t=>t.stop());return;}
      stream=input;
      const analyser=context.createAnalyser();
      context.createMediaStreamSource(input).connect(analyser);
      const frame=new Float32Array(analyser.fftSize);
      recorder=new MediaRecorder(input);
      const chunks=[];
      let useful=0, ticks=0;
      recorder.ondataavailable=e=>{if(id===job && e.data.size) chunks.push(e.data);};
      recorder.onerror=()=>{if(id===job){erase();status.textContent='No se pudo grabar. Reintenta.';}};
      recorder.onstop=()=>{
        if(id!==job)return;
        stop();
        record.disabled=false;
        if(useful<300 || !chunks.length){status.textContent='Señal insuficiente. Repite en un entorno tranquilo.';return;}
        clip=URL.createObjectURL(new Blob(chunks,{type:chunks[0].type}));
        player.src=clip;
        player.hidden=false;
        keep.disabled=false;
        status.textContent='30 segundos con señal. Escucha la muestra antes de conservarla.';
      };
      recorder.start();
      timer=setInterval(()=>{
        analyser.getFloatTimeDomainData(frame);
        const rms=Math.sqrt(frame.reduce((s,x)=>s+x*x,0)/frame.length);
        if(rms>.008 && rms<.9) useful++;
        progress.value=useful/10;
        if(++ticks%10===0) status.textContent=Math.floor(useful/10)+' de 30 segundos con señal';
        if(useful>=300 || ticks>=600) stop();
      },100);
    } catch {
      if(id===job){erase();status.textContent='Revisa el permiso de micrófono y la compatibilidad del navegador.';}
    }
  };
  open.onclick=()=>modal.showModal();
  keep.onclick=()=>{player.pause();open.textContent='Revisar o borrar muestra';modal.close();};
  modal.querySelector('#erase-voice').onclick=()=>{erase();modal.close();};
  modal.oncancel=erase;
  for(const id of ['btn-connect','text-only'])document.getElementById(id).addEventListener('click',erase);
  window.addEventListener('pagehide',erase);
  document.addEventListener('visibilitychange',()=>{if(document.hidden && modal.open)erase();});
})();
