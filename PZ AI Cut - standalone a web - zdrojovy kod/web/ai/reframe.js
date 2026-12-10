'use strict';
/* Výřez pro sítě (9:16, 4:5, 1:1) podle obličeje – webová obdoba Auto Reframe z desktopu (pmcp-api.reframeSequence).
 * Vše běží v prohlížeči: snímky dekóduje WebCodecs (engine/decode), obličeje hledá MediaPipe Face Detector
 * (model ~230 kB z CDN, jen poprvé). Nic se neodesílá.
 *   1) střih kamery uvnitř klipu (porovnání zmenšených snímků) → klip se rozřízne (jen obraz)
 *   2) v každém záběru obličeje (celý snímek + menší díly, aby se našly i malé tváře v širokém záběru)
 *   3) jeden obličej → na něj; víc → ten, komu se víc hýbou ústa (mluví); nerozhodné → větší (blíž ke kameře)
 *   4) clip.posX tak, aby obličej byl uprostřed výřezu */
const { VideoSource } = require('../engine/decode');
const E = require('../../src/core/edit');
const { clipEnd, holdOf, holdInOf } = require('../../src/core/model');

const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
const AW = 1280; // šířka, na kterou se snímky zmenší pro analýzu

/** ES modul z CDN. V desktopu (Electron, require) by import() šel přes Node, který https neumí → přes <script type=module>. */
function importModule(url) {
  const electron = typeof process !== 'undefined' && process.versions && process.versions.electron;
  if (!electron) return import(/* webpackIgnore: true */ url);
  // desktop: MediaPipe přes pevný modul src/mp-loader.mjs (CSP bez vložených skriptů – bezpečnost S12)
  if (url === MP + '/vision_bundle.mjs') {
    if (window.__pzMediaPipe) return Promise.resolve(window.__pzMediaPipe);
    return new Promise((resolve, reject) => {
      const done = () => { window.removeEventListener('pz-mediapipe', done); resolve(window.__pzMediaPipe); };
      window.addEventListener('pz-mediapipe', done);
      const s = document.createElement('script');
      s.type = 'module';
      s.src = 'mp-loader.mjs';
      s.onerror = () => reject(new Error('Cannot load ' + url));
      setTimeout(() => { if (!window.__pzMediaPipe) reject(new Error('Loading ' + url + ' timed out')); }, 60000);
      document.head.appendChild(s);
    });
  }
  return new Promise((resolve, reject) => {
    const key = '__pzImport' + Math.random().toString(36).slice(2);
    window[key] = { resolve, reject };
    const s = document.createElement('script');
    s.type = 'module';
    // statický import zpracuje přímo prohlížeč (dynamický import() Electron s nodeIntegration posílá do Node)
    s.textContent = `import * as M from ${JSON.stringify(url)}; window[${JSON.stringify(key)}].resolve(M); delete window[${JSON.stringify(key)}];`;
    s.onerror = () => reject(new Error('Cannot load ' + url));
    window.addEventListener('error', function onErr(e) { if (e && e.filename && e.filename.startsWith(url.split('/').slice(0, 3).join('/'))) { window.removeEventListener('error', onErr); reject(new Error(e.message)); } });
    setTimeout(() => { if (window[key]) reject(new Error('Loading ' + url + ' timed out')); }, 60000);
    document.head.appendChild(s);
  });
}

let detP = null;
function detector() {
  if (!detP) {
    detP = (async () => {
      const { FilesetResolver, FaceDetector } = await importModule(MP + '/vision_bundle.mjs');
      const fs = await FilesetResolver.forVisionTasks(MP + '/wasm');
      const opts = (delegate) => ({ baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 });
      try { return await FaceDetector.createFromOptions(fs, opts('GPU')); } catch (e) { return FaceDetector.createFromOptions(fs, opts('CPU')); }
    })();
    detP.catch(() => { detP = null; });
  }
  return detP;
}

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/** Snímek zdroje v čase t zmenšený na šířku AW. */
async function grab(src, t, cv) {
  const f = await src.frameAt(t);
  try { cv.getContext('2d').drawImage(f, 0, 0, cv.width, cv.height); } finally { f.close(); }
  return cv;
}
function grayOf(cv, w, h) {
  const tmp = canvas(w, h), x = tmp.getContext('2d', { willReadFrequently: true });
  x.drawImage(cv, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return g;
}
const meanDiff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

/* ---------- obličeje ---------- */
function tiles(W, H) {
  const g = [];
  for (const [s, st] of [[Math.min(H, W), Math.round(Math.min(H, W) * 0.39)], [480, 200], [320, 140], [240, 110]]) {
    if (s > H) continue;
    for (let y = 0; y < H - s + st; y += st) for (let x = 0; x < W - s + st; x += st) g.push([Math.min(x, W - s), Math.min(y, H - s), s]);
  }
  return g;
}
/** Obličeje ve snímku: [{x, y, w, score, n}] v pixelech analyzovaného snímku (shluky detekcí z dílů). */
async function facesIn(cv) {
  const det = await detector();
  const W = cv.width, H = cv.height, raw = [];
  const tile = canvas(1, 1), tx = tile.getContext('2d');
  const run = (x0, y0, s, w = s, h = s) => {
    tile.width = w; tile.height = h; tx.drawImage(cv, x0, y0, w, h, 0, 0, w, h);
    for (const d of det.detect(tile).detections) {
      const b = d.boundingBox, sc = d.categories[0].score;
      if (sc < (s <= 320 ? 0.6 : 0.5)) continue;
      raw.push({ x: x0 + b.originX + b.width / 2, y: y0 + b.originY + b.height / 2, w: b.width, score: sc });
    }
  };
  run(0, 0, W, W, H);
  const big = raw.some((f) => f.w > W * 0.09 && f.score > 0.85);
  for (const [x, y, s] of tiles(W, H)) { if (big && s < 480) continue; run(x, y, s); }
  // shluky: detekce stejné tváře z různých dílů
  const cl = [];
  for (const f of raw.sort((a, b) => b.score - a.score)) {
    const c = cl.find((k) => Math.abs(k.x - f.x) < Math.max(k.w, f.w) * 0.6 && Math.abs(k.y - f.y) < Math.max(k.w, f.w) * 0.6);
    if (c) { c.n++; c.sx += f.x * f.score; c.sy += f.y * f.score; c.ss += f.score; c.ws.push(f.w); } else cl.push({ x: f.x, y: f.y, w: f.w, score: f.score, n: 1, sx: f.x * f.score, sy: f.y * f.score, ss: f.score, ws: [f.w] });
  }
  return cl.map((c) => ({ x: c.sx / c.ss, y: c.sy / c.ss, w: c.ws.sort((a, b) => a - b)[c.ws.length >> 1], score: c.score, n: c.n }))
    .filter((c) => c.score >= 0.8 || (c.n >= 2 && c.score >= 0.7));
}

/** Pohyb úst vůči pohybu hlavy (čelo) mezi dvěma snímky – kdo mluví, má vyšší poměr. */
function mouthMotion(ga, gb, W, f) {
  const reg = (x0, y0, w, h) => {
    let s = 0, n = 0;
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(ga.length / W, y0 + h); y++) for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, x0 + w); x++) { s += Math.abs(ga[y * W + x] - gb[y * W + x]); n++; }
    return n ? s / n : 0;
  };
  const m = reg(f.x - f.w * 0.3, f.y + f.w * 0.15, f.w * 0.6, f.w * 0.35);
  const h = reg(f.x - f.w * 0.3, f.y - f.w * 0.45, f.w * 0.6, f.w * 0.3);
  return m / (h + 1);
}

