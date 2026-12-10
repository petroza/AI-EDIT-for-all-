'use strict';
/**
 * Vlastnosti klipu – malé okno u klipu (klik na „fx“ nebo pravé tlačítko → Vlastnosti klipu…).
 * Na jednom místě je vidět a jde vrátit všechno, co kdo na klipu změnil: měřítko, vyplnění snímku, posun obrazu,
 * hlasitost, roztmívání a zatmívání zvuku. Každá změna je jeden krok Zpět.
 */
const E = require('../core/edit');

let box = null, boxClip = null, off = null;

function close() {
  if (box) { box.remove(); box = null; }
  boxClip = null;
  if (off) { off(); off = null; }
}

function isOpen() { return !!box; }

function open(app, clipId, anchor) {
  close();
  const s = app.seq();
  const f = s && E.findClip(s, clipId);
  if (!f) return;
  const cs = !!(window.TN && window.TN.lang === 'cs');
  const L = (en, czech) => (cs ? czech : en);
  const c = f.clip;
  boxClip = clipId;
  box = document.createElement('div');
  box.className = 'clip-props';
  box.setAttribute('role', 'dialog');

  const row = (key, label, min, max, step, val, fmt, extra) => `
    <label class="cp-row"><span class="cp-l">${label}</span>
      <input type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${val}">
      <output data-o="${key}">${fmt(val)}</output></label>${extra || ''}`;

  const pct = (v) => Math.round(v * 100) + ' %';
  const db = (v) => (v > 0 ? '+' : '') + (Math.round(v * 2) / 2) + ' dB';
  const sec = (v) => (Math.round(v * 100) / 100).toFixed(2).replace('.', cs ? ',' : '.') + ' s';
  const len = c.out - c.in;
  let html = `<div class="cp-head"><b>${L('Clip properties', 'Vlastnosti klipu')}</b><span class="cp-sub"></span><button class="cp-x" title="${L('Close', 'Zavřít')} (Esc)">×</button></div>`;
  if (c.kind === 'video') {
    html += row('scale', L('Scale', 'Měřítko'), 0.1, 4, 0.01, c.scale || 1, pct);
    html += `<label class="cp-row"><span class="cp-l">${L('Fill frame', 'Vyplnit snímek')}</span><input type="checkbox" data-k="fit" ${c.fit === 'cover' ? 'checked' : ''}><span class="cp-hint">${L('crops the edges', 'ořízne okraje')}</span></label>`;
    html += row('posX', L('Position X', 'Posun vodorovně'), -1, 1, 0.01, c.posX || 0, (v) => Math.round(v * 100) + ' %');
    html += row('posY', L('Position Y', 'Posun svisle'), -1, 1, 0.01, c.posY || 0, (v) => Math.round(v * 100) + ' %');
    html += `<div class="cp-note">${L('Position works when the picture is larger than the frame (scale above 100 % or Fill frame).', 'Posun funguje, když je obraz větší než snímek (měřítko nad 100 % nebo Vyplnit snímek).')}</div>`;
  } else {
    html += row('gainDb', L('Volume', 'Hlasitost'), -60, 24, 0.5, c.gainDb || 0, db);
    html += row('fadeIn', L('Fade in', 'Roztmívání'), 0, Math.max(0.1, len / 2), 0.05, c.fadeIn || 0, sec);
    html += row('fadeOut', L('Fade out', 'Zatmívání'), 0, Math.max(0.1, len / 2), 0.05, c.fadeOut || 0, sec);
    if (c.xIn) html += `<div class="cp-note">${L('Crossfade into the previous clip: remove it with “Clear Transitions”.', 'Prolnutí s předchozím klipem: odstraníš ho v nabídce „Odstranit přechody“.')}</div>`;
  }
  html += `<div class="cp-btns"><button class="cp-reset">${L('Reset', 'Vrátit původní')}</button></div>`;
  box.innerHTML = html;
  box.querySelector('.cp-sub').textContent = ' ' + ((app.project.mediaById(c.mediaId) || {}).name || '');
  document.body.appendChild(box);

  const cur = () => { const g = s && E.findClip(app.seq(), clipId); return g ? g.clip : null; };
  const apply = (label, fn) => { app.edit(label, () => { const cc = cur(); if (cc) fn(cc); }); };
  const fmts = { scale: pct, posX: pct, posY: pct, gainDb: db, fadeIn: sec, fadeOut: sec };

  box.addEventListener('input', (ev) => {
    const k = ev.target.dataset && ev.target.dataset.k;
    if (!k || ev.target.type !== 'range') return;
    const o = box.querySelector(`[data-o="${k}"]`);
    if (o) o.textContent = fmts[k](Number(ev.target.value));
  });
  box.addEventListener('change', (ev) => {
    const k = ev.target.dataset && ev.target.dataset.k;
    if (!k) return;
    if (k === 'fit') { apply('Set to Fill', (cc) => { cc.fit = ev.target.checked ? 'cover' : 'contain'; }); return; }
    const v = Number(ev.target.value);
    apply(k === 'gainDb' ? 'Audio Gain' : 'Clip Properties', (cc) => { cc[k] = k === 'scale' && Math.abs(v - 1) < 0.005 ? 1 : (k === 'gainDb' ? Math.max(-60, Math.min(24, v)) : v); });
  });
  box.querySelector('.cp-reset').onclick = () => {
    apply('Clip Properties', (cc) => {
      if (cc.kind === 'video') { cc.scale = 1; cc.posX = 0; cc.posY = 0; cc.fit = 'contain'; } else { cc.gainDb = 0; cc.fadeIn = 0; cc.fadeOut = 0; }
    });
    open(app, clipId, anchor);
  };
  box.querySelector('.cp-x').onclick = close;

  // poloha: pod kotvou, v okně
  const r = box.getBoundingClientRect();
  const ax = anchor ? anchor.left : 200, ay = anchor ? anchor.bottom + 4 : 200;
  box.style.left = Math.max(4, Math.min(ax - r.width + 40, window.innerWidth - r.width - 6)) + 'px';
  box.style.top = Math.max(4, Math.min(ay, window.innerHeight - r.height - 6)) + 'px';

  const onDown = (ev) => { if (box && !box.contains(ev.target) && !ev.target.closest('.clip .fx')) close(); };
  const onKey = (ev) => { if (ev.key === 'Escape' && box) { ev.stopPropagation(); close(); } };
  document.addEventListener('mousedown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  off = () => { document.removeEventListener('mousedown', onDown, true); document.removeEventListener('keydown', onKey, true); };
}

module.exports = { open, close, isOpen };
