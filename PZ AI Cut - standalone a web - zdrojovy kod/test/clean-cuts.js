'use strict';
/* Střihy jsou vždy čisté: každá věta zvlášť a sousední dvojice vět z přepisu → totéž rozhodnutí jako brána v AI nástroji
 * build_sequence_from_transcript (web/ai/cleancut.js nad mapou střihů z web/ai/transcripts.js). Vypíše:
 *   – kolik hran vyšlo čistě tak, jak se chtělo / posunuto (o kolik slov) / odmítnuto (NOT BUILT),
 *   – rozpory stran téže mezery (konec věty i vs. začátek věty i+1; musí být 0),
 *   – NEZÁVISLÉ měření každé hrany, která by se postavila (vlastní RMS kód v tomto souboru, žádné funkce modulu): bod zaokrouhlený
 *     na snímek jako buildSequence, 60ms okno kolem bodu ≥ 15 dB pod řečí (horní kvartil 20ms oken ±3 s) nebo 30ms propad
 *     ≥ 30 dB, a ticho kolem bodu trvá ≥ 150 ms (souvislá 20ms okna po 5 ms pod prahem), a žádný krátký záblesk řeči (< 80 ms mezi dvěma pauzami) hned za bodem / před bodem. Selhání musí být 0.
 * Nepatří do `npm test` (ffmpeg + lokální video).
 *   node test/clean-cuts.js [slova.json] [video] [fps]       (výchozí test/media/_ew-words.json, vyrez-5min.mp4, 25)
 * Návratový kód 1, když je rozpor nebo selhání nezávislého měření. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const T = require('../web/ai/transcripts');
const CC = require('../web/ai/cleancut');
const argv = process.argv.slice(2);
const wjson = argv[0] || path.join(__dirname, 'media', '_ew-words.json');
const media = argv[1] || path.join(__dirname, 'media', 'vyrez-5min.mp4');
const FPS = Number(argv[2] || 25);

const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', media, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 - 1 });
const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const j = JSON.parse(fs.readFileSync(wjson, 'utf8'));
const t = { words: Array.isArray(j) ? j : j.words, duration: pcm.length / 16000 };
t.sentences = T.sentences(t.words);
const file = { pcm16k: pcm, name: path.basename(media) };
const W = t.words, S = t.sentences, M = { id: 'm1' };

/* ---- nezávislé měření (vlastní kód, nic z modulu) ---- */
const SR = 16000;
const rms = (c, w) => { const n = Math.round(w * SR), i0 = Math.round((c - w / 2) * SR); if (i0 < 0 || i0 + n > pcm.length) return null; let e = 0; for (let k = i0; k < i0 + n; k++) e += pcm[k] * pcm[k]; return Math.sqrt(e / n); };
const speechAround = (c) => { const v = []; for (let u = Math.max(0.01, c - 3); u < c + 3; u += 0.01) { const r = rms(u, 0.02); if (r !== null) v.push(r); } v.sort((a, b) => a - b); return v[Math.floor(v.length * 0.75)]; };
const frame = (u, dir) => (dir < 0 ? Math.floor(u * FPS + 1e-6) / FPS : Math.ceil(u * FPS - 1e-6) / FPS);
function measure(point, dir) {
  const c = frame(point, dir), sp = speechAround(c), thr = sp * Math.pow(10, -15 / 20), deep = sp * Math.pow(10, -30 / 20);
  const w60 = rms(c, 0.06), w30 = rms(c, 0.03);
  const inPause = (w60 !== null && w60 <= thr) || (w30 !== null && w30 <= deep);
  // záblesk řeči: od bodu směrem do klipu (dir −1 = In → dopředu, +1 = Out → dozadu) je nejdřív ticho, pak řeč kratší než 80 ms a znovu ticho ≥ 60 ms
  const s = dir < 0 ? 1 : -1;
  let u = c, quiet = 0;
  while (Math.abs(u - c) < 1.0 && (rms(u, 0.02) || 0) <= thr) { u += s * 0.01; quiet += 0.01; }
  let frag = false;
  if (Math.abs(u - c) < 1.0) {
    let run = 0, v = u;
    while (Math.abs(v - u) < 0.3 && (rms(v, 0.02) || 0) > thr) { v += s * 0.01; run += 0.01; }
    let q = 0, w = v;
    while (Math.abs(w - v) < 0.12 && (rms(w, 0.02) || 0) <= thr) { w += s * 0.01; q += 0.01; }
    frag = run < 0.08 && q >= 0.06;
  }
  // délka ticha kolem bodu: souvislá 20ms okna po 5 ms ≤ práh (−15 dB)
  const q = (u) => { const v = rms(u, 0.02); return v !== null && v <= thr; };
  let sil = 0;
  if (q(c)) { let a = c, b = c; while (a > c - 1.5 && q(a - 0.005)) a -= 0.005; while (b < c + 1.5 && q(b + 0.005)) b += 0.005; sil = b - a + 0.02; }
  return { c, inPause, frag, sil, db: w30 === null ? null : 20 * Math.log10((w30 + 1e-9) / sp) };
}