/** Střed záběru [t0, t1) zdroje: { x: 0..1 vodorovně, how } nebo null (bez obličeje). */
async function shotTarget(src, t0, t1, ah) {
  const cv = canvas(AW, ah);
  const d = t1 - t0, n = d > 3 ? 3 : d > 1 ? 2 : 1;
  const all = [];
  for (let i = 0; i < n; i++) {
    const t = t0 + d * (i + 1) / (n + 1);
    for (const f of await facesIn(await grab(src, t, cv))) all.push({ ...f, t });
  }
  if (!all.length) return null;
  // stejná tvář na víc snímcích → jedna osoba (podle vodorovné polohy)
  const ppl = [];
  for (const f of all.sort((a, b) => b.w - a.w)) {
    const p = ppl.find((q) => Math.abs(q.x - f.x) < Math.max(q.w, f.w) * 0.8);
    if (p) { p.xs.push(f.x); p.hits++; } else ppl.push({ x: f.x, y: f.y, w: f.w, xs: [f.x], hits: 1, t: f.t });
  }
  for (const p of ppl) p.x = p.xs.sort((a, b) => a - b)[p.xs.length >> 1];
  ppl.sort((a, b) => b.w - a.w);
  if (ppl.length === 1 || ppl[0].w >= ppl[1].w * 1.6) return { x: ppl[0].x / AW, how: 'face' };
  // víc podobně velkých tváří (široký záběr): kdo mluví – pohyb úst na 3 dvojicích snímků 0,12 s od sebe
  const cand = ppl.slice(0, 3), score = cand.map(() => 0);
  const gw = AW, gh = ah;
  for (let i = 0; i < 3; i++) {
    const t = t0 + d * (i + 1) / 4;
    if (t + 0.12 >= t1) continue;
    const ga = grayOf(await grab(src, t, cv), gw, gh), gb = grayOf(await grab(src, t + 0.12, cv), gw, gh);
    cand.forEach((p, k) => { score[k] += mouthMotion(ga, gb, gw, p); });
  }
  const order = cand.map((p, k) => k).sort((a, b) => score[b] - score[a]);
  if (score[order[0]] > score[order[1]] * 1.15) return { x: cand[order[0]].x / AW, how: 'speaker' };
  return { x: cand[0].x / AW, how: 'largest' };
}

