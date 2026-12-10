'use strict';
/* Čistá logika (bez DOM, testovatelná v Node) pro jisté pauzy v časové ose: mezipaměť rozsahů po kusech, body střihu v pauze,
 * převod do času sekvence, výběr přichycení a texty varování. Rozsahy pauz počítá __pzASR.surePauses (web/ai/transcripts.js):
 * ticho ≥ 150 ms, ve kterém je střih jistě mezi slovy (kratší ticho může být souhláska uvnitř slova). */

const SURE = 0.15;
const CHUNK = 30; // s zdroje na jeden požadavek (musí odpovídat velikosti kusu v surePauses jen volně – kusy se prostě sloučí)

/** Bod střihu uvnitř pauzy r = { s, e } (zdrojový čas): kind 'out' = konec klipu (krátce po začátku pauzy), 'in' = začátek klipu
 *  (krátce před koncem pauzy), 'razor' = střed. S fps zaokrouhlený na snímek (In dolů, Out nahoru) a vždy uvnitř pauzy (okraj 20 ms),
 *  jinak null (pauza pro tuhle mřížku snímků příliš krátká). */
function pausePoint(r, kind, fps) {
  const len = r.e - r.s, lead = Math.min(0.06, len * 0.4);
  const t = kind === 'out' ? r.s + lead : kind === 'in' ? r.e - lead : (r.s + r.e) / 2;
  if (!fps) return t;
  const fd = 1 / fps, lo = r.s + 0.02, hi = r.e - 0.02;
  const up = Math.ceil(t / fd - 1e-6) * fd, down = Math.floor(t / fd + 1e-6) * fd, near = Math.round(t / fd) * fd;
  const order = kind === 'out' ? [up, down] : kind === 'in' ? [down, up] : [near, up, down];
  for (const u of order) if (u >= lo - 1e-9 && u <= hi + 1e-9) return u;
  return null;
}
/** Body střihu v pauzách překrývajících zdrojový úsek klipu → čas sekvence. clip = { start, in, out }. */
function clipPausePoints(clip, ranges, kind, fps) {
  const out = [];
  for (const r of ranges) {
    if (r.e <= clip.in || r.s >= clip.out) continue;
    const p = pausePoint({ s: Math.max(r.s, clip.in), e: Math.min(r.e, clip.out) }, kind, fps);
    if (p === null) continue;
    out.push(clip.start + (p - clip.in));
  }
  return out;
}
/** Nejbližší z bodů pts (čas sekvence) k t do maxDist, nebo null. → { t, d }. */
function nearestPoint(pts, t, maxDist) {
  let best = null;
  for (const p of pts) { const d = Math.abs(p - t); if (d <= maxDist && (!best || d < best.d)) best = { t: p, d }; }
  return best;
}
/** Přichycení k pauzám: stávající cíle (okraje klipů, hlava, značky) mají přednost – pauza se použije jen když žádný z nich není
 *  v dosahu. existing = výsledek stávajícího přichycení ({ t, snapped }), pausePts = body v pauzách (čas sekvence). */
function chooseSnap(existing, pausePts, t, maxDist) {
  if (existing && existing.snapped) return existing;
  const n = nearestPoint(pausePts, t, maxDist);
  return n ? { t: n.t, snapped: true, pause: true } : (existing || { t, snapped: false });
}
/** Text varování pro výsledek T.cutCheck / položku sequenceCuts, nebo null (čistý / neměřitelný). */
function cutTip(c) {
  if (!c || c.clean !== false) return null;
  if (c.state === 'short') return `Pause too short to be sure (${c.silMs} ms)`;
  return 'Cut inside speech – a word may be clipped';
}
/** Mezipaměť jistých pauz po kusech: get(klíč, a, b) vrátí, co už je známo (rozsahy překrývající [a, b]); chybějící kusy si
 *  vyžádá přes fetch(klíč, a, b) → Promise<[{ s, e }]> a po příchodu zavolá onReady(). Nic neblokuje, selhání = prázdný kus. */
class PauseCache {
  constructor(fetch, onReady, size = CHUNK) { this.fetch = fetch; this.onReady = onReady || (() => {}); this.size = size; this.m = new Map(); }
  _e(key) { let e = this.m.get(key); if (!e) this.m.set(key, e = { chunks: new Map() }); return e; }
  get(key, a, b) {
    const e = this._e(key), out = [];
    const c0 = Math.max(0, Math.floor(a / this.size)), c1 = Math.max(c0, Math.floor((b - 1e-9) / this.size));
    for (let ci = c0; ci <= c1; ci++) {
      const ch = e.chunks.get(ci);
      if (!ch) {
        const slot = { state: 'pending', ranges: [] };
        e.chunks.set(ci, slot);
        Promise.resolve().then(() => this.fetch(key, ci * this.size, (ci + 1) * this.size)).then((r) => { slot.ranges = r || []; slot.state = 'ready'; this.onReady(key); }, () => { slot.state = 'ready'; });
        continue;
      }
      for (const r of ch.ranges) if (r.e > a && r.s < b && !out.includes(r)) out.push(r);
    }
    return out.sort((p, q) => p.s - q.s);
  }
  clear(key) { if (key === undefined) this.m.clear(); else this.m.delete(key); }
}

module.exports = { SURE, CHUNK, pausePoint, clipPausePoints, nearestPoint, chooseSnap, cutTip, PauseCache };