(async () => {
  const map = T.cutMap(file, t, FPS);
  const sentOf = [];
  S.forEach((s) => { for (let q = s.w0; q <= s.w1; q++) sentOf[q] = s.id; });
  // případy: každá věta zvlášť a sousední dvojice (jako clean_baseline.js)
  const cases = [];
  for (let i = 1; i < S.length - 1; i++) cases.push([i, i]);
  for (let i = 1; i < S.length - 2; i += 2) cases.push([i, i + 1]);
  let edges = 0, asIs = 0, movedN = 0, refusedN = 0, built = 0;
  const movedWords = [], failures = [], refusedList = [], silHist = [];
  for (const [a, b] of cases) {
    const r = { a: S[a].w0, b: S[b].w1, id0: S[a].id, id1: S[b].id };
    const before = { a: r.a, b: r.b };
    const g = await CC.cleanGate(T, M, t, map, [r]);
    edges += 2;
    if (g.refused.length) {
      // která hrana selhala: ta, která nemá čistou hranici do 3 slov (zjednodušeně: obě se počítají podle původního verdiktu)
      const bi = await map.boundary(before.a - 1), bo = await map.boundary(before.b);
      refusedN += (bi.ok ? 0 : 1) + (bo.ok ? 0 : 1);
      asIs += (bi.ok ? 1 : 0) + (bo.ok ? 1 : 0);
      refusedList.push(`#${S[a].id}–#${S[b].id}`);
      continue;
    }
    built++;
    const bi = await map.boundary(before.a - 1), bo = await map.boundary(before.b);
    if (bi.ok) asIs++; else { movedN++; movedWords.push(Math.abs(r.a - before.a)); }
    if (bo.ok) asIs++; else { movedN++; movedWords.push(Math.abs(r.b - before.b)); }
    const seg = g.segments[0];
    for (const [pt, dir, nm] of [[seg.in, -1, 'in'], [seg.out, 1, 'out']]) {
      const m = measure(pt, dir);
      silHist.push(m.sil + 1e-6);
      if (!m.inPause || m.frag || m.sil < 0.15 - 1e-6) failures.push(`#${S[a].id}–#${S[b].id} ${nm} ${m.c.toFixed(3)} s ${m.inPause ? '' : 'NOT in a pause'} ${m.frag ? 'fragment' : ''} ${m.sil < 0.15 - 1e-6 ? 'silence only ' + Math.round(m.sil * 1000) + ' ms' : ''} (${m.db === null ? '?' : m.db.toFixed(0)} dB) | ${W.slice(r.a, r.a + 3).map((w) => w.w).join(' ')} … ${W.slice(Math.max(r.a, r.b - 2), r.b + 1).map((w) => w.w).join(' ')}`);
    }
  }
  // rozpory stran téže mezery: konec věty i (outOk) × začátek věty i+1 (inOk) přes cutBounds (jako panel Přepis)
  let mismatch = 0, pairs = 0;
  for (let i = 0; i < S.length - 1; i++) {
    const x = await T.cutBounds(file, t, S[i].w0, S[i].w1, FPS), y = await T.cutBounds(file, t, S[i + 1].w0, S[i + 1].w1, FPS);
    pairs++;
    if (x.outOk !== y.inOk) mismatch++;
  }
  const hist = {};
  for (const n of movedWords) hist[n] = (hist[n] || 0) + 1;
  console.log(`věty: ${S.length}, případů: ${cases.length}, hran: ${edges} (fps ${FPS})`);
  console.log(`hrana čistá tak, jak se chtěla: ${asIs} (${(asIs / edges * 100).toFixed(1)} %)`);
  console.log(`hrana posunutá na čistou hranici (≤ 3 slova, ≤ 1,2 s): ${movedN} (${(movedN / edges * 100).toFixed(1)} %), o slov: ${JSON.stringify(hist)}`);
  console.log(`hrana odmítnutá (případ se nestaví – NOT BUILT): ${refusedN} (${(refusedN / edges * 100).toFixed(1)} %), případů ${refusedList.length}/${cases.length}: ${refusedList.slice(0, 12).join(' ')}${refusedList.length > 12 ? ' …' : ''}`);
  console.log(`rozpory stran téže mezery (konec věty i × začátek věty i+1): ${mismatch} z ${pairs}`);
  const bins = [['< 80 ms', 0, 0.08], ['80–150 ms', 0.08, 0.15], ['150–300 ms', 0.15, 0.3], ['> 300 ms', 0.3, 99]].map(([n, a, b]) => `${n}: ${silHist.filter((v) => v >= a && v < b).length}`);
  console.log(`délka ticha v bodech střihu (nezávisle): ${bins.join(', ')}`);
  console.log(`nezávisle změřeno ${built * 2} hran, které by se postavily; selhání: ${failures.length}`);
  for (const f of failures.slice(0, 20)) console.log('  ✖ ' + f);
  process.exit(mismatch || failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
