(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const csrf = $('meta[name="csrf"]')?.content || '';
  const root = document.documentElement;

  // ---------- toast ----------
  let toastTimer;
  function toast(msg, isErr = false) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.toggle('err', isErr);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- api ----------
  async function api(action, body, isForm = false) {
    const res = await fetch('/api.php?action=' + encodeURIComponent(action), {
      method: 'POST',
      credentials: 'same-origin',
      headers: isForm ? { 'X-CSRF-Token': csrf } : { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
      body: isForm ? body : JSON.stringify(body || {}),
    });
    let data = {};
    try { data = await res.json(); } catch (_) { /* non-JSON */ }
    if (!res.ok || !data.ok) throw new Error(data.error || 'Error ' + res.status);
    return data;
  }

  // ---------- sidebar ----------
  $$('[data-sidebar-toggle]').forEach((b) => b.addEventListener('click', () => {
    if (window.matchMedia('(max-width: 900px)').matches) {
      root.classList.toggle('sb-open');
    } else {
      root.classList.toggle('sb-collapsed');
      localStorage.setItem('sidebar', root.classList.contains('sb-collapsed') ? 'collapsed' : 'open');
    }
  }));

  // ---------- menus ----------
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-menu]');
    $$('.menu.open').forEach((m) => { if (!trigger || m !== trigger.nextElementSibling) m.classList.remove('open'); });
    if (trigger) trigger.nextElementSibling?.classList.toggle('open');
  });

  // ---------- modals ----------
  function openModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.hidden = false;
    setTimeout(() => $('input:not([type=radio]), select, textarea', m)?.focus(), 30);
  }
  function closeModals() { $$('.modal').forEach((m) => { m.hidden = true; }); }
  $$('[data-open]').forEach((b) => b.addEventListener('click', () => openModal(b.dataset.open)));
  document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeModals(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModals(); $$('.menu.open').forEach((m) => m.classList.remove('open')); root.classList.remove('sb-open'); }
  });

  // ---------- create session ----------
  const form = $('[data-create-form]');
  // Meeting / class: a name and context instead of company, role and CV.
  const KIND_TEXT = {
    meeting: { company: 'Nombre de la reunión *', companyPh: 'Ej: Reunión semanal del equipo', notes: 'Contexto de las conversaciones', notesPh: 'Quiénes participan, proyecto, temas recurrentes…' },
    class: { company: 'Curso o materia *', companyPh: 'Ej: Cálculo II', notes: 'Contexto de la clase', notesPh: 'Profesor, unidad, fechas de prueba…' },
    other: { company: 'Empresa *', companyPh: 'Ej: HL.cl', notes: 'Contexto adicional', notesPh: 'Descripción del cargo, puntos a destacar…' },
  };
  function applyKind() {
    if (!form) return;
    const kind = form.kind.value;
    const t = KIND_TEXT[kind] || KIND_TEXT.other;
    $$('[data-kind-only]', form).forEach((el) => {
      const on = el.dataset.kindOnly.split(' ').includes(kind);
      el.hidden = !on;
      $$('input, select, textarea', el).forEach((i) => { i.disabled = !on; });
    });
    $('[data-kind-label="company"]', form).textContent = t.company;
    form.company.placeholder = t.companyPh;
    $('[data-kind-label="notes"]', form).textContent = t.notes;
    form.notes.placeholder = t.notesPh;
  }
  form?.addEventListener('change', (e) => { if (e.target.name === 'kind') applyKind(); });
  applyKind();
  let step=1, submitting=false, nextAt=0;
  const wizard = matchMedia('(max-width:760px), (pointer:coarse)');
  if (form) {
    const options=$('#wizard-options'), submit=$('button[type=submit]',form);
    const language=form.language.closest('label'), owner=language.parentElement;
    const fields=[...form.children].filter(el=>!el.matches('.modal-head,.modal-foot,#wizard-options'));
    function changeStep(n) {
      step=n;
      const second=wizard.matches && step===2;
      if(second) options.prepend(language);
      else owner.prepend(language);
      for(const el of fields) el.hidden=second;
      if(!second) applyKind();
      options.hidden=$('#step-back').hidden=!second;
      $('#step-label').textContent=wizard.matches ? '· '+n+' de 2' : '';
      submit.textContent=wizard.matches && !second?'Continuar':'Crear sesión';
      form.scrollTop=0;
    }
    wizard.addEventListener('change',()=>changeStep(1));
    $('#step-back').onclick=()=>changeStep(1);
    form.closest('.modal').addEventListener('click',e=>{
      if(e.target.closest('[data-close]')) {
        form.reset();
        $('#match-results').replaceChildren();
        changeStep(1);
      }
    });
    changeStep(1);
    const requirements=$('#requirements'), result=$('#match-results');
    let resume='', version=0;
    const norm=t=>t.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
      .replace(/\bamazon web services\b/g,'aws').replace(/\bgoogle cloud platform\b/g,'gcp')
      .replace(/\bk8s\b/g,'kubernetes').replace(/\s+/g,' ').trim();
    function compare() {
      result.replaceChildren();
      const terms=[...new Set(requirements.value.split(/[,;\n]/).map(norm).filter(Boolean))].slice(0,100);
      if(!terms.length || !resume) {result.textContent='Elige un CV con texto e indica los requisitos.';return;}
      const sentences=resume.split(/\n+/).filter(Boolean).map(s=>[s,norm(s)]);
      let found=0;
      const list=document.createElement('div');
      for(const term of terms) {
        const escaped=term.replace(/[.*+?^$#{}()|[\]\\]/g,'\\$&');
        const pattern=new RegExp('(?:^|[^a-z0-9])'+escaped+'(?=$|[^a-z0-9])');
        const evidence=sentences.find(([,s])=>pattern.test(s))?.[0];
        const item=document.createElement(evidence?'details':'p');
        if(evidence) {
          found++;
          const label=document.createElement('summary');
          label.textContent='✓ '+term;
          item.append(label,document.createTextNode(evidence.slice(0,500)));
        } else item.textContent='Sin evidencia · '+term;
        list.append(item);
      }
      const bar=document.createElement('progress');
      bar.max=terms.length; bar.value=found;
      result.append(Math.round(found*100/terms.length)+' % · '+found+' de '+terms.length+' términos',bar,list);
    }
    async function readCV() {
      const id=form.resume_file_id.value, seq=++version;
      resume=''; compare();
      if(!id) return;
      try {
        const r=await api('resume_text',{id});
        if(seq===version && id===form.resume_file_id.value) {resume=r.text;compare();}
      } catch(err){toast(err.message,true);}
    }
    form.resume_file_id.onchange=readCV;
    requirements.oninput=compare;
    $('#use-notes').onclick=()=>{requirements.value=form.notes.value;compare();};
    form.oninput=()=>{$('#job-summary').textContent=[form.role.value,form.notes.value].filter(Boolean).join(' · ');};
    form.onreset=()=>{version++;resume='';$('#job-summary').textContent='';};
    form.addEventListener('submit',async e=>{
      if(!wizard.matches || step!==1) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      nextAt=Date.now()+500;
      changeStep(2);
      const select=$('#new-model'), prior=select.value;
      select.replaceChildren(new Option('Predeterminado',''));
      try {
        const r=await api('models');
        for(const m of r.models) if(m!==r.default)select.add(new Option(m,m));
        select.value=[...select.options].some(o=>o.value===prior)?prior:'';
        $('#vision-model').textContent='Texto predeterminado · '+r.default+' · Visión · '+(r.vision||'modelo seleccionado');
      } catch {$('#vision-model').textContent='Catálogo no disponible. Se usará el modelo predeterminado.';}
    });
  }
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submitting || Date.now()<nextAt) return;
    submitting=true;
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(form));
      if(wizard.matches) data.prefs={
        model:$('#new-model').value, instructions:$('#new-instructions').value, format:$('#new-format').value,
        tone:$('#new-tone').value, length:$('#new-length').value, auto_answer:$('#new-auto').checked,
        save_transcript:$('#new-save').checked
      };
      const r = await api('create_session', data);
      location.href = '/?view=' + r.kind;
    } catch (err) {
      toast(err.message, true);
      submitting=false;
      btn.disabled = false;
    }
  });

  // ---------- actions ----------
  const confirmMsg = {
    'delete-session': '¿Eliminar esta sesión? No se puede deshacer.',
    'delete-file': '¿Eliminar este archivo? No se puede deshacer.',
    'end-session': '¿Finalizar la sesión en curso?',
  };
  const apiName = {
    'start-session': 'start_session', 'end-session': 'end_session',
    'delete-session': 'delete_session', 'delete-file': 'delete_file',
  };
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const act = el.dataset.action;
    if (act === 'item-done' || act === 'item-delete') {
      // Memory of open items (meeting / class views).
      const li = el.closest('[data-item]');
      try {
        if (act === 'item-delete' && !window.confirm('¿Eliminar este pendiente?')) return;
        await api(act === 'item-done' ? 'set_item_done' : 'delete_item', { id: Number(el.dataset.id), done: !!el.checked });
        li.classList.add('gone');
        setTimeout(() => { li.hidden = true; const c = $('[data-mem-count]'); if (c) c.textContent = $$('[data-item]:not([hidden])').length; }, 250);
        toast(act === 'item-done' ? 'Marcado como hecho' : 'Eliminado');
      } catch (err) { toast(err.message, true); if (act === 'item-done') el.checked = !el.checked; }
      return;
    }
    if (act === 'summarize') {
      el.disabled = true;
      const txt = el.innerHTML;
      el.textContent = 'Generando resumen…';
      try { await api('summarize_session', { id: Number(el.dataset.id) }); location.reload(); }
      catch (err) { toast(err.message, true); el.innerHTML = txt; el.disabled = false; }
      return;
    }
    if (act === 'copy-key') {
      try { await navigator.clipboard.writeText(el.dataset.key); toast('Clave de licencia copiada'); }
      catch (_) { toast('No se pudo copiar', true); }
      return;
    }
    if (!apiName[act]) return;
    if (confirmMsg[act] && !window.confirm(confirmMsg[act])) return;
    el.disabled = true;
    try {
      await api(apiName[act], { id: Number(el.dataset.id) });
      if (el.dataset.redirect) location.href = el.dataset.redirect; else location.reload();
    } catch (err) {
      toast(err.message, true);
      el.disabled = false;
    }
  });

  // ---------- live timers ----------
  const fmt = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h ? `${h}h ${m}m` : m ? `${m}m ${r}s` : `${r}s`;
  };
  const ticks = $$('[data-since]');
  if (ticks.length) {
    const tick = () => ticks.forEach((t) => {
      t.textContent = 'Lleva ' + fmt(Math.max(0, Math.floor(Date.now() / 1000) - Number(t.dataset.since)));
    });
    tick();
    setInterval(tick, 1000);
  }

  // ---------- tabs / search / sort / layout ----------
  const layoutRoot = $('[data-layout-root]');
  let tab = 'all';
  function applyFilters() {
    if (!layoutRoot) return;
    const q = ($('[data-search-input]')?.value || '').trim().toLowerCase();
    let total = 0;
    $$('[data-group-section]', layoutRoot).forEach((sec) => {
      const g = sec.dataset.groupSection;
      sec.hidden = !(tab === 'all' || tab === g);
      let n = 0;
      $$('.s-card', sec).forEach((c) => {
        const show = !q || c.dataset.search.includes(q);
        c.hidden = !show;
        if (show) n++;
      });
      $('[data-group-count]', sec).textContent = n;
      if (!sec.hidden) total += n;
    });
    const cnt = $('[data-count]');
    if (cnt) cnt.textContent = total;
  }
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    $$('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
    applyFilters();
  }));
  $('[data-search-input]')?.addEventListener('input', applyFilters);

  let asc = false;
  $('[data-sort]')?.addEventListener('click', () => {
    asc = !asc;
    $$('.cards').forEach((list) => {
      $$('.s-card', list)
        .sort((a, b) => (asc ? 1 : -1) * (Number(a.dataset.ts) - Number(b.dataset.ts)))
        .forEach((c) => list.appendChild(c));
    });
    toast(asc ? 'Más antiguas primero' : 'Más recientes primero');
  });

  function setLayout(mode) {
    layoutRoot?.classList.toggle('list', mode === 'list');
    $$('[data-layout]').forEach((b) => b.classList.toggle('on', b.dataset.layout === mode));
    localStorage.setItem('layout', mode);
  }
  $$('[data-layout]').forEach((b) => b.addEventListener('click', () => setLayout(b.dataset.layout)));
  if (layoutRoot) setLayout(localStorage.getItem('layout') || 'grid');

  $$('[data-collapse]').forEach((b) => b.addEventListener('click', () => b.closest('.group').classList.toggle('collapsed')));

  // ---------- uploads ----------
  // PDF text is extracted here (pdf.js) so the AI can use the CV as context.
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
  async function pdfText(file, progress=()=>{}) {
    const pdfjs = await import(PDFJS + 'pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= Math.min(doc.numPages, 40); i++) {
      const c = await (await doc.getPage(i)).getTextContent();
      progress(i,doc.numPages);
      pages.push(c.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join(''));
    }
    await doc.destroy();
    return pages.join('\n\n').replace(/[ \t]+\n/g, '\n').trim();
  }

  function reviewPdf(file) {
    const dialog=document.createElement('dialog');
    dialog.className='pdf-review';
    dialog.innerHTML='<h2>Revisar texto del CV</h2><p role="status">Leyendo PDF…</p><progress></progress><label class="field">Revisa las secciones, los empleos, las fechas y las habilidades. Puedes corregir o pegar el texto.<textarea rows="12" maxlength="200000" disabled></textarea></label><small>Se guardarán el archivo original y el texto revisado.</small><div class="modal-foot"><button class="btn">Cancelar</button><button class="btn btn-green" disabled>Confirmar y subir</button></div>';
    document.body.append(dialog);
    const txt=$('textarea',dialog), bar=$('progress',dialog), status=$('p',dialog);
    const [cancel,confirm]=$$('button',dialog);
    return new Promise(resolve=>{
      cancel.onclick=()=>dialog.close();
      confirm.onclick=()=>dialog.close('yes');
      dialog.onclose=()=>{resolve(dialog.returnValue==='yes'?txt.value.trim():null);dialog.remove();};
      txt.oninput=()=>{confirm.disabled=!txt.value.trim();};
      dialog.showModal();
      pdfText(file,(page,count)=>{
        bar.max=Math.min(40,count);bar.value=page;
        status.textContent='Leyendo página '+page+' de '+count;
        if(count>40)bar.dataset.truncated='1';
      }).then(text=>{
        txt.value=text.slice(0,200000);
        status.textContent=!text?'Sin texto legible. Si es un escaneo, pega el contenido.':bar.dataset.truncated||text.length>200000?'Extracción parcial. Revisa el límite de 40 páginas y 200 000 caracteres.':'Texto extraído. Comprueba el orden de las columnas antes de subir.';
      }).catch(()=>{status.textContent='No se pudo abrir el PDF. Si está protegido, usa una copia legible o pega el texto.';})
        .finally(()=>{bar.hidden=true;txt.disabled=false;txt.oninput();});
    });
  }

  async function upload(file, kind) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast('El archivo supera 10 MB', true); return; }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('kind', kind);
    if (kind==='resume' && /\.pdf$/i.test(file.name)) {
      const text=await reviewPdf(file);
      if(!text)return;
      fd.append('text',text);
    } else if (/\.pdf$/i.test(file.name)) {
      try { fd.append('text', await pdfText(file)); }
      catch (err) { console.warn('pdf text', err); toast('No se pudo leer el texto del PDF; se sube igual', true); }
    }
    toast('Subiendo ' + file.name + '…');
    try { await api('upload_file', fd, true); location.reload(); }
    catch (err) { toast(err.message, true); }
  }
  $$('[data-upload]').forEach((inp) => inp.addEventListener('change', () => { const file=inp.files[0]; inp.value=''; upload(file, inp.dataset.upload); }));
  $$('[data-drop]').forEach((zone) => {
    ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('over'); }));
    zone.addEventListener('drop', (e) => upload(e.dataTransfer.files[0], zone.dataset.drop));
  });
})();
