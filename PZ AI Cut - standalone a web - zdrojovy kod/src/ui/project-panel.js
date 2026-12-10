'use strict';
// Panel Projekt: média a sekvence, náhledy, dvojklik = Zdroj / otevřít sekvenci, přetažení na timeline.
const { timecode } = require('../core/util');

function createProjectPanel(app) {
  const $ = (id) => document.getElementById(id);
  const list = $('projList'), search = $('projSearch'), count = $('projCount');
  let selected = null; // {type:'media'|'seq'|'bin'|'up', id}
  let dragItem = null; // právě přetahovaná položka uvnitř panelu (přesun do složky)
  const cs = () => window.TN && window.TN.lang === 'cs';
  const L = (en, c) => (cs() ? c : en);

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  const ICONS = require('./icons');
  // Icon View jako v Premiere: dlaždice s náhledem, odznakem typu, délkou a názvem pod ním
  const cur = () => (app.project.binById(app.project.curBin) ? app.project.curBin : null);
  const inCur = (x) => (app.project.binById(x.bin) ? x.bin : null) === cur();
  const show = (x, q) => (q ? x.name.toLowerCase().includes(q) : inCur(x));
  const binsHere = (p, q) => (q ? [] : p.bins.filter((b) => (p.binById(b.parent) ? b.parent : null) === cur()));
  const binCount = (p, id) => p.media.filter((m) => m.bin === id).length + p.sequences.filter((x) => x.bin === id).length + p.bins.filter((b) => b.parent === id).length;
  const nItems = (n) => (cs() ? (n === 1 ? '1 položka' : n >= 2 && n <= 4 ? n + ' položky' : n + ' položek') : (n === 1 ? '1 item' : n + ' items'));
  function binTiles(p, q) {
    let h = '';
    if (!q && cur()) h += `<div class="pi tile bin up" data-type="up" data-id="up" title="${esc(L('Up one level (double-click)', 'O úroveň výš (dvojklik)'))}"><div class="tthumb up"><span class="tico">${ICONS.upBig}</span></div><div class="tname">..</div></div>`;
    for (const b of binsHere(p, q)) {
      const sel = selected && selected.id === b.id ? ' sel' : '';
      h += `<div class="pi tile bin${sel}" data-type="bin" data-id="${b.id}" draggable="true" title="${esc(b.name)}"><div class="tthumb bin"><span class="tico">${ICONS.folderBig}</span><span class="tdur">${nItems(binCount(p, b.id))}</span></div><div class="tname">${esc(b.name)}</div></div>`;
    }
    return h;
  }
  function binRows(p, q) {
    let h = '';
    if (!q && cur()) h += `<div class="pi" data-type="up" data-id="up"><div class="thumb up">${ICONS.upBig}</div><div class="meta"><div class="nm">..</div><div class="info">${esc(L('Up one level', 'O úroveň výš'))}</div></div></div>`;
    for (const b of binsHere(p, q)) {
      const sel = selected && selected.id === b.id ? ' sel' : '';
      h += `<div class="pi${sel}" data-type="bin" data-id="${b.id}" draggable="true"><div class="thumb bin">${ICONS.folderBig}</div><div class="meta"><div class="nm" title="${esc(b.name)}">${esc(b.name)}</div><div class="info">${nItems(binCount(p, b.id))}</div></div></div>`;
    }
    return h;
  }
  function drawCrumb(p) {
    const el = $('projCrumb');
    if (!el) return;
    if (!p.bins.length && !cur()) { el.hidden = true; el.innerHTML = ''; return; }
    const path = p.binPath(cur());
    el.hidden = false;
    el.innerHTML = `<span class="seg${path.length ? '' : ' cur'}" data-bin="">${esc(L('Project', 'Projekt'))}</span>` + path.map((b, i) => `<span class="sep">›</span><span class="seg${i === path.length - 1 ? ' cur' : ''}" data-bin="${b.id}">${esc(b.name)}</span>`).join('');
  }

  function renderIcons(q, p) {
    let h = binTiles(p, q);
    const tile = (type, id, name, thumbUrl, badge, dur, extra) => {
      const sel = selected && selected.id === id ? ' sel' : '';
      return `<div class="pi tile${sel}${extra || ''}" data-type="${type}" data-id="${id}" draggable="true" title="${esc(name)}">
        <div class="tthumb ${type === 'seq' ? 'seq' : badge === ICONS.audBadge ? 'aud' : 'vid'}" style="${thumbUrl ? `background-image:url('${thumbUrl}')` : ''}">${thumbUrl ? '' : `<span class="tico">${badge === ICONS.seqBadge ? ICONS.seqBig : badge === ICONS.vidBadge ? ICONS.vidBig : ICONS.audBig}</span>`}<span class="tbadge">${badge}</span><span class="tdur">${dur}</span>${extra && /missing/.test(extra) ? '<span class="toffline">Media Offline</span>' : ''}${type === 'media' ? `<span class="asr-tag" data-mid="${id}"></span><span class="asr-prog" data-mid="${id}"><i></i></span>` : ''}</div>
        <div class="tname"><i class="lbl ${type}"></i>${esc(name)}</div></div>`;
    };
    for (const m of p.media) {
      if (!show(m, q)) continue;
      h += tile('media', m.id, m.name, m.hasVideo ? m.thumbUrl : '', m.hasVideo ? ICONS.vidBadge : ICONS.audBadge,
        m.duration ? timecode(m.duration, m.fps || 25).replace(/^00:/, '') : '…', m.missing ? ' missing' : '');
    }
    for (const s of p.sequences) {
      if (!show(s, q)) continue;
      let thumb = '';
      for (const t of s.tracks.video) { const c = t.clips[0]; if (c) { const m = p.mediaById(c.mediaId); if (m && m.thumbUrl) { thumb = m.thumbUrl; break; } } }
      h += tile('seq', s.id, s.name, thumb, ICONS.seqBadge, timecode(app.seqDuration(s), s.fps).replace(/^00:/, ''), s.id === p.activeSequenceId ? ' active' : '');
    }
    return h;
  }

  function render() {
    const q = search.value.trim().toLowerCase();
    const p = app.project;
    if (p.curBin && !p.binById(p.curBin)) p.curBin = null;
    drawCrumb(p);
    let h = '';
    if (list.classList.contains('icons')) {
      h = renderIcons(q, p);
      list.innerHTML = h || emptyHtml();
      ariaSync();
      count.textContent = `${p.media.length + p.sequences.length} items`;
      paintAsr();
      return;
    }
    h += binRows(p, q);
    for (const s of p.sequences) {
      if (!show(s, q)) continue;
      const sel = selected && selected.id === s.id ? ' sel' : '';
      h += `<div class="pi${sel}" data-type="seq" data-id="${s.id}" draggable="true">
        <div class="thumb seq">${ICONS.seqBig}</div>
        <div class="meta"><div class="nm" title="${esc(s.name)}">${esc(s.name)}${s.id === p.activeSequenceId ? ' <span class="dim">●</span>' : ''}</div>
        <div class="info">${timecode(app.seqDuration(s), s.fps)} · ${s.width}×${s.height} · ${s.fps} fps</div></div></div>`;
    }
    for (const m of p.media) {
      if (!show(m, q)) continue;
      const sel = selected && selected.id === m.id ? ' sel' : '';
      const th = m.hasVideo ? `<div class="thumb vid" style="${m.thumbUrl ? `background-image:url('${m.thumbUrl}')` : ''}">${m.thumbUrl ? '' : ICONS.vidBig}</div>` : `<div class="thumb aud">${ICONS.audBig}</div>`;
      let info = m.duration ? timecode(m.duration, m.fps || 25) : '…';
      if (m.hasVideo) info += ` · ${m.width}×${m.height} · ${m.fps} fps`;
      else if (m.hasAudio) info += ' · audio';
      let prog = '';
      if (!m.playable && !m.proxy && !m.proxyError && !m.missing) prog = `<div class="prog" title="Creating a playback proxy"><i style="width:${Math.round((m.proxyProgress || 0) * 100)}%"></i></div>`;
      if (m.proxyError) info += ' · ✖ proxy';
      if (m.missing) info += window.TN && window.TN.lang === 'cs' ? ' · médium offline' : ' · media offline';
      h += `<div class="pi${sel}${m.missing ? ' missing' : ''}" data-type="media" data-id="${m.id}" draggable="true" title="${esc(m.path)}">
        ${th}<div class="meta"><div class="nm">${esc(m.name)}</div><div class="info">${info}<span class="asr-info" data-mid="${m.id}"></span></div>${prog}<span class="asr-prog row" data-mid="${m.id}"><i></i></span></div></div>`;
    }
    list.innerHTML = h || emptyHtml();
      ariaSync();
    count.textContent = `${p.media.length + p.sequences.length} items`;
    paintAsr();
  }
  function emptyHtml() {
    const cs = window.TN && window.TN.lang === 'cs';
    return cs ? '<div class="dim proj-empty" style="padding:14px;line-height:1.6">Projekt je prázdný.<br>Přetáhni sem video z Průzkumníka nebo klikni na <b>Importovat</b>.</div>'
      : '<div class="dim proj-empty" style="padding:14px;line-height:1.6">The project is empty.<br>Drag video files here from Explorer or click <b>Import</b>.</div>';
  }
  // přístupnost (S14): seznam pro čtečku + ovládání klávesnicí jako panel Projekt v Premiere
  function ariaSync() {
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', window.TN && window.TN.lang === 'cs' ? 'Projekt' : 'Project');
    let act = '';
    list.querySelectorAll('.pi').forEach((x) => {
      x.setAttribute('role', 'option');
      x.id = 'pi-' + x.dataset.type + '-' + x.dataset.id;
      const on = x.classList.contains('sel');
      x.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) act = x.id;
    });
    if (act) list.setAttribute('aria-activedescendant', act); else list.removeAttribute('aria-activedescendant');
  }
  function selectEl(el) {
    if (!el) return;
    selected = { type: el.dataset.type, id: el.dataset.id };
    list.querySelectorAll('.pi').forEach((x) => x.classList.toggle('sel', x === el));
    ariaSync();
    el.scrollIntoView({ block: 'nearest' });
    if (app.transcript && !app.source.media) app.transcript.render();
  }
  function openEl(el) {
    if (el.dataset.type === 'up') { enterBin(app.project.binById(cur()) ? app.project.binById(cur()).parent || null : null); return; }
    if (el.dataset.type === 'bin') { enterBin(el.dataset.id); return; }
    if (el.dataset.type === 'seq') app.openSequence(el.dataset.id);
    else { const m = app.project.mediaById(el.dataset.id); if (m) app.openSource(m); }
  }
  list.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.altKey) return;
    const items = [...list.querySelectorAll('.pi')];
    if (!items.length) return;
    const cur = items.findIndex((x) => x.classList.contains('sel'));
    let el = null;
    const tile = list.querySelector('.pi.tile');
    const perRow = tile ? Math.max(1, Math.round(list.clientWidth / Math.max(1, tile.offsetWidth))) : 1;
    if (ev.key === 'ArrowDown') el = items[Math.min(items.length - 1, cur < 0 ? 0 : cur + perRow)];
    else if (ev.key === 'ArrowUp') el = items[Math.max(0, cur < 0 ? 0 : cur - perRow)];
    else if (ev.key === 'ArrowRight') el = items[Math.min(items.length - 1, cur + 1)];
    else if (ev.key === 'ArrowLeft') el = items[Math.max(0, cur - 1)];
    else if (ev.key === 'Home') el = items[0];
    else if (ev.key === 'End') el = items[items.length - 1];
    else if (ev.key === 'Enter' && cur >= 0) { ev.preventDefault(); ev.stopPropagation(); openEl(items[cur]); return; }
    else if ((ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) && cur >= 0 && !/^(bin|up)$/.test(items[cur].dataset.type)) {
      ev.preventDefault(); ev.stopPropagation();
      const r = items[cur].getBoundingClientRect();
      app.contextMenu(r.left + 20, r.top + r.height / 2, items[cur].dataset.type === 'seq' ? 'projSeq' : 'projMedia');
      return;
    } else return;
    ev.preventDefault(); ev.stopPropagation();
    selectEl(el);
  });

  /** Stav přepisu u klipů (štítek na dlaždici, text v seznamu, průběh) – jen přepsat texty, bez nového vykreslení. */
  function paintAsr() {
    const a = window.__pzASR;
    if (!a) return;
    const cs = window.TN && window.TN.lang === 'cs';
    const L = (en, c) => (cs ? c : en);
    for (const m of app.project.media) {
      const st = m.missing ? { state: 'none' } : a.status(m);
      const pct = Math.floor((st.p || 0) * 100);
      const prep = st.state === 'running' && (!(st.p > 0.0005) || /model/.test(st.msg || ''));
      let tag = '', short = '', info = '', cls = '', title = '';
      if (st.state === 'queued') { tag = L('Waiting to transcribe', 'Čeká na přepis'); short = '⋯'; info = L('transcript waiting', 'přepis čeká'); }
      // stejný stav jako Přepis (report-5: Projekt 30 s „Příprava…“ bez MB, zatímco Přepis „Stahuji… 74 z 240 MB“)
      else if (prep && /download.*?(\d+) \/ (\d+) MB/.test(st.msg || '')) { const d = /(\d+) \/ (\d+) MB/.exec(st.msg); tag = L(`Downloading ${d[1]} / ${d[2]} MB`, `Stahuji ${d[1]} / ${d[2]} MB`); short = d[1] + ' MB'; info = tag; title = L('Downloading speech recognition – only once', 'Stahuji rozpoznávání řeči – jen jednou'); }
      else if (prep) { tag = L('Preparing…', 'Příprava…'); short = '…'; info = L('transcript preparing', 'přepis se připravuje'); }
      else if (st.state === 'running') { tag = L(`Transcript ${pct} %`, `Přepis ${pct} %`); short = pct + ' %'; info = L(`transcript ${pct} %`, `přepis ${pct} %`); title = L(`Transcribing speech… ${pct} %`, `Přepisuji řeč… ${pct} %`); }
      else if (st.state === 'stopped') { tag = L('Transcript stopped', 'Přepis zastaven'); short = '‖'; info = L('transcript stopped', 'přepis zastaven'); cls = 'stop'; }
      else if (st.state === 'error') { tag = L('Transcript failed', 'Přepis selhal'); short = '!'; info = L('transcript failed', 'přepis selhal'); cls = 'err'; }
      else if (st.state === 'done') { tag = '✓ ' + L('Transcript', 'Přepis'); short = '✓'; info = L('transcript ✓', 'přepis ✓'); cls = 'done'; title = L('The clip has a transcript – open it and search', 'Klip má přepis – otevři ho a hledej'); }
      list.querySelectorAll(`.asr-tag[data-mid="${m.id}"]`).forEach((el) => {
        const w = el.parentElement ? el.parentElement.clientWidth : 0;
        const narrow = w > 0 && w < 100; // 0 = záložka Projekt je skrytá
        el.textContent = narrow ? short : tag;
        el.className = 'asr-tag ' + cls + (tag ? ' on' : '');
        el.title = (title || tag) + (tag ? (st.state === 'done' ? (cs ? ' – klikni a otevře se Přepis' : ' – click to open the transcript') : (cs ? ' – klikni a uvidíš průběh v Přepisu' : ' – click to see the progress in the Transcript')) : '');
      });
      list.querySelectorAll(`.asr-info[data-mid="${m.id}"]`).forEach((el) => { el.textContent = info ? ' · ' + info : ''; el.className = 'asr-info ' + cls; });
      list.querySelectorAll(`.asr-prog[data-mid="${m.id}"]`).forEach((el) => {
        const on = st.state === 'running' && !prep;
        el.classList.toggle('on', on);
        el.firstChild.style.width = (on ? Math.max(1, pct) : 0) + '%';
      });
    }
  }

  list.addEventListener('click', (ev) => {
    const tag = ev.target.closest('.asr-tag.on, .asr-info');
    if (!tag || !tag.textContent.trim()) return;
    const m = app.project.mediaById(tag.dataset.mid);
    if (!m || !app.transcript) return;
    ev.stopPropagation();
    app.openSource(m);
    app.transcript.show('tr');
  });
  list.addEventListener('mousedown', (ev) => {
    app.focusPanel('project');
    const el = ev.target.closest('.pi');
    selected = el ? { type: el.dataset.type, id: el.dataset.id } : null;
    list.querySelectorAll('.pi').forEach((x) => x.classList.toggle('sel', x === el));
    ariaSync();
    if (app.transcript && !app.source.media) app.transcript.render();
  });
  list.addEventListener('dblclick', (ev) => {
    const el = ev.target.closest('.pi');
    if (!el) { app.cmd('import'); return; }
    openEl(el);
  });
  list.addEventListener('dragstart', (ev) => {
    const el = ev.target.closest('.pi');
    if (!el) { ev.preventDefault(); return; }
    if (el.dataset.type === 'up') { ev.preventDefault(); return; }
    dragItem = { type: el.dataset.type === 'seq' ? 'seq' : el.dataset.type === 'bin' ? 'bin' : 'media', id: el.dataset.id };
    if (dragItem.type === 'bin') { ev.dataTransfer.setData('text/tn-bin', el.dataset.id); ev.dataTransfer.effectAllowed = 'move'; app.dragging = null; return; }
    ev.dataTransfer.setData(el.dataset.type === 'seq' ? 'text/tn-seq' : 'text/tn-media', el.dataset.id);
    ev.dataTransfer.effectAllowed = 'copy';
    app.dragging = { type: el.dataset.type === 'seq' ? 'seq' : 'media', id: el.dataset.id }; // pro obrys na timeline
  });
  list.addEventListener('dragend', () => { app.dragging = null; dragItem = null; clearDrop(); });
  list.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    lastCtx = { x: ev.clientX, y: ev.clientY };
    const el = ev.target.closest('.pi');
    if (!el) { app.popupMenu(ev.clientX, ev.clientY, [[L('Import…', 'Importovat…'), () => app.cmd('import'), 'Ctrl+I'], [L('New Sequence…', 'Nová sekvence…'), () => app.cmd('newSequence'), 'Ctrl+N'], [L('New Folder', 'Nová složka'), () => newFolder()]]); return; }
    if (el.dataset.type === 'up') return;
    selected = { type: el.dataset.type, id: el.dataset.id };
    render();
    if (el.dataset.type === 'bin') {
      const bid = el.dataset.id;
      app.popupMenu(ev.clientX, ev.clientY, [[L('Open', 'Otevřít'), () => enterBin(bid)], [L('Rename…', 'Přejmenovat…'), () => renameFolder(bid)], [L('New Folder', 'Nová složka'), () => newFolder()], '-', [L('Delete Folder (items move up)', 'Smazat složku (obsah se přesune výš)'), () => { app.edit('Delete Folder', () => app.project.deleteBin(bid)); selected = null; render(); }]]);
      return;
    }
    app.contextMenu(ev.clientX, ev.clientY, el.dataset.type === 'seq' ? 'projSeq' : 'projMedia');
  });
  // soubory z Průzkumníka
  list.addEventListener('dragover', (ev) => { if (ev.dataTransfer.types.includes('Files')) { ev.preventDefault(); list.classList.add('drop'); } });
  list.addEventListener('dragleave', () => list.classList.remove('drop'));
  list.addEventListener('drop', (ev) => {
    ev.preventDefault();
    list.classList.remove('drop');
    const paths = require('../core/dropfiles').droppedPaths(ev.dataTransfer);
    if (paths.length) app.importPaths(paths);
  });
  search.addEventListener('input', render);

  /* ---------- složky ---------- */
  let lastCtx = { x: 200, y: 200 };
  function enterBin(id) {
    app.project.curBin = app.project.binById(id) ? id : null;
    selected = null; search.value = ''; render();
  }
  function newFolder() {
    app.promptName(L('New Folder', 'Nová složka'), L('Folder', 'Složka'), (name) => {
      const b = app.edit('New Folder', () => app.project.addBin(name, cur()));
      if (b) { selected = { type: 'bin', id: b.id }; render(); }
    });
  }
  function renameFolder(id) {
    const b = app.project.binById(id);
    if (b) app.promptName(L('Rename Folder', 'Přejmenovat složku'), b.name, (name) => { app.edit('Rename Folder', () => app.project.renameBin(id, name)); render(); });
  }
  /** Nabídka složek pro přesun vybrané položky (pravý klik → Přesunout do složky…). */
  function moveMenu(type, id) {
    const p = app.project, items = [];
    const label = (b) => p.binPath(b.id).map((x) => x.name).join(' / ');
    items.push([L('Project (top level)', 'Projekt (nejvyšší úroveň)'), () => { app.edit('Move to Folder', () => p.moveItem(type, id, null)); render(); }]);
    for (const b of p.bins.slice().sort((a, c) => label(a).localeCompare(label(c)))) items.push([label(b), () => { app.edit('Move to Folder', () => p.moveItem(type, id, b.id)); render(); }]);
    app.popupMenu(lastCtx.x, lastCtx.y, items);
  }
  function clearDrop() { document.querySelectorAll('.bin-drop').forEach((x) => x.classList.remove('bin-drop')); }
  /** Cíl přetažení: dlaždice / řádek složky, „..“ (o úroveň výš) nebo část cesty nahoře. */
  function dropTarget(ev) {
    if (!dragItem) return null;
    const seg = ev.target.closest && ev.target.closest('#projCrumb .seg');
    if (seg) return { el: seg, bin: seg.dataset.bin || null };
    const el = ev.target.closest && ev.target.closest('#projList .pi');
    if (!el) return null;
    if (el.dataset.type === 'up') { const b = app.project.binById(cur()); return { el, bin: b ? b.parent || null : null }; }
    if (el.dataset.type === 'bin' && !(dragItem.type === 'bin' && dragItem.id === el.dataset.id)) return { el, bin: el.dataset.id };
    return null;
  }
  const dragOver = (ev) => { const t = dropTarget(ev); clearDrop(); if (t) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; t.el.classList.add('bin-drop'); } };
  const dropIt = (ev) => {
    const t = dropTarget(ev);
    clearDrop();
    if (!t) return;
    ev.preventDefault(); ev.stopPropagation();
    const d = dragItem; dragItem = null;
    if (d && app.edit('Move to Folder', () => app.project.moveItem(d.type, d.id, t.bin))) { selected = null; render(); }
  };
  list.addEventListener('dragover', dragOver); list.addEventListener('drop', dropIt);
  const crumb = $('projCrumb');
  if (crumb) {
    crumb.addEventListener('click', (ev) => { const seg = ev.target.closest('.seg'); if (seg && !seg.classList.contains('cur')) enterBin(seg.dataset.bin || null); });
    crumb.addEventListener('dragover', dragOver); crumb.addEventListener('drop', dropIt);
    crumb.addEventListener('dragleave', clearDrop);
  }
  const nb = $('btnNewBin');
  if (nb) { nb.title = L('New Folder', 'Nová složka'); nb.onclick = () => newFolder(); }

  return {
    render, paintAsr, newFolder, enterBin, moveMenu,
    get selected() { return selected; },
    selectedMedia() { return selected && selected.type === 'media' ? app.project.mediaById(selected.id) : null; },
    clearSelection() { selected = null; render(); },
  };
}

module.exports = { createProjectPanel };
