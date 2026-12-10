'use strict';
/* Brána „střih je vždy čistý“ pro stavbu sekvence z přepisu (AI nástroj build_sequence_from_transcript) – bez závislosti na UI,
 * aby ji šlo spustit i v testech (test/clean-cuts.js, test/run-tests.js). Mapa střihů: ai/transcripts.js (cutMap, nearestClean). */
const fmt = (t) => (Math.round(t * 100) / 100).toFixed(2);

const WHY = { 'no-pause': 'no pause in the audio there (continuous speech)', fragment: 'only a short sound fragment next to the pause (a clipped word would stay in the clip)', frame: 'the pause is too short for a frame-accurate cut', 'no-level': 'no speech level could be measured there' };
/** Text důvodu nečisté hranice B (u 'short' i délka ticha). */
const whyText = (B) => (B && B.why === 'short' ? `the pause is only ${B.silMs} ms – too short to tell a word boundary from a consonant inside a word` : WHY[B && B.why] || 'not in a pause');
const wordsText = (W, idxs) => idxs.map((q) => W[q].w).join(' ');
const span = (a, b) => { const o = []; for (let q = a; q <= b; q++) o.push(q); return o; };
const nWords = (n) => `${n} word${n === 1 ? '' : 's'}`;
/** Pick(y) pro souvislý rozsah slov [a, b] v syntaxi `picks` (celé věty jako ID, jinak { id, fromWord, toWord }). */
function picksFor(t, a, b) {
  const out = [];
  for (const s of t.sentences) {
    if (s.w1 < a || s.w0 > b) continue;
    const from = Math.max(a, s.w0), to = Math.min(b, s.w1);
    if (from === s.w0 && to === s.w1) { out.push(s.id); continue; }
    const o = { id: s.id };
    if (from > s.w0) o.fromWord = from - s.w0;
    if (to < s.w1) o.toWord = to - s.w0;
    out.push(o);
  }
  return JSON.stringify(out);
}
/** Dodatek k náhradním picks: druhý kraj, který nebyl vadný, se v návrhu taky posunul na čistou hranici. */
function otherNote(side, r, o) {
  const d = side === 'in' ? o.nb - r.b : o.na - r.a;
  if (!d) return '';
  return ` (the ${side === 'in' ? 'end' : 'start'} also moves ${nWords(Math.abs(d))} ${(side === 'in' ? d < 0 : d > 0) ? (side === 'in' ? 'earlier' : 'later') : (side === 'in' ? 'later' : 'earlier')} to a pause)`;
}
/** Kraj, který leží na hranici věty a nemá čistou pauzu, se může posunout na hranici sousední věty (o jednu větu, nejvýš SNAP_SECS):
 * celé věty zůstávají celé, jen se jedna přidá nebo ubere. Přednost menší změně času, při shodě rozšíření (nic z výběru nezmizí). */
const SNAP_SECS = 6;
async function sentenceSnap(map, W, t, side, idx, o) {
  const S = t.sentences;
  const si = S.findIndex((s) => idx >= s.w0 && idx <= s.w1);
  if (si < 0) return null;
  if (side === 'in' ? idx !== S[si].w0 : idx !== S[si].w1) return null; // jen kraj na hranici věty (uprostřed věty rozhoduje volba slov)
  const cands = [];
  for (const d of [-1, 1]) {
    const sj = S[si + d];
    if (!sj) continue;
    const j = side === 'in' ? sj.w0 : sj.w1;
    if (j < o.lo || j > o.hi || (o.allow && !o.allow(j))) continue;
    const dt = Math.abs(side === 'in' ? W[j].s - W[idx].s : W[j].e - W[idx].e);
    if (dt > SNAP_SECS) continue;
    const added = side === 'in' ? j < idx : j > idx;
    const changed = [];
    if (side === 'in') { for (let q = Math.min(j, idx); q < Math.max(j, idx); q++) changed.push(q); } else { for (let q = Math.min(j, idx) + 1; q <= Math.max(j, idx); q++) changed.push(q); }
    if (changed.some((q) => W[q].spk && W[idx].spk && W[q].spk !== W[idx].spk)) continue; // jiný mluvčí (otázka / odpověď) se sám nepřidává ani neubírá
    const B = await map.boundary(side === 'in' ? j - 1 : j);
    if (!B || !B.ok) continue;
    cands.push({ j, d: j - idx, dt, B, changed, added, sentence: true });
  }
  cands.sort((p, q) => (p.dt - q.dt) || (q.added - p.added));
  return cands[0] || null;
}
/**
 * Brána „střih je vždy čistý“: každý rozsah slov r ({a, b, id0, id1}) dostane hranice v pauze (mapa střihů). Nečistý kraj se
 * posune na nejbližší čistou hranici do 3 slov a 1,2 s (přednost menší změně, při shodě slovům téže věty a téhož mluvčího);
 * jinak rozsah selže a vrátí konkrétní náhradní picks. → { segments, moved: [text], refused: [text], cuts }.
 */
