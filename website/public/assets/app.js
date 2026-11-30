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
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(form));
      const r = await api('create_session', data);
      location.href = '/?view=' + r.kind;
    } catch (err) {
      toast(err.message, true);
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
  async function pdfText(file) {
    const pdfjs = await import(PDFJS + 'pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= Math.min(doc.numPages, 40); i++) {
      const c = await (await doc.getPage(i)).getTextContent();
      pages.push(c.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join(''));
    }
    return pages.join('\n\n').replace(/[ \t]+\n/g, '\n').trim();
  }

  async function upload(file, kind) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast('El archivo supera 10 MB', true); return; }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('kind', kind);
    toast('Subiendo ' + file.name + '…');
    if (/\.pdf$/i.test(file.name)) {
      try { fd.append('text', await pdfText(file)); }
      catch (err) { console.warn('pdf text', err); toast('No se pudo leer el texto del PDF; se sube igual', true); }
    }
    try { await api('upload_file', fd, true); location.reload(); }
    catch (err) { toast(err.message, true); }
  }
  $$('[data-upload]').forEach((inp) => inp.addEventListener('change', () => upload(inp.files[0], inp.dataset.upload)));
  $$('[data-drop]').forEach((zone) => {
    ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('over'); }));
    zone.addEventListener('drop', (e) => upload(e.dataTransfer.files[0], zone.dataset.drop));
  });
})();
