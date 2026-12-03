'use strict';
/* Kontrola výřezu po záběrech (Sekvence → Auto Reframe sekvence → Kontrola výřezu po záběrech…): mřížka všech záběrů
 * sekvence na výšku / čtverce. U každého záběru celý snímek zdroje s oknem výřezu a malý náhled výsledku.
 *   klik do snímku          – výřez se posune tak, aby kliknuté místo (osoba) bylo uprostřed
 *   Celý záběr               – celý 16:9 snímek uprostřed, pod ním týž záběr rozmazaný (grafika, celek s textem)
 *   Dva lidé                 – dvě osoby nad sebou (rozhovor v celku); klik posune bližší okno, kolečko myši ho zvětší
 *   ↺ / Vše automaticky      – vrátit výřez z Auto Reframe
 * Změny se drží v konceptu a zapíšou se až tlačítkem Použít – jeden krok Zpět (Ctrl+Z). */
const FR = require('../core/framing');
const { clipEnd } = require('../core/model');

let box = null;

function openFramingReview(app, deps) {
  const s = app.seq();
  if (!s) return;
  const cs = !!(window.TN && window.TN.lang === 'cs');
  const L = (en, cz) => (cs ? cz : en);
  const W = s.width, H = s.height;
  const shots = [];
  s.tracks.video.forEach((tr, ti) => tr.clips.forEach((c) => {
    if (c.disabled) return;
    const m = app.project.mediaById(c.mediaId);
    if (!m || !m.hasVideo || !m.width || !m.height || m.missing || m.still) return;
    shots.push({ c, m, ti });
  }));
  shots.sort((a, b) => a.c.start - b.c.start || b.ti - a.ti);
  if (!shots.length) { app.toast(L('The sequence has no video shots to check.', 'Sekvence nemá žádné záběry ke kontrole.'), true); return; }
  if (W >= H * 1.3) app.toast(L('Framing per shot is meant for vertical and square sequences – run Auto Reframe first.', 'Kontrola výřezu je pro sekvence na výšku a čtverec – nejdřív udělej Auto Reframe.'));

  // koncept: id klipu -> stav rámování (zapíše se až Použít)
  const KEYS = ['fit', 'scale', 'posX', 'posY', 'frame', 'frameAuto'];
  const copy = (c) => JSON.parse(JSON.stringify(KEYS.reduce((o, k) => { if (c[k] !== undefined) o[k] = c[k]; return o; }, {})));
  const draft = new Map(shots.map(({ c }) => [c.id, copy(c)]));
  const orig = new Map(shots.map(({ c }) => [c.id, JSON.stringify(copy(c))]));
  const stOf = (c) => Object.assign({ mediaId: c.mediaId }, draft.get(c.id));

  if (box) box.remove();
  box = document.createElement('div');
  box.className = 'fr-review';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', L('Check the framing', 'Kontrola výřezu'));
  box.innerHTML = `
    <div class="fr-head">
      <div><b>${L('Check the framing', 'Kontrola výřezu')}</b> <span class="fr-sub"></span></div>
      <div class="fr-help">${L('Click a person to centre the crop on them. Whole shot = the full picture over a blurred copy (graphics, wide shots with text). Two people = split screen; click moves the nearer window, mouse wheel resizes it.',
        'Klikni na osobu – výřez se na ni vycentruje. Celý záběr = celý obraz přes rozmazanou kopii (grafika, celek s textem). Dva lidé = obraz rozdělený na dvě osoby nad sebou; klik posune bližší okno, kolečko myši ho zvětší.')}</div>
      <button class="fr-x" title="${L('Close without changes (Esc)', 'Zavřít bez změn (Esc)')}" aria-label="${L('Close', 'Zavřít')}">×</button>
    </div>
    <div class="fr-grid"></div>
    <div class="fr-foot">
      <button class="fr-allauto">${L('All automatic', 'Vše automaticky')}</button>
      <span class="fr-count"></span>
      <span class="fr-sp"></span>
      <button class="fr-cancel">${L('Cancel', 'Zrušit')}</button>
      <button class="fr-apply primary">${L('Apply', 'Použít')}</button>
    </div>`;
  document.body.appendChild(box);
  const grid = box.querySelector('.fr-grid');
  box.querySelector('.fr-sub').textContent = `· ${s.name} · ${W}×${H} · ${L('shots', 'záběrů')}: ${shots.length}`;
  const prevFocus = document.activeElement;

  const close = () => {
    if (!box) return;
    io.disconnect();
    box.remove(); box = null;
    document.removeEventListener('keydown', onKey, true);
    if (prevFocus && prevFocus.isConnected) { try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* skrytý */ } }
  };
  const dirtyIds = () => shots.filter(({ c }) => JSON.stringify(draft.get(c.id)) !== orig.get(c.id)).map(({ c }) => c.id);
  const apply = () => {
    const ids = new Set(dirtyIds());
    if (ids.size) {
      app.edit(L('Framing per shot', 'Výřez po záběrech'), () => {
        for (const { c } of shots) {
          if (!ids.has(c.id)) continue;
          const d = draft.get(c.id);
          for (const k of KEYS) { if (d[k] === undefined) delete c[k]; else c[k] = JSON.parse(JSON.stringify(d[k])); }
        }
      });
      if (app.program && app.program.refresh) app.program.refresh();
      app.toast(L(`Framing changed in ${ids.size} shot(s). Undo: Ctrl+Z.`, `Výřez upraven v ${ids.size} záběrech. Zpět: Ctrl+Z.`));
    }
    close();
  };
  const onKey = (ev) => {
    if (!box) return;
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); return; }
    if (ev.key === 'Tab') {
      const f = [...box.querySelectorAll('button,[tabindex="0"]')].filter((e) => !e.disabled && e.offsetParent !== null);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (ev.shiftKey && i <= 0) { ev.preventDefault(); f[f.length - 1].focus(); } else if (!ev.shiftKey && (i === -1 || i === f.length - 1)) { ev.preventDefault(); f[0].focus(); }
    }
    // klávesy střižny (mezerník, J/K/L, Delete…) pod oknem nespouštět
    if (!ev.ctrlKey && !ev.metaKey && ev.key !== 'Tab' && !(ev.key === 'Enter' && document.activeElement && document.activeElement.tagName === 'BUTTON')) ev.stopPropagation();
  };
  document.addEventListener('keydown', onKey, true);
  box.querySelector('.fr-x').onclick = close;
  box.querySelector('.fr-cancel').onclick = close;
  box.querySelector('.fr-apply').onclick = apply;
  box.querySelector('.fr-allauto').onclick = () => {
    for (const { c } of shots) { const d = draft.get(c.id); FR.resetToAuto(d); }
    cards.forEach((k) => k.draw());
    updateCount();
  };
  const updateCount = () => {
    const n = shots.filter(({ c }) => FR.isChanged(draft.get(c.id))).length;
    box.querySelector('.fr-count').textContent = n ? L(`Changed: ${n}`, `Upraveno: ${n}`) : L('Nothing changed', 'Nic neupraveno');
  };

  const fmtT = (t) => { const m = Math.floor(t / 60), x = t - m * 60; return `${m}:${x.toFixed(1).padStart(4, '0')}`; };
  const cards = [];
  shots.forEach(({ c, m }, i) => {
    const el = document.createElement('div');
    el.className = 'fr-card';
    const iw = m.width, ih = m.height;
    const tw = 240, th = Math.round(tw * ih / iw);
    const pw = Math.round(th * W / H) || 1;
    el.innerHTML = `
      <div class="fr-top"><b>#${i + 1}</b><span>${fmtT(c.start)} · ${(clipEnd(c) - c.start).toFixed(1)} s</span><em class="fr-st"></em><button class="fr-reset" title="${L('Back to automatic', 'Zpět na automatický výřez')}">↺</button></div>
      <div class="fr-pics">
        <div class="fr-src" style="width:${tw}px;height:${th}px" tabindex="0" title="${L('Click the person to follow', 'Klikni na osobu, na kterou má výřez mířit')}"><canvas width="${tw}" height="${th}"></canvas><div class="fr-load">…</div></div>
        <canvas class="fr-out" width="${pw}" height="${th}" style="width:${pw}px;height:${th}px" title="${L('Result', 'Výsledek')}"></canvas>
      </div>
      <div class="fr-modes">
        <button data-m="crop">${L('Crop', 'Výřez')}</button><button data-m="fit">${L('Whole shot', 'Celý záběr')}</button><button data-m="split">${L('Two people', 'Dva lidé')}</button>
        <button class="fr-go" title="${L('Show this shot in the Program monitor', 'Ukázat záběr v monitoru Program')}">▶</button>
      </div>`;
    grid.appendChild(el);
    const srcBox = el.querySelector('.fr-src'), srcCv = srcBox.querySelector('canvas'), outCv = el.querySelector('.fr-out');
    let img = null, faces = null;
    const card = { el, c, m, loaded: false };

    const draw = () => {
      const d = stOf(c), mode = FR.modeOf(d) || 'crop';
      el.querySelector('.fr-st').textContent = FR.isChanged(d) ? L('Changed', 'Upraveno') : L('Automatic', 'Automaticky');
      el.classList.toggle('changed', FR.isChanged(d));
      el.querySelectorAll('.fr-modes [data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
      if (!img) return;
      // zdroj + okna výřezu
      const x = srcCv.getContext('2d');
      x.clearRect(0, 0, tw, th);
      x.drawImage(img, 0, 0, tw, th);
      x.fillStyle = 'rgba(0,0,0,0.5)';
      const rects = [];
      if (mode === 'crop') {
        const v = FR.visibleSpan(d, iw, ih, W, H);
        rects.push([v.x0 * tw, v.y0 * th, (v.x1 - v.x0) * tw, (v.y1 - v.y0) * th, '']);
      } else if (mode === 'fit') rects.push([0, 0, tw, th, '']);
      else {
        const [h1, h2] = FR.halves(H);
        [[d.frame.a, h1, '1'], [d.frame.b, h2, '2']].forEach(([hf, hh, lab]) => { const r = FR.splitRect(hf, iw, ih, W, hh); rects.push([r.sx / iw * tw, r.sy / ih * th, r.sw / iw * tw, r.sh / ih * th, lab]); });
      }
      // ztmavit mimo výřez (jen u jednoho okna – u dvou by se překrývala)
      if (rects.length === 1) {
        const [rx, ry, rw, rh] = rects[0];
        x.fillRect(0, 0, tw, ry); x.fillRect(0, ry + rh, tw, th - ry - rh); x.fillRect(0, ry, rx, rh); x.fillRect(rx + rw, ry, tw - rx - rw, rh);
      }
      rects.forEach(([rx, ry, rw, rh, lab], k) => {
        x.strokeStyle = k ? '#38bdf8' : '#facc15'; x.lineWidth = 2; x.strokeRect(rx + 1, ry + 1, rw - 2, rh - 2);
        if (lab) { x.fillStyle = x.strokeStyle; x.font = 'bold 13px Segoe UI, sans-serif'; x.fillText(lab, rx + 6, ry + 16); }
      });
      // výsledek
      const o = outCv.getContext('2d');
      o.fillStyle = '#000'; o.fillRect(0, 0, pw, th);
      if (!FR.drawFramed(o, img, img.naturalWidth || img.width, img.naturalHeight || img.height, d, pw, th)) {
        // stejně jako monitor (player.layout) v měřítku náhledu pw×th
        const base = FR.fitOf(d) === 'cover' ? Math.max(pw / iw, th / ih) : Math.min(pw / iw, th / ih), k = base * (d.scale || 1);
        const sw = iw * k, sh = ih * k;
        const left = sw >= pw ? (pw - sw) / 2 * (1 + (d.posX || 0)) : (pw - sw) / 2;
        const top = sh >= th ? (th - sh) / 2 * (1 + (d.posY || 0)) : (th - sh) / 2;
        o.drawImage(img, left, top, sw, sh);
      }
    };
    card.draw = draw;

    const setDraft = (fn) => { const d = draft.get(c.id); FR.rememberAuto(d); fn(d); draw(); updateCount(); };
    const pt = (ev) => { const r = srcCv.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)) }; };
    const nearer = (d, p) => { const da = Math.hypot(d.frame.a.x - p.x, d.frame.a.y - p.y), db = Math.hypot(d.frame.b.x - p.x, d.frame.b.y - p.y); return da <= db ? 'a' : 'b'; };
    srcBox.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0 || !img) return;
      ev.preventDefault();
      const p = pt(ev);
      setDraft((d) => {
        if (FR.modeOf(d) === 'split') { const h = d.frame[nearer(d, p)]; h.x = p.x; h.y = p.y; return; }
        // klik ve Výřezu i v Celém záběru = výřez na osobu
        delete d.frame;
        d.fit = 'cover';
        d.posX = FR.posXFor(p.x, iw, ih, W, H, d.scale || 1);
      });
    });
    srcBox.addEventListener('wheel', (ev) => {
      const d = draft.get(c.id);
      if (FR.modeOf(d) !== 'split') return;
      ev.preventDefault();
      const p = pt(ev);
      setDraft((dd) => { const h = dd.frame[nearer(dd, p)]; h.w = Math.max(0.15, Math.min(1, (h.w || 0.42) * (ev.deltaY > 0 ? 1.08 : 1 / 1.08))); });
    }, { passive: false });
    srcBox.addEventListener('keydown', (ev) => {
      // klávesnice: šipky posunou výřez (přístupnost – bez myši)
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault(); ev.stopPropagation();
      const dir = ev.key === 'ArrowLeft' ? -1 : 1;
      setDraft((d) => {
        if (FR.modeOf(d) === 'split') { d.frame.a.x = Math.max(0, Math.min(1, d.frame.a.x + dir * 0.03)); return; }
        delete d.frame; d.fit = 'cover'; d.posX = Math.max(-1, Math.min(1, (d.posX || 0) + dir * 0.1));
      });
    });
    el.querySelectorAll('.fr-modes [data-m]').forEach((b) => b.addEventListener('click', async () => {
      const want = b.dataset.m;
      if (want === 'split' && !faces && img && deps.faces) { b.disabled = true; try { faces = await deps.faces(img); } catch (e) { faces = []; } b.disabled = false; }
      setDraft((d) => {
        if (want === 'crop') { delete d.frame; d.fit = 'cover'; }
        else if (want === 'fit') d.frame = { mode: 'fit' };
        else if (FR.modeOf(d) !== 'split') d.frame = FR.defaultSplit(faces || []);
      });
    }));
    el.querySelector('.fr-reset').onclick = () => { FR.resetToAuto(draft.get(c.id)); draw(); updateCount(); };
    el.querySelector('.fr-go').onclick = () => { app.setPlayhead(c.start + Math.min(0.5, (clipEnd(c) - c.start) / 2)); };

    card.load = async () => {
      if (card.loaded) return;
      card.loaded = true;
      try {
        const url = await deps.thumb(m, c.in + (c.out - c.in) / 2);
        const im = new Image();
        im.src = url;
        await im.decode();
        img = im;
        srcBox.querySelector('.fr-load').remove();
        draw();
      } catch (e) { srcBox.querySelector('.fr-load').textContent = L('no picture', 'bez náhledu'); }
    };
    cards.push(card);
    draw();
  });

  // náhledy postupně, jen viditelné karty (93 záběrů = 93 snímků z ffmpeg) – nejvýš 3 naráz
  const queue = [];
  let running = 0;
  const pump = () => { while (running < 3 && queue.length) { const k = queue.shift(); running++; k.load().finally(() => { running--; pump(); }); } };
  const io = new IntersectionObserver((es) => {
    for (const e of es) { if (!e.isIntersecting) continue; const k = cards.find((x) => x.el === e.target); if (k && !k.loaded && !queue.includes(k)) queue.push(k); io.unobserve(e.target); }
    pump();
  }, { root: grid, rootMargin: '300px' });
  cards.forEach((k) => io.observe(k.el));
  updateCount();
  setTimeout(() => { const b = box && box.querySelector('.fr-src'); if (b) b.focus({ preventScroll: true }); }, 30);
  return { close, apply, draft, cards };
}

module.exports = { openFramingReview };