/* ---------- střihy kamery ---------- */
/** Časy střihů kamery ve zdroji v [a, b) – porovnání snímků po 0,5 s, upřesnění půlením na snímek. */
async function cameraCuts(src, a, b, fps, ah, stepS = 0.5) {
  const cv = canvas(AW, ah), SW = 64, SH = Math.round(64 * ah / AW);
  const thumb = async (t) => grayOf(await grab(src, t, cv), SW, SH);
  const step = stepS, cuts = [];
  let pt = a + 0.01, pg = await thumb(pt); // 1. snímek úseku – střih hned za ním (a + 0,04) se jinak neviděl (fuzz 10. 12.)
  // vzorky po kroku a navíc poslední snímek úseku (b − 0,02 s leží v něm) – jinak střih v posledním snímku klipu nikdo
  // neviděl a soused k němu přidal další snímky cizího záběru (AI tok 10. 12., test/edge-flash.js)
  const ts = [];
  for (let t = a + step; t < b - 0.04; t += step) ts.push(t);
  if (b - 0.02 > (ts.length ? ts[ts.length - 1] : pt) + 0.01) ts.push(b - 0.02);
  for (const t of ts) {
    const g = await thumb(t);
    if (meanDiff(pg, g) > 16) {
      // půlení mezi pt a t na přesnost jednoho snímku
      let lo = pt, hi = t, glo = pg;
      while (hi - lo > 0.9 / fps) { // < 1 snímek: mezi lo a hi je jediná hranice snímků
        const mid = (lo + hi) / 2, gm = await thumb(mid);
        if (meanDiff(glo, gm) > 16) hi = mid; else { lo = mid; glo = gm; }
      }
      // adaptivní potvrzení (jako AdaptiveDetector v PySceneDetect): skutečný střih je ostrý skok mezi dvěma sousedními snímky
      // a okolní snímky se mezi sebou hýbou výrazně míň. Rychlý pohyb (taneční záběry, reportážní střih rukou) má velké rozdíly
      // všude – tam se „střih“ nehlásí (ČT24 Interview: 8–10 po snímku, skutečný střih 40+)
      const gh = await thumb(hi);
      const dCut = meanDiff(glo, gh);
      let ctx = 0;
      try {
        if (lo - 1 / fps > a - 1e-6) ctx = Math.max(ctx, meanDiff(await thumb(lo - 1 / fps), glo));
        if (hi + 1 / fps < b + 0.5) ctx = Math.max(ctx, meanDiff(gh, await thumb(hi + 1 / fps)));
      } catch (e) { /* konec souboru – bez okolí */ }
      if (dCut <= 16 || dCut < 2.2 * Math.max(ctx, 3)) {
        // půlení v pohybu zabloudí (rozdíl vůči glo roste i bez střihu) – projít snímky mezi vzorky po jednom a vzít nejostřejší skok
        const n = Math.max(2, Math.round((t - pt) * fps));
        const gs = [pg];
        for (let k = 1; k <= n; k++) gs.push(k === n ? g : await thumb(pt + k / fps));
        const dd = gs.slice(1).map((x, i) => meanDiff(gs[i], x));
        let kb = 0; dd.forEach((v, i) => { if (v > dd[kb]) kb = i; });
        const near = Math.max(dd[kb - 1] || 0, dd[kb + 1] || 0, 3);
        if (dd[kb] > 16 && dd[kb] >= 2.2 * near) {
          const tk = pt + (kb + 1) / fps; // snímek za skokem
          let f1 = tk; try { const f = await src.frameAt(tk); f1 = f.timestamp / 1e6; f.close(); } catch (e) { /* bez zaokrouhlení */ }
          cuts.push(f1);
        }
        pt = t; pg = g; continue;
      }
      // začátek snímku, který v čase hi je vidět (hi leží uvnitř prvního snímku nového záběru): bez zaokrouhlení dolů se řez
      // posunul na další hranici snímku a první snímek nového záběru dostal výřez starého (kolo 7: 6 z 9 střihů o snímek pozdě)
      let f0 = hi;
      try { const f = await src.frameAt(hi); f0 = f.timestamp / 1e6; f.close(); } catch (e) { f0 = Math.floor((hi + 1e-4) * fps) / fps; }
      cuts.push(f0 > lo + 1e-4 && f0 <= hi + 1e-4 ? f0 : hi);
    }
    pt = t; pg = g;
  }
  return cuts;
}

/**
 * Přerámuje video klipy sekvence (už s cílovým rozměrem a fit 'cover') podle obličejů.
 * @param app       window.TN.app (project.edit, mediaById)
 * @param seq       sekvence
 * @param fileOf    (media) => File
 * @param progress  (text, p) => void
 */
async function reframeSequence(app, seq, fileOf, progress = () => {}, only = null) {
  const p = app.project;
  const W = seq.width, H = seq.height;
  const plan = []; // { track, clip, cuts:[src times], shots:[{in,out,x}] }
  const vclips = [];
  // only = Set id klipů (úsek přidaný do hotové sekvence 9:16/4:5) – ostatní klipy a jejich výřez zůstanou
  seq.tracks.video.forEach((track) => track.clips.forEach((clip) => { if (!only || only.has(clip.id)) vclips.push({ track, clip }); }));
  let done = 0, faced = 0, splits = 0;
  const srcs = new Map();
  try {
    for (const { track, clip } of vclips) {
      progress(`Reframing: finding faces (${done + 1}/${vclips.length})`, done / vclips.length);
      const m = p.mediaById(clip.mediaId);
      if (!m || !m.hasVideo || !m.width) { done++; continue; }
      const k = Math.max(W / m.width, H / m.height) * (clip.scale || 1);
      if (m.width * k <= W + 1) { done++; continue; } // nic k posouvání (zdroj není širší než výřez)
      let src = srcs.get(m.id);
      if (!src) { src = await VideoSource.open(fileOf(m)); srcs.set(m.id, src); }
      const ah = Math.round(AW * m.height / m.width / 2) * 2;
      // zopakovaný začátek / konec (holdIn / hold) mají ve zdroji cizí záběr – střih kamery v nich nehledat
      const cuts = clip.out - clip.in > 1.2 ? await cameraCuts(src, clip.in + holdInOf(clip), clip.out - holdOf(clip), m.fps || 25, ah) : [];
      const bounds = [clip.in, ...cuts, clip.out];
      const shots = [];
      for (let i = 0; i < bounds.length - 1; i++) {
        const tg = await shotTarget(src, bounds[i], bounds[i + 1], ah);
        shots.push({ in: bounds[i], out: bounds[i + 1], x: tg ? tg.x : null });
      }
      plan.push({ track, clip, k, iw: m.width, shots, src, ah, m, file: fileOf(m) });
      done++;
    }
    await edgeFragments(plan, seq);
  } finally { for (const s of srcs.values()) s.close(); }
  progress('', 1);
  const posFor = (x, iw, k) => {
    const sw = iw * k;
    const px = x * sw - W / 2;
    return Math.max(-1, Math.min(1, px / ((sw - W) / 2) - 1));
  };
  let merged = 0;
  p.edit('AI: Reframe for ' + W + '×' + H, () => {
    // zbytky záběru na kraji klipu (pár snímků před/za střihem kamery) převezme sousední klip – jinak ve výsledku bliknou
    for (const e of plan) {
      if (e.head) {
        const { d } = e.head;
        trimSeqHead(seq, d);
        e.shots.shift(); e.shots[0].in = e.clip.in;
        merged++;
      }
      if (e.foot) {
        trimSeqFoot(seq, e.clip, e.foot.d);
        e.shots.pop(); e.shots[e.shots.length - 1].out = e.clip.out;
        merged++;
      }
      if (e.lead) {
        const { prev, d } = e.lead;
        prev.clip.out += d; prev.shots[prev.shots.length - 1].out += d; prev.clip.linkId = null;
        e.clip.in += d; e.clip.start += d; e.clip.linkId = null;
        e.shots.shift(); e.shots[0].in = e.clip.in;
        merged++;
      }
      if (e.tail) {
        const { next, d } = e.tail;
        next.clip.in -= d; next.clip.start -= d; next.shots[0].in -= d; next.clip.linkId = null;
        e.clip.out -= d; e.clip.linkId = null;
        e.shots.pop(); e.shots[e.shots.length - 1].out = e.clip.out;
        merged++;
      }
    }
    for (const { track, clip, k, iw, shots, m: pm } of plan) {
      let cur = clip;
      shots.forEach((s, i) => {
        if (i > 0) {
          const at = E.cutOnTimeline(seq, clip, s.in, pm && pm.fps);
          const right = E.splitClip(seq, track, cur, at);
          if (!right) return;
          right.linkId = null; // rozříznutý jen obraz – zvuk zůstává v celku
          // ani levý kus nesmí zůstat propojený se zvukem celého klipu: Delete na něm smazal zvuk celé sekvence (kolo 7)
          cur.linkId = null;
          splits++;
          cur = right;
        }
        if (s.x !== null) { cur.posX = posFor(s.x, iw, k); faced++; }
      });
    }
    E.relinkAV(seq);
  });
  syncRepeats(seq);
  return { clips: vclips.length, splits, faced, merged, shots: plan.reduce((a, x) => a + x.shots.length, 0) };
}

