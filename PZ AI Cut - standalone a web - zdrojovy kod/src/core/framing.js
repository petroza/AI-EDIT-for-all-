'use strict';
/* Rámování záběru v sekvenci na výšku / čtverci (Kontrola výřezu po záběrech) – společná geometrie pro náhled v monitoru
 * (src/ui/player.js), export desktop (src/core/exporter.js, ffmpeg) a export web (web/export-web.js, canvas).
 *
 *   clip.frame = undefined                 – běžný výřez: fit/scale/posX/posY (Auto Reframe podle obličeje)
 *   clip.frame = { mode: 'fit' }           – celý záběr (16:9) uprostřed, pod ním týž záběr rozmazaný přes celou plochu
 *   clip.frame = { mode: 'split', a, b }   – dvě osoby nad sebou: a = horní půlka, b = dolní; {x, y} = střed výřezu
 *                                            ve zdroji (0..1), w = šířka výřezu jako díl šířky zdroje (0..1)
 *   clip.frameAuto = { posX, posY, scale, fit } – výřez z Auto Reframe před první ruční změnou (Automaticky / vrátit) */

const MODES = ['fit', 'split'];

function modeOf(clip) {
  const f = clip && clip.frame;
  return f && MODES.includes(f.mode) ? f.mode : null;
}

/** Fit pro rozměr obrazu: celý záběr = 'contain', jinak to, co má klip. */
function fitOf(clip) { return modeOf(clip) === 'fit' ? 'contain' : clip.fit; }

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Konečné číslo v [a, b], jinak výchozí d (projekt z cizí ruky – hodnoty jdou do filtru ffmpeg). */
const num = (v, a, b, d) => { const n = typeof v === 'number' ? v : NaN; return Number.isFinite(n) ? clamp(n, a, b) : d; };
function cleanHalf(h, dx) { h = h && typeof h === 'object' ? h : {}; return { x: num(h.x, 0, 1, dx), y: num(h.y, 0, 1, 0.4), w: num(h.w, 0.1, 1, 0.42) }; }
/** Vyčištěné clip.frame (sanitize při načtení projektu); null = běžný výřez. */
function cleanFrame(f) {
  if (!f || typeof f !== 'object' || !MODES.includes(f.mode)) return null;
  if (f.mode === 'fit') return { mode: 'fit' };
  return { mode: 'split', a: cleanHalf(f.a, 0.3), b: cleanHalf(f.b, 0.7) };
}

/** Výška horní / dolní půlky rozděleného obrazu (sudé, ať sedí ffmpeg). */
function halves(H) { const h1 = Math.round(H / 4) * 2; return [h1, H - h1]; }

/** Výřez ve zdroji (iw×ih) pro půlku dw×dh: {sx, sy, sw, sh} v pixelech zdroje. */
function splitRect(half, iw, ih, dw, dh) {
  const A = dw / dh;
  half = cleanHalf(half, 0.5);
  let sw = half.w * iw, sh = sw / A;
  if (sh > ih) { sh = ih; sw = sh * A; }
  if (sw > iw) { sw = iw; sh = sw / A; }
  const cx = half.x * iw, cy = half.y * ih;
  const sx = clamp(cx - sw / 2, 0, iw - sw), sy = clamp(cy - sh / 2, 0, ih - sh);
  return { sx, sy, sw, sh };
}

/** Výchozí rozdělení: dvě tváře (z detekce, x/y/w jako díl zdroje) seřazené zleva, jinak třetiny obrazu. */
function defaultSplit(faces) {
  const f = (faces || []).slice().sort((p, q) => q.w - p.w).slice(0, 2).sort((p, q) => p.x - q.x);
  const half = (x, y, fw) => ({ x, y: y != null ? clamp(y + 0.08, 0, 1) : 0.4, w: fw ? clamp(fw * 5, 0.28, 0.7) : 0.42 }); // hlava a ramena, ne jen obličej
  if (f.length === 2) return { mode: 'split', a: half(f[0].x, f[0].y, f[0].w), b: half(f[1].x, f[1].y, f[1].w) };
  return { mode: 'split', a: half(0.3), b: half(0.7) };
}

/**
 * Vykreslí snímek klipu se speciálním rámováním do 2D kontextu W×H (náhled, web export). img = canvas/video/VideoFrame
 * se skutečnými rozměry iw×ih. Vrací false, když klip nemá speciální režim (volající kreslí běžně).
 */
function drawFramed(ctx, img, iw, ih, clip, W, H, alpha = 1) {
  const mode = modeOf(clip);
  if (!mode || !iw || !ih) return false;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (mode === 'fit') {
    // pozadí: týž záběr přes celou plochu, zmenšený na osminu (rozmazání) a ztmavený – stejně jako ffmpeg v exportu
    const bw = Math.max(2, Math.round(W / 8)), bh = Math.max(2, Math.round(H / 8));
    const sm = blurCanvas(bw, bh);
    const sx = sm.getContext('2d');
    const kc = Math.max(bw / iw, bh / ih);
    sx.filter = `blur(${Math.max(0.4, bw / 60).toFixed(2)}px)`; // jako gblur sigma 2 na 1/8 šířky v exportu
    sx.drawImage(img, (bw - iw * kc) / 2, (bh - ih * kc) / 2, iw * kc, ih * kc);
    sx.filter = 'none';
    ctx.drawImage(sm, 0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 0, W, H);
    const k = Math.min(W / iw, H / ih) * (clip.scale || 1);
    ctx.drawImage(img, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k);
  } else {
    const [h1, h2] = halves(H);
    const ra = splitRect(clip.frame.a, iw, ih, W, h1), rb = splitRect(clip.frame.b, iw, ih, W, h2);
    ctx.drawImage(img, ra.sx, ra.sy, ra.sw, ra.sh, 0, 0, W, h1);
    ctx.drawImage(img, rb.sx, rb.sy, rb.sw, rb.sh, 0, h1, W, h2);
  }
  ctx.restore();
  return true;
}
let blurCv = null;
function blurCanvas(w, h) {
  if (!blurCv) blurCv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : document.createElement('canvas');
  if (blurCv.width !== w) blurCv.width = w;
  if (blurCv.height !== h) blurCv.height = h;
  blurCv.getContext('2d').clearRect(0, 0, w, h);
  return blurCv;
}

