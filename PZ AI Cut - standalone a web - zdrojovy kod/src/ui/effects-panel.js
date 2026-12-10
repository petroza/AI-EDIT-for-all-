'use strict';
/* Záložka Efekty v panelu Projekt (jako panel Efekty v Premiere, ale jen přechody – bez barev a efektů, to je záměr):
 * složky „Přechody obrazu“ a „Přechody zvuku“, hledání, přetažení na střih v časové ose, dvojklik = použít na vybraný klip
 * nebo na střih u přehrávací hlavy. Délka přechodu je výchozí (Sekvence → Přechody → Výchozí délka přechodu…). */

const FX = [
  { id: 'cross', kind: 'video', en: 'Cross Dissolve', cs: 'Prolínačka (Cross Dissolve)', hint: { en: 'Smooth dissolve from one shot to the next', cs: 'Plynulé prolnutí jednoho záběru do druhého' },
    stops: ['#4a7bd6', '#d68a3c'], cmd: ['applyCross', 'cross'] },
  { id: 'dipBlack', kind: 'video', en: 'Dip to Black', cs: 'Zatmívačka do černé (Dip to Black)', hint: { en: 'The first shot fades to black, the next one fades in', cs: 'První záběr zhasne do černé, další se z ní rozsvítí' },
    stops: ['#4a7bd6', '#000000', '#d68a3c'], cmd: ['applyDipBlack'] },
  { id: 'dipWhite', kind: 'video', en: 'Dip to White', cs: 'Zatmívačka do bílé (Dip to White)', hint: { en: 'The first shot flashes to white, the next one appears from it', cs: 'První záběr přejde do bílé, další se z ní objeví' },
    stops: ['#4a7bd6', '#ffffff', '#d68a3c'], cmd: ['applyDipWhite'] },
  { id: 'audioCross', kind: 'audio', en: 'Constant Power (audio crossfade)', cs: 'Prolnutí zvuku (Constant Power)', hint: { en: 'Smooth sound crossfade; on a clip edge without a neighbour a fade in / out', cs: 'Plynulé prolnutí zvuku; na kraji klipu bez souseda zeslabení / zesílení' },
    cmd: ['audioFade'] },
];

function icon(fx, i) {
  if (fx.kind === 'audio') {
    return '<svg viewBox="0 0 48 28" width="48" height="28"><rect width="48" height="28" rx="2" fill="#1d3d2f"/><path d="M3 22C20 22 28 6 45 6" stroke="#8fe0b4" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M3 6C20 6 28 22 45 22" stroke="#4fb583" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>';
  }
  const n = fx.stops.length;
  const st = fx.stops.map((c, k) => `<stop offset="${Math.round((k / (n - 1)) * 100)}%" stop-color="${c}"/>`).join('');
  return `<svg viewBox="0 0 48 28" width="48" height="28"><defs><linearGradient id="fxg${i}" x1="0" x2="1" y1="0" y2="0">${st}</linearGradient></defs><rect width="48" height="28" rx="2" fill="url(#fxg${i})"/><path d="M24 2v24" stroke="rgba(255,255,255,.35)" stroke-width="1" stroke-dasharray="2 2"/></svg>`;
}

function createEffectsPanel(app) {
  const $ = (id) => document.getElementById(id);
  const pane = $('fxPane');
  if (!pane) return null;
  const cs = () => !!(window.TN && window.TN.lang === 'cs');
  const L = (en, c) => (cs() ? c : en);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const norm = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const closed = new Set();
  let q = '';

  pane.innerHTML = `<div class="proj-search"><span class="si">${require('./icons').search || ''}</span><input id="fxQ" autocomplete="off" spellcheck="false"></div><div id="fxList" class="fx-list" tabindex="0"></div><div id="fxHint" class="fx-hint"></div>`;
  const qIn = pane.querySelector('#fxQ'), list = pane.querySelector('#fxList'), hint = pane.querySelector('#fxHint');

  function render() {
    qIn.placeholder = L('Search effects', 'Hledat efekty');
    const dur = (app.transDur || 1);
    const durTxt = (cs() ? String(dur).replace('.', ',') : dur) + ' s';
    let h = '';
    for (const [kind, en, c] of [['video', 'Video Transitions', 'Přechody obrazu'], ['audio', 'Audio Transitions', 'Přechody zvuku']]) {
      const items = FX.filter((f) => f.kind === kind && (!q || norm(f.en + ' ' + f.cs).includes(q)));
      if (!items.length) continue;
      const open = q || !closed.has(kind);
      h += `<div class="fx-folder${open ? ' open' : ''}" data-kind="${kind}"><span class="fx-caret">${open ? '▾' : '▸'}</span><span class="fx-ficon">▤</span>${esc(L(en, c))}<span class="fx-n">${items.length}</span></div>`;
      if (open) for (const f of items) {
        h += `<div class="fx-item" draggable="true" data-id="${f.id}" title="${esc(L(f.hint.en, f.hint.cs))}"><span class="fx-prev">${icon(f, FX.indexOf(f))}</span><span class="fx-name">${esc(L(f.en, f.cs))}</span><span class="fx-dur">${durTxt}</span></div>`;
      }
    }
    list.innerHTML = h || `<div class="fx-empty">${esc(L('Nothing found.', 'Nic nenalezeno.'))}</div>`;
    hint.textContent = L('Drag a transition onto a cut in the timeline – or double-click to apply it to the selected clip / the cut at the playhead. Length: Sequence → Transitions → Default Transition Duration.',
      'Přetáhni přechod na střih v časové ose – nebo dvojklikem ho použij na vybraný klip / střih u přehrávací hlavy. Délka: Sekvence → Přechody → Výchozí délka přechodu.');
  }

  qIn.addEventListener('input', () => { q = norm(qIn.value.trim()); render(); });
  list.addEventListener('click', (ev) => {
    const f = ev.target.closest('.fx-folder');
    if (f && !q) { const k = f.dataset.kind; if (closed.has(k)) closed.delete(k); else closed.add(k); render(); }
  });
  list.addEventListener('dblclick', (ev) => {
    const it = ev.target.closest('.fx-item');
    const fx = it && FX.find((x) => x.id === it.dataset.id);
    if (fx) app.cmd(fx.cmd[0], fx.cmd[1]);
  });
  list.addEventListener('dragstart', (ev) => {
    const it = ev.target.closest('.fx-item');
    if (!it) { ev.preventDefault(); return; }
    ev.dataTransfer.setData('text/tn-fx', it.dataset.id);
    ev.dataTransfer.effectAllowed = 'copy';
  });

  render();
  return { render, FX };
}

module.exports = { createEffectsPanel, FX };