const MIN_SHOT = 0.5;
/** Je ve zvuku [a, a + d + 0,03 s] ticho (pod prahem 15 dB pod řečí následujících 8 s)? */
async function quietHead(file, a, d) {
  try {
    const T = require('./transcripts');
    const thr = (await T.speechLevel(file, a, a + 8)) * Math.pow(10, -15 / 20);
    const x = await T.audio16k(file, a, a + d + 0.06);
    for (let u = a + 0.015; u <= a + d + 0.03; u += 0.01) { const v = T.rmsWin(x, a, u, 0.03); if (v !== null && v > thr) return false; }
    return true;
  } catch (e) { return false; }
}
/** Zkrátit konec sekvence o d s (klip na konci obrazu a zvuk, který s ním končí). */
function trimSeqFoot(seq, clip, d) {
  const end = clipEnd(clip);
  for (const kind of ['video', 'audio']) for (const tr of seq.tracks[kind]) for (const c of tr.clips) {
    if (Math.abs(clipEnd(c) - end) < 0.02) c.out -= d;
  }
  seq.captions = (seq.captions || []).map((c) => c.end > end - d ? Object.assign({}, c, { end: Math.max(c.start + 0.05, end - d) }) : c);
}
/** Prodloužit konec sekvence o d s (klip na konci obrazu a zvuk, který s ním končí) – do pauzy za posledním slovem. */
function extendSeqFoot(seq, clip, d) {
  const end = clipEnd(clip);
  for (const kind of ['video', 'audio']) for (const tr of seq.tracks[kind]) for (const c of tr.clips) {
    if (Math.abs(clipEnd(c) - end) < 0.02) c.out += d;
  }
}
/** Klip jde zkrátit o kousek na kraji se sunutím následujících (ripple), jen když nic nepřesahuje přes jeho hranice:
 *  ostatní klipy všech stop leží celé před ním nebo celé za ním; klipy přesně na jeho úseku (propojený zvuk) se zkracují s ním. */
function canRipple(seq, clip) {
  const a = clip.start, b = clipEnd(clip);
  for (const kind of ['video', 'audio']) for (const tr of seq.tracks[kind]) for (const c of tr.clips) {
    if (c === clip) continue;
    const same = Math.abs(c.start - a) < 0.02 && Math.abs(clipEnd(c) - b) < 0.02;
    if (!same && !(clipEnd(c) <= a + 1e-6 || c.start >= b - 1e-6)) return false;
  }
  return true;
}
/** Ořez d s na začátku (side 'head') / konci ('tail') klipu i jeho zvuku; vše za ním se posune o d dřív. Jen kousek BEZ řeči. */
function rippleTrim(seq, clip, side, d) {
  const a = clip.start, b = clipEnd(clip);
  for (const kind of ['video', 'audio']) for (const tr of seq.tracks[kind]) for (const c of tr.clips) {
    if (Math.abs(c.start - a) < 0.02 && Math.abs(clipEnd(c) - b) < 0.02) { if (side === 'head') c.in += d; else c.out -= d; }
    else if (c.start >= b - 1e-6) c.start -= d;
  }
  seq.captions = (seq.captions || []).map((c) => c.start >= b - 1e-6 ? Object.assign({}, c, { start: c.start - d, end: c.end - d }) : c);
  seq.markers = (seq.markers || []).map((mk) => (mk.time || 0) >= b - 1e-6 ? Object.assign({}, mk, { time: mk.time - d }) : mk);
}
/** Odstřihnout prvních d s celé sekvence (všechny stopy, titulky, značky) – zbytek jiného záběru na úplném začátku. */
function trimSeqHead(seq, d) {
  for (const kind of ['video', 'audio']) for (const tr of seq.tracks[kind]) {
    for (const c of tr.clips) {
      if (c.start < d - 1e-6) { const cut = d - c.start; c.in += cut; c.start = 0; } else c.start -= d;
    }
    tr.clips = tr.clips.filter((c) => c.out - c.in > 1e-3);
  }
  seq.captions = (seq.captions || []).map((c) => Object.assign({}, c, { start: Math.max(0, c.start - d), end: c.end - d })).filter((c) => c.end > 0.05);
  seq.markers = (seq.markers || []).map((mk) => Object.assign({}, mk, { time: Math.max(0, (mk.time || 0) - d) }));
} // kratší záběr na kraji klipu = probliknutí (kolo 7: zbytky 0,36–0,40 s divák vidí jako blik)

/**
 * Najde zbytky záběru kratší než MIN_SHOT na začátku (lead) / konci (tail) klipu a ověří, že je převezme sousední
 * klip na stejné stopě: jeho obraz se o tolik prodlouží (zvuk zůstává – vznikne J/L-střih o pár snímků) a v prodloužení
 * není další střih kamery. Výsledek zapíše do položek plánu (e.lead / e.tail = { prev|next, d }).
 */