/**
 * ffmpeg filtr pro speciální rámování (desktop export) – navazuje na `pre` (odstranění prokládání, fps) a končí formátem.
 * tag odliší popisky, když jsou v jednom filter_complex dva klipy (Cross Dissolve). null = běžný režim.
 */
function ffmpegFilter(clip, iw, ih, W, H, pix, pre, tag = '') {
  const mode = modeOf(clip);
  if (!mode) return null;
  const ev = (v) => Math.max(2, Math.round(v / 2) * 2);
  const L = (n) => `[pz${n}${tag}]`;
  if (mode === 'fit') {
    const bw = ev(W / 8), bh = ev(H / 8);
    const kc = Math.max(bw / iw, bh / ih);
    const k = Math.min(W / iw, H / ih) * num(clip.scale, 0.05, 20, 1);
    const fw = Math.min(W, ev(iw * k)), fh = Math.min(H, ev(ih * k));
    return `${pre}split=2${L('a')}${L('b')};` +
      `${L('a')}scale=${ev(iw * kc)}:${ev(ih * kc)},crop=${bw}:${bh},gblur=sigma=2,scale=${W}:${H}:flags=bicubic,eq=brightness=-0.09,setsar=1${L('g')};` +
      `${L('b')}scale=${fw}:${fh}:flags=bicubic,setsar=1${L('f')};` +
      `${L('g')}${L('f')}overlay=${Math.round((W - fw) / 2)}:${Math.round((H - fh) / 2)},setsar=1,format=${pix}`;
  }
  const [h1, h2] = halves(H);
  const ra = splitRect(clip.frame.a, iw, ih, W, h1), rb = splitRect(clip.frame.b, iw, ih, W, h2);
  const cr = (r) => `crop=${Math.max(2, Math.floor(r.sw))}:${Math.max(2, Math.floor(r.sh))}:${Math.round(r.sx)}:${Math.round(r.sy)}`;
  return `${pre}split=2${L('a')}${L('b')};` +
    `${L('a')}${cr(ra)},scale=${W}:${h1}:flags=bicubic,setsar=1${L('t')};` +
    `${L('b')}${cr(rb)},scale=${W}:${h2}:flags=bicubic,setsar=1${L('u')};` +
    `${L('t')}${L('u')}vstack=inputs=2,setsar=1,format=${pix}`;
}

/** Běžný výřez: posX, kterým se bod x (0..1 šířky zdroje) dostane doprostřed obrazu W (fit 'cover'). */
function posXFor(x, iw, ih, W, H, scale = 1) {
  const k = Math.max(W / iw, H / ih) * (scale || 1), sw = iw * k;
  if (sw <= W + 0.5) return 0;
  return clamp((x * sw - W / 2) / ((sw - W) / 2) - 1, -1, 1);
}
/** Opak posXFor: viditelný úsek zdroje [x0, x1] (0..1) při daném výřezu klipu. */
function visibleSpan(clip, iw, ih, W, H) {
  const fit = fitOf(clip);
  const base = fit === 'cover' ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
  const k = base * (clip.scale || 1), sw = iw * k, sh = ih * k;
  const left = sw >= W ? (W - sw) / 2 * (1 + (clip.posX || 0)) : (W - sw) / 2;
  const top = sh >= H ? (H - sh) / 2 * (1 + (clip.posY || 0)) : (H - sh) / 2;
  return { x0: clamp(-left / sw, 0, 1), x1: clamp((W - left) / sw, 0, 1), y0: clamp(-top / sh, 0, 1), y1: clamp((H - top) / sh, 0, 1) };
}

/** Zapamatovat automatický výřez před první ruční změnou. */
function rememberAuto(clip) {
  if (!clip.frameAuto) clip.frameAuto = { posX: clip.posX || 0, posY: clip.posY || 0, scale: clip.scale || 1, fit: clip.fit || 'cover' };
}
/** Vrátit automatický výřez (Automaticky). */
function resetToAuto(clip) {
  if (clip.frameAuto) Object.assign(clip, { posX: clip.frameAuto.posX, posY: clip.frameAuto.posY, scale: clip.frameAuto.scale, fit: clip.frameAuto.fit });
  delete clip.frame; delete clip.frameAuto;
}
const isChanged = (clip) => !!(clip.frameAuto || modeOf(clip));

module.exports = { cleanFrame, modeOf, fitOf, halves, splitRect, defaultSplit, drawFramed, ffmpegFilter, posXFor, visibleSpan, rememberAuto, resetToAuto, isChanged };