async function cleanGate(T, m, t, map, ranges) {
  const W = t.words, sentW = [];
  for (const s of t.sentences) for (let q = s.w0; q <= s.w1; q++) sentW[q] = s.id;
  const sentOf = (q) => sentW[q];
  const moved = [], refused = [], segments = [];
  const overlaps = (r, lo, hi) => ranges.some((o) => o !== r && lo <= o.b && hi >= o.a);
  for (const r of ranges) {
    const res = {};
    for (const side of ['in', 'out']) {
      const idx = side === 'in' ? r.a : r.b;
      const B = await map.boundary(side === 'in' ? idx - 1 : idx);
      // opt patří ke straně i u čistého kraje: když druhý kraj po posunu zasáhne do tohoto, hledají se k němu náhradní picks (collide)
      const opt = (extra) => Object.assign({ lo: side === 'in' ? 0 : r.a, hi: side === 'in' ? r.b : W.length - 1, sentOf, allow: (j) => (side === 'in' ? !overlaps(r, j, r.b) : !overlaps(r, r.a, j)) }, extra);
      if (B.ok) { res[side] = { j: idx, B, opt }; continue; }
      let near = await T.nearestClean(map, W, side, idx, opt({}));
      if (!near) near = await sentenceSnap(map, W, t, side, idx, opt({}));
      res[side] = near ? { j: near.j, B: near.B, near, opt } : { fail: true, B, opt };
    }
    if (!res.in.fail && !res.out.fail && res.in.j > res.out.j) res.out = { fail: true, B: res.out.B, opt: res.out.opt, collide: true };
    if (res.in.fail || res.out.fail) {
      // náhradní picks: pro každý neúspěšný kraj nejbližší čistá hranice dál (ven = rozšířit, dovnitř = zkrátit), do 40 slov / 20 s
      const lbl = r.id0 === r.id1 ? `#${r.id0}` : `#${r.id0}–#${r.id1}`;
      const cur = { a: res.in.fail ? r.a : res.in.j, b: res.out.fail ? r.b : res.out.j };
      const lines = [];
      const all = { in: [], out: [] };
      for (const side of ['in', 'out']) {
        if (!res[side].fail) continue;
        const idx = side === 'in' ? r.a : r.b, opt = res[side].opt;
        const where = `${side === 'in' ? 'start' : 'end'} of ${lbl} (${fmt(side === 'in' ? W[r.a].s : W[r.b].e)} s, ${side === 'in' ? 'words "' + wordsText(W, span(r.a, Math.min(r.b, r.a + 2))) + '…' : 'words "…' + wordsText(W, span(Math.max(r.a, r.b - 2), r.b))}")`;
        lines.push(`- ${where}: ${res[side].collide ? 'moving the other edge leaves no words' : whyText(res[side].B)}; no clean boundary within 3 words / 1.2 s or at the neighbouring sentence (up to 6 s).`);
        const opts = [];
        for (const dir of [-1, 1]) {
          const f = await T.nearestClean(map, W, side, idx, opt({ maxWords: 40, maxSecs: 20, dir }));
          if (!f || f.d === 0) continue;
          const ext = side === 'in' ? dir < 0 : dir > 0;
          const na = side === 'in' ? f.j : cur.a, nb = side === 'out' ? f.j : cur.b;
          if (na > nb) continue;
          opts.push({ f, ext, na, nb });
        }
        opts.sort((p, q) => (Math.abs(p.f.d) - Math.abs(q.f.d)) || (p.ext - q.ext));
        for (const o of opts) {
          const n = Math.abs(o.f.d);
          const own = sentOf(idx), sids = [...new Set(o.f.changed.map(sentOf))].filter((x) => x !== own);
          const from = sids.length ? ` from #${sids.join(', #')}` : '';
          lines.push(`    ${side === 'in' ? 'start' : 'end'} ${nWords(n)} ${o.ext ? (side === 'in' ? 'earlier' : 'later') : (side === 'in' ? 'later' : 'earlier')} (${o.ext ? 'adds' : 'drops'} "${wordsText(W, o.f.changed)}"${from}) → replace picks ${lbl} with ${picksFor(t, o.na, o.nb)}${otherNote(side, r, o)}`);
        }
        if (!opts.length) lines.push(`    no clean boundary within 40 words either way – choose a different passage.`);
        all[side] = opts;
      }
      if (res.in.fail && res.out.fail) {
        // oba kraje vadné: nejmenší společná změna, při které zůstane neprázdný rozsah
        const combos = [];
        for (const p of all.in) for (const q of all.out) if (p.na <= q.nb) combos.push({ na: p.na, nb: q.nb, cost: Math.abs(p.f.d) + Math.abs(q.f.d), p, q });
        combos.sort((u, v) => u.cost - v.cost);
        if (combos.length) {
          const c = combos[0];
          lines.push(`    both edges (start ${nWords(Math.abs(c.p.f.d))} ${c.p.ext ? 'earlier' : 'later'}, end ${nWords(Math.abs(c.q.f.d))} ${c.q.ext ? 'later' : 'earlier'}): replace picks ${lbl} with ${picksFor(t, c.na, c.nb)}`);
        } else lines.push('    no combination of clean edges keeps a non-empty range – choose a different passage.');
      }
      refused.push(lines.join('\n'));
      continue;
    }
    for (const side of ['in', 'out']) {
      const idx = side === 'in' ? r.a : r.b, e = res[side];
      if (e.j === idx) continue;
      const n = e.near, ch = n.changed;
      moved.push(`#${side === 'in' ? r.id0 : r.id1} ${side === 'in' ? 'start' : 'end'}: moved ${nWords(ch.length)} ${n.added ? (side === 'in' ? 'earlier' : 'later') : (side === 'in' ? 'later' : 'earlier')} – ${n.added ? 'added' : 'dropped'} "${wordsText(W, ch)}"${n.added && sentOf(ch[0]) !== sentOf(idx) ? ` (from #${sentOf(ch[0])})` : ''}${n.sentence ? ' – a whole sentence, the cut sits in its pause' : ''}`);
    }
    r.a = res.in.j; r.b = res.out.j;
    segments.push({ source: m.id, in: res.in.B.startT, out: res.out.B.endT });
  }
  return { segments, moved, refused };
}

module.exports = { cleanGate, picksFor, wordsText, WHY, whyText };