async function edgeFragments(plan, seq) {
  const fps = seq.fps || 25, tol = 0.5 / fps;
  const cv = new Map();
  const thumb = async (e, t) => {
    if (!cv.has(e.ah)) cv.set(e.ah, canvas(AW, e.ah));
    const SW = 64, SH = Math.round(64 * e.ah / AW);
    return grayOf(await grab(e.src, t, cv.get(e.ah)), SW, SH);
  };
  const same = async (e, a, b) => meanDiff(await thumb(e, a), await thumb(e, b)) <= 16;
  // klidný záběr (celek se sedícími lidmi): kousek [t, t+d] se skoro nehýbe → když se začátek / konec zopakuje, nikdo to nepozná.
  // Rozhovor 3 min: klip 14 začínal 10 snímky detailu, pak celek – zopakovat 10 snímků celku je lepší než krátký detail
  const calm = async (e, t, d) => {
    const a = await thumb(e, t), b = await thumb(e, t + d / 2), c = await thumb(e, t + d - 0.04);
    return Math.max(meanDiff(a, b), meanDiff(a, c), meanDiff(b, c)) <= 5;
  };
  const HOLD_S = 0.22, REPEAT_MAX_S = 0.5; // sekundy (ne snímky – 50 fps by jinak dostalo poloviční limit): do 0,22 s vždy, do 0,5 s jen v klidném záběru
  const fps0 = fps;
  const shortFirst = (q) => q.shots.length > 1 && Math.round((q.shots[0].out - q.shots[0].in) * fps0) / fps0 < MIN_SHOT;
  const shortLast = (q) => { const s = q.shots; return s.length > 1 && Math.round((s[s.length - 1].out - s[s.length - 1].in) * fps0) / fps0 < MIN_SHOT; };
  for (const e of plan) {
    const sh = e.shots;
    if (sh.length < 2) continue;
    const d0 = Math.round((sh[0].out - sh[0].in) * fps) / fps;
    if (d0 > 0 && d0 < MIN_SHOT) {
      const prev = plan.find((q) => q !== e && q.track === e.track && Math.abs(clipEnd(q.clip) - e.clip.start) < tol);
      const prevReal = e.track.clips.find((c) => c !== e.clip && Math.abs(clipEnd(c) - e.clip.start) < tol); // i mimo plán (revize #6)
      // obraz předchozího záběru by běžel pod začátkem nové repliky – jen když tam není řeč, nebo jde o ≤ 3 snímky
      // (kolo 8, kontrolor: 0,27 s řeči „Takže“ pod cizími rty)
      const lipsOk = (d) => d <= HOLD_S || !e.file ? true : quietHead(e.file, e.clip.in, d); // ≤ 5 snímků: bleskající záběr je horší než obraz o zlomek s napřed (AI tok S2: 4 snímky celku)
      // b-roll na vyšší stopě bez souseda (kontrolor S5: 7 snímků celku na začátku klipu na V2): zbytek odstřihnout,
      // pod ním je vidět spodní stopa
      const ti0 = seq.tracks.video.indexOf(e.track);
      if (!prev && !prevReal && ti0 > 0 && E.topBelow(seq, ti0, e.clip.start + tol)) e.cutHead = { d: d0 };
      else if (prev && !prev.tail && !shortLast(prev) && prev.clip.out + d0 <= (prev.m.duration || 0) - 0.05 &&
          await same(prev, prev.clip.out - 0.04, prev.clip.out + d0 - 0.02) && await lipsOk(d0)) e.lead = { prev, d: d0 };
      // úplný začátek sekvence (není soused, který by zbytek převzal): zbytek se odstřihne i se zvukem a sekvence se posune,
      // jen když v něm není řeč (kolo 8, redaktorka: video 4:5 začínalo 2 snímky moderátorky)
      else if (!prev && e.clip.start < tol && e.file && await quietHead(e.file, e.clip.in, d0)) e.head = { d: d0 };
      // úplný začátek pod řečí (odstřihnout nejde, soused není): prvních pár snímků = další snímky téhož záběru (holdIn) –
      // jako zopakovaný konec; jen ≤ 5 snímků (AI tok S11: upoutávka z panelu začínala 3 snímky celku)
      // a stejně kdekoli uprostřed, když soused zbytek převzít nemůže (sám má na kraji cizí záběr, je mimo plán, střih kamery
      // v prodloužení, řeč) – AI tok 10. 12.: 3 snímky moderátorky na začátku klipu za krátkým klipem
      else if (!holdInOf(e.clip) && (d0 <= HOLD_S || (d0 <= REPEAT_MAX_S && await calm(e, e.clip.in + d0, d0)))) e.headRepeat = { d: d0 };
      // delší kousek cizího záběru v pohybu (fuzz 10. 12.: 6 snímků detailu na začátku klipu): pod ním není řeč → odstřihnout
      // i se zvukem (ticho před replikou) a zbytek posunout; s řečí pod ním to nejde, zůstane varování z kontroly
      else if (!holdInOf(e.clip) && e.file && canRipple(seq, e.clip) && await quietHead(e.file, e.clip.in, d0)) e.rippleHead = { d: d0 };
    }
    const L = sh[sh.length - 1];
    const d1 = Math.round((L.out - L.in) * fps) / fps;
    // konec už má zopakované snímky (hold) – zbytek ve zdroji tam je, ale vidět není
    if (d1 > 0 && d1 < MIN_SHOT && !holdOf(e.clip) && !((e.lead || e.head || e.headRepeat || e.cutHead) && sh.length < 3)) {
      const end = clipEnd(e.clip);
      const next = plan.find((q) => q !== e && q.track === e.track && Math.abs(q.clip.start - end) < tol);
      const lipsT = d1 <= HOLD_S || !e.file ? true : await quietHead(e.file, e.clip.out - d1 - 0.03, d1);
      const ti1 = seq.tracks.video.indexOf(e.track);
      const nextReal = e.track.clips.find((c) => c !== e.clip && Math.abs(c.start - end) < tol); // i mimo plán (revize #6)
      // úplný konec = za klipem nic na žádné stopě (ne podle plánu – s `only` nebo krátkými klipy plán není úplný, revize #5)
      const seqEnd = Math.max(...['video', 'audio'].flatMap((k) => seq.tracks[k].flatMap((t) => t.clips.map(clipEnd))));
      const atSeqEnd = Math.abs(end - seqEnd) < tol && !e.track.clips.some((c) => c !== e.clip && c.start > e.clip.start);
      if (!next && !nextReal && ti1 > 0 && E.topBelow(seq, ti1, end - tol)) e.cutTail = { d: d1 };
      else if (next && !next.lead && !shortFirst(next) && next.clip.in - d1 >= 0 &&
          await same(next, next.clip.in - d1 + 0.02, next.clip.in + 0.04) && lipsT) e.tail = { next, d: d1 };
      // úplný konec sekvence (nic za klipem): zbytek odstřihnout i se zvukem, když v něm není řeč (kolo 8: d 10 snímků celku na konci)
      else if (!next && !nextReal && e.file && atSeqEnd) {
        if (await quietHead(e.file, e.clip.out - d1 - 0.03, d1)) e.foot = { d: d1 };
        else {
          // pod zbytkem ještě doznívá poslední slovo (AI tok S3: 4 snímky celku pod „pryč.“) – odstřihnout nejde, tak konec
          // prodloužit do pauzy za slovem: ze zbytku je normální záběr ≥ 0,6 s bez řeči, ne probliknutí
          const ext = Math.ceil((MIN_SHOT + 0.1 - d1) * fps) / fps;
          if (e.clip.out + ext <= ((e.m && e.m.duration) || 0) - 0.05 && e.src && await quietHead(e.file, e.clip.out + 0.02, ext - 0.02)
              && !(await cameraCuts(e.src, e.clip.out, e.clip.out + ext + 0.04, fps, e.ah, 0.1)).length) e.footExt = { ext };
          // řeč pokračuje i za slovem (prodloužit nejde): posledních pár snímků obrazu = zopakované poslední snímky záběru
          // před střihem kamery (jako krátké zastavení obrazu); zvuk beze změny. Jen ≤ 5 snímků – delší by bylo vidět.
          else if (d1 <= HOLD_S) e.footRepeat = { d: d1 };
        }
      }
      // uprostřed sekvence, soused zbytek převzít nemůže: posledních pár snímků = zopakované snímky záběru před střihem kamery
      else if (!atSeqEnd && (d1 <= HOLD_S || (d1 <= REPEAT_MAX_S && await calm(e, e.clip.out - d1 * 2, d1)))) e.footRepeat = { d: d1 };
      else if (!atSeqEnd && e.file && canRipple(seq, e.clip) && await quietHead(e.file, e.clip.out - d1 - 0.03, d1)) e.rippleTail = { d: d1 };
    }
  }
}

/**
 * Auto Reframe jako NOVÁ sekvence (Sekvence → Auto Reframe, nástroj AI reframe_sequence): kopie zdrojové sekvence
 * v rozměru W×H, výřez podle obličeje / mluvčího, titulky přeskládané na nový tvar, nadpis zůstává.
 * fileOf(media) vrací File (web) nebo objekt se stejným rozhraním size + slice(a, b).arrayBuffer() (desktop).
 */
async function reframeCopy(app, src, num, den, W, H, fileOf, status = () => {}) {
  const { uid, uuid } = require('../../src/core/util');
  const CL = require('../../src/core/captionlayout');
  // z jakékoli širší sekvence (4:5 → 9:16 taky – klipy odkazují na původní 16:9 záběry, výřez se počítá znovu z nich; kolo 8)
  if (src.width / src.height < num / den + 0.02) {
    const cz = typeof window !== 'undefined' && window.TN && window.TN.lang === 'cs';
    throw new Error(cz ? `„${src.name}“ má ${src.width}×${src.height} – na ${num}:${den} jde převést jen ze širší sekvence (např. 16:9 nebo 4:5).`
      : `“${src.name}” is ${src.width}×${src.height} – ${num}:${den} can only be made from a wider sequence (e.g. 16:9 or 4:5).`);
  }
  const seq = JSON.parse(JSON.stringify(src));
  for (const kind of ['video', 'audio']) for (const tr of seq.tracks[kind]) for (const c of tr.clips) c.id = uid('c');
  seq.id = uuid();
  seq.name = app.project.uniqueSeqName(`${src.name} ${num}x${den}`);
  seq.width = W; seq.height = H;
  for (const tr of seq.tracks.video) for (const c of tr.clips) { c.fit = 'cover'; c.scale = 1; c.posX = 0; c.posY = 0; }
  // výška a velikost titulků podle nového tvaru; zvýraznění slova, barva a podklad zůstanou jako ve zdroji
  if ((seq.captions || []).length) { const keepSt = {}; for (const k of ['highlight', 'color', 'box', 'lines']) if (src.captionStyle && src.captionStyle[k] !== undefined) keepSt[k] = src.captionStyle[k]; delete seq.captionStyle; if (Object.keys(keepSt).length) seq.captionStyle = Object.assign(CL.styleOf(seq), keepSt); seq.captions = CL.reflow(seq); }
  app.edit('Auto Reframe Sequence', () => { app.project.addSequence(seq); });
  const added = app.project.sequences.find((x) => x.id === seq.id);
  app.openSequence(added.id);
  const r = await reframeSequence(app, added, fileOf, status);
  app.program.refresh();
  return { name: added.name, shots: r.shots, facesFound: r.faced, splits: r.splits, merged: r.merged };
}

/** Desktop: soubor z disku se stejným rozhraním jako File (size, slice().arrayBuffer()) – čte se po kouscích. */
class FsFile {
  constructor(p) {
    const fs = require('fs');
    this.fs = fs; this.path = p; this.name = require('path').basename(p); this.size = fs.statSync(p).size; this.fd = null;
  }
  slice(a, b) {
    const self = this;
    return {
      async arrayBuffer() {
        if (self.fd === null) self.fd = self.fs.openSync(self.path, 'r');
        const n = Math.max(0, Math.min(b, self.size) - a);
        const buf = Buffer.alloc(n);
        self.fs.readSync(self.fd, buf, 0, n, a);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + n);
      },
    };
  }
}

/**
 * Zbytky jiného záběru na krajích klipů i bez převodu formátu (16:9 sestřih): pár snímků před/za střihem kamery
 * na začátku/konci klipu převezme sousední klip na stopě (stejně jako reframeSequence). Hledá jen v okně MIN_SHOT u krajů,
 * In/Out zvuku se nemění. Kolo 7 (kontrolor výstupu): 16:9 export ukázal 2 snímky moderátorky na začátku klipu.
 */
/** Zopakované snímky na konci sekvence (footRepeat, `rep`) mají výřez jako záběr, který opakují – jinak výřez 9:16
 *  poskočí (kontrolor S4: o 23 px), protože se obličej hledá v každém klipu zvlášť. */
function syncRepeats(seq) {
  for (const tr of seq.tracks.video) for (const c of tr.clips) {
    if (!c.rep) continue;
    const q = tr.clips.find((x) => x !== c && x.mediaId === c.mediaId && Math.abs(clipEnd(x) - c.start) < 0.02);
    if (q) for (const k of ['posX', 'posY', 'scale', 'fit']) c[k] = q[k];
  }
}
async function fixEdgeShots(app, seq, fileOf, progress = () => {}, opts = {}) {
  const p = app.project;
  syncRepeats(seq); // Auto Reframe ve standalone (ffmpeg + OpenCV) hledá obličej i v zopakovaném kousku
  const only = opts.only ? new Set(opts.only) : null;
  // Auto Reframe rozřízne b-roll na V2 na střihu kamery – zbytek kratší než MIN_SHOT na kraji skupiny klipů (vlevo/vpravo
  // nic na stejné stopě, pod ním spodní stopa) by bleskl s vlastním výřezem (kontrolor S6: 7 snímků, posX 0,752 × 0,286)
  const fd0 = 1 / (seq.fps || 25), tol0 = 0.5 * fd0;
  const shortEdge = [];
  seq.tracks.video.forEach((tr, ti) => {
    if (ti === 0) return;
    for (const c of tr.clips) {
      if (c.out - c.in >= MIN_SHOT || (only && !only.has(c.id))) continue;
      const prev = tr.clips.find((x) => x !== c && Math.abs(clipEnd(x) - c.start) < tol0);
      const next = tr.clips.find((x) => x !== c && Math.abs(x.start - clipEnd(c)) < tol0);
      if ((!prev && next && next.mediaId === c.mediaId) || (!next && prev && prev.mediaId === c.mediaId)) {
        if (E.topBelow(seq, ti, c.start + tol0)) shortEdge.push({ tr, c });
      }
    }
  });
  if (shortEdge.length) p.edit('Clean up camera-cut leftovers', () => {
    for (const { tr, c } of shortEdge) {
      tr.clips = tr.clips.filter((x) => x !== c);
      // propojený zvuk zbytku taky pryč (revize #16)
      if (c.linkId) for (const at of seq.tracks.audio) at.clips = at.clips.filter((a) => !(a.linkId === c.linkId && Math.abs(a.start - c.start) < 0.02 && Math.abs(a.out - c.out) < 0.02));
    }
  });

  const plan = [];
  const srcs = new Map();
  try {
    for (const track of seq.tracks.video) {
      for (const clip of track.clips) {
        const m = p.mediaById(clip.mediaId);
        if (only && !only.has(clip.id)) continue;
        // i krátké klipy (AI tok 10. 12.: klip 0,88 s „Je to Bára Šimková.“ končil snímkem dalšího záběru a následující
        // klip začínal 3 snímky cizího záběru – oba se přeskočily, v sestřihu bliklo)
        if (!m || !m.hasVideo || !m.width || clip.out - clip.in < 0.2) continue;
        let src = srcs.get(m.id);
        if (!src) { src = await VideoSource.open(fileOf(m)); srcs.set(m.id, src); }
        const ah = Math.round(AW * m.height / m.width / 2) * 2, fps = m.fps || 25;
        // poslední snímky souboru dekodér někdy nevydá; zopakovaný konec (hold) má ve zdroji cizí záběr – nehledat v něm
        const vEnd = Math.min(clip.out - holdOf(clip), (m.duration || clip.out) - 2 / fps);
        let head, tail;
        if (clip.out - clip.in < 2 * MIN_SHOT + 0.2) {
          // krátký klip: projít celý najednou (okna u krajů by se překrývala)
          const all = vEnd - (clip.in + holdInOf(clip)) > 0.08 ? await cameraCuts(src, clip.in + holdInOf(clip), vEnd, fps, ah, 0.1) : [];
          head = all.filter((t) => t < clip.in + MIN_SHOT); tail = all.filter((t) => t > clip.out - MIN_SHOT && !head.includes(t));
        } else {
          head = await cameraCuts(src, clip.in + holdInOf(clip), clip.in + MIN_SHOT + 0.1, fps, ah, 0.1);
          tail = vEnd - (clip.out - MIN_SHOT - 0.1) > 0.2 ? await cameraCuts(src, clip.out - MIN_SHOT - 0.1, vEnd, fps, ah, 0.1) : [];
        }
        const bounds = [clip.in, ...head.slice(-1), ...tail.slice(0, 1), clip.out];
        const shots = [];
        for (let i = 0; i < bounds.length - 1; i++) shots.push({ in: bounds[i], out: bounds[i + 1], x: null });
        plan.push({ track, clip, shots, src, ah, m, file: fileOf(m) });
      }
    }
    progress('', 0.5);
    await edgeFragments(plan, seq);
  } finally { for (const s of srcs.values()) s.close(); }
  progress('', 1);
  const todo = plan.filter((e) => e.lead || e.tail || e.head || e.headRepeat || e.foot || e.footExt || e.footRepeat || e.cutHead || e.cutTail || e.rippleHead || e.rippleTail);
  if (opts.signal && opts.signal.cancelled) return { merged: 0 }; // most to vzdal po limitu – sekvenci už neměnit (revize #4)
  if (!todo.length) return { merged: shortEdge.length };
  p.edit('Clean up camera-cut leftovers', () => {
    for (const e of todo) {
      if (e.head) trimSeqHead(seq, e.head.d);
      if (e.foot) trimSeqFoot(seq, e.clip, e.foot.d);
      if (e.footExt) extendSeqFoot(seq, e.clip, e.footExt.ext);
      const linkedA = (c) => (c.linkId ? seq.tracks.audio.flatMap((t) => t.clips).filter((a) => a.linkId === c.linkId && Math.abs(a.start - c.start) < 0.02 && Math.abs(a.out - c.out) < 0.02) : []);
      if (e.cutHead) { for (const x of [e.clip, ...linkedA(e.clip)]) { x.in += e.cutHead.d; x.start += e.cutHead.d; } }
      if (e.cutTail) { for (const x of [e.clip, ...linkedA(e.clip)]) x.out -= e.cutTail.d; }
      if (e.rippleHead && canRipple(seq, e.clip)) rippleTrim(seq, e.clip, 'head', e.rippleHead.d);
      if (e.rippleTail && canRipple(seq, e.clip)) rippleTrim(seq, e.clip, 'tail', e.rippleTail.d);
      if (e.headRepeat) e.clip.holdIn = { d: e.headRepeat.d, in: e.clip.in };
      if (e.footRepeat) {
        // posledních d s obrazu = znovu předchozích d s (vlastnost klipu „hold“, ne samostatný klip – redaktorka S10: kopie
        // zůstávala na ose po smazání / zkrácení klipu); klip zůstává jeden a propojený se svým zvukem
        const c = e.clip;
        c.hold = { d: e.footRepeat.d, out: c.out };
      }
      if (e.lead) { const { prev, d } = e.lead; prev.clip.out += d; prev.clip.linkId = null; e.clip.in += d; e.clip.start += d; e.clip.linkId = null; }
      if (e.tail) { const { next, d } = e.tail; next.clip.in -= d; next.clip.start -= d; next.clip.linkId = null; e.clip.out -= d; e.clip.linkId = null; }
    }
    E.relinkAV(seq);
  });
  return { merged: todo.length };
}

/** Kontrola hotového střihu snímek po snímku (Petr 10. 12.: „nesmí se stát, že tam ulítne jeden frejm“): prvních a posledních
 *  ~16 snímků každého video klipu přesně tak, jak je přehrávač / export ukáže (vSrc – i zopakovaný začátek a konec). Mezi dvěma
 *  po sobě jdoucími snímky jednoho klipu je střih kamery jen na místě, kde záběr trvá aspoň MIN_SHOT – kratší kousek na kraji
 *  klipu = cizí snímky = probliknutí. Vrací [{track, clip, t, frames}] (t = čas v sekvenci, frames = kolik snímků cizího záběru). */
async function verifyEdges(app, seq, fileOf) {
  const p = app.project, problems = [], srcs = new Map();
  try {
    for (let ti = 0; ti < seq.tracks.video.length; ti++) {
      const clips = seq.tracks.video[ti].clips;
      for (let ci = 0; ci < clips.length; ci++) {
        const c = clips[ci], m = p.mediaById(c.mediaId);
        if (!m || !m.hasVideo || !m.width) continue;
        const fps = m.fps || seq.fps || 25, n = Math.round((c.out - c.in) * fps);
        if (n < 2) continue;
        let src = srcs.get(m.id);
        if (!src) { src = await VideoSource.open(fileOf(m)); srcs.set(m.id, src); }
        const ah = Math.round(AW * m.height / m.width / 2) * 2, cv = canvas(AW, ah), SW = 64, SH = Math.round(64 * ah / AW);
        const idx = [];
        const minF = Math.round(MIN_SHOT * fps), W = minF + 3; // kraje do délky nejkratšího povoleného záběru + rezerva
        for (let f = 0; f < n; f++) if (f < W || f >= n - W) idx.push(f);
        const vEnd = (m.duration || Infinity) - 1 / fps; // poslední snímek souboru dekodér někdy nevydá
        const g = new Map();
        for (const f of idx) {
          const t = Math.min(vSrc(c, c.start + f / fps + 0.001), vEnd);
          g.set(f, grayOf(await grab(src, t, cv), SW, SH));
        }
        // posloupnost „snímky stejného záběru“: střih kamery blízko začátku = první záběr kratší než MIN_SHOT
        const cutsAt = [];
        const dif = (x, y) => (g.has(x) && g.has(y) ? meanDiff(g.get(x), g.get(y)) : 0);
        // střih = ostrý skok mezi dvěma snímky a v okolí klid (rychlý pohyb v záběru střih není – viz cameraCuts)
        // šev zopakovaného začátku / konce (holdIn / hold) je skok zpět v témže záběru, ne střih kamery
        const seams = new Set([holdInOf(c) ? Math.round(holdInOf(c) * fps) : -1, holdOf(c) ? n - Math.round(holdOf(c) * fps) : -1]);
        for (const f of idx) { if (seams.has(f)) continue; const d = dif(f - 1, f); if (d > 16 && d >= 2.2 * Math.max(dif(f - 2, f - 1), dif(f, f + 1), 3)) cutsAt.push(f); }
        for (const f of cutsAt) {
          if (f < minF && f < n - 1) problems.push({ track: ti, clip: ci + 1, t: c.start + f / fps, frames: f, side: 'start' });
          else if (n - f < minF) problems.push({ track: ti, clip: ci + 1, t: c.start + f / fps, frames: n - f, side: 'end' });
        }
      }
    }
  } finally { for (const s of srcs.values()) s.close(); }
  return problems;
}
const vSrc = require('../../src/core/model').vSrc;

module.exports = { reframeSequence, reframeCopy, fixEdgeShots, verifyEdges, cameraCuts, FsFile, facesIn, detector, shotTarget };
