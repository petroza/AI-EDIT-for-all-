'use strict';
// Testy jádra bez UI: node test/run-tests.js [cesta k videu pro test exportu]
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { Project, newSequence, newClip, clipEnd } = require('../src/core/model');
const E = require('../src/core/edit');
const { createApi, parseSrt } = require('../src/core/pmcp-api');

let ok = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); ok++; console.log('✔ ' + name); } catch (e) { fail++; console.log('✖ ' + name + '\n   ' + (e.stack || e).split('\n').slice(0, 3).join('\n   ')); }
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-3, `${msg || ''} ${a} ≠ ${b}`);
const M = { id: 'm1', name: 'a.mp4', path: 'C:/x/a.mp4', duration: 100, hasVideo: true, hasAudio: true, width: 1920, height: 1080, fps: 25 };

function seqWith(...ranges) {
  const s = newSequence({ fps: 25 });
  let at = 0;
  for (const [i, o] of ranges) { E.editFromSource(s, M, i, o, at, 'overwrite'); at += o - i; }
  return s;
}

(async () => {
  await t('overwrite + linked A/V', () => {
    const s = seqWith([0, 10]);
    assert.strictEqual(s.tracks.video[0].clips.length, 1);
    assert.strictEqual(s.tracks.audio[0].clips.length, 1);
    assert.ok(s.tracks.video[0].clips[0].linkId && s.tracks.video[0].clips[0].linkId === s.tracks.audio[0].clips[0].linkId);
  });
  await t('razor rozdělí obě stopy a zachová propojení vpravo', () => {
    const s = seqWith([0, 10]);
    E.razor(s, 4);
    const v = s.tracks.video[0].clips, a = s.tracks.audio[0].clips;
    assert.strictEqual(v.length, 2); assert.strictEqual(a.length, 2);
    near(v[1].start, 4); near(v[1].in, 4); near(v[0].out, 4);
    assert.strictEqual(v[1].linkId, a[1].linkId);
    assert.notStrictEqual(v[0].linkId, v[1].linkId);
  });
  await t('insert odsune zbytek', () => {
    const s = seqWith([0, 10]);
    E.editFromSource(s, M, 50, 52, 5, 'insert');
    const v = s.tracks.video[0].clips.map((c) => [c.start, clipEnd(c), c.in]);
    assert.deepStrictEqual(v.map((x) => x.map((y) => Math.round(y * 100) / 100)), [[0, 5, 0], [5, 7, 50], [7, 12, 5]]);
  });
  await t('overwrite uprostřed rozdělí klip', () => {
    const s = seqWith([0, 10]);
    E.editFromSource(s, M, 50, 52, 3, 'overwrite');
    const v = s.tracks.video[0].clips.map((c) => [c.start, clipEnd(c)]);
    assert.deepStrictEqual(v, [[0, 3], [3, 5], [5, 10]]);
  });
  await t('extract (ripple) zavře mezeru na všech stopách', () => {
    const s = seqWith([0, 10], [20, 30]);
    E.extractRange(s, 2, 4);
    near(Math.max(...s.tracks.video[0].clips.map(clipEnd)), 18);
    near(Math.max(...s.tracks.audio[0].clips.map(clipEnd)), 18);
  });
  await t('ripple delete klipu', () => {
    const s = seqWith([0, 10], [20, 30], [40, 45]);
    const mid = s.tracks.video[0].clips[1];
    E.removeClips(s, E.linked(s, mid).map((c) => c.id), true);
    const v = s.tracks.video[0].clips.map((c) => [c.start, c.in]);
    assert.deepStrictEqual(v, [[0, 0], [10, 40]]);
    assert.strictEqual(s.tracks.audio[0].clips.length, 2);
  });
  await t('trim konce bez ripple nepřesáhne souseda', () => {
    const s = seqWith([0, 10], [20, 30]);
    const c = s.tracks.video[0].clips[0];
    E.trimEdge(s, c.id, 'out', 15, { mediaDuration: () => 100 });
    near(clipEnd(c), 10);
    E.trimEdge(s, c.id, 'out', 8, { mediaDuration: () => 100 });
    near(clipEnd(c), 8);
    near(clipEnd(s.tracks.audio[0].clips[0]), 8, 'propojený zvuk');
  });
  await t('ripple trim začátku posune zbytek', () => {
    const s = seqWith([0, 10], [20, 30]);
    const c = s.tracks.video[0].clips[0];
    E.trimEdge(s, c.id, 'in', 2, { ripple: true, mediaDuration: () => 100 });
    near(c.start, 0); near(c.in, 2); near(clipEnd(c), 8);
    near(s.tracks.video[0].clips[1].start, 8);
  });
  await t('Q/W ripple trim k playheadu', () => {
    const s = seqWith([0, 10], [20, 30]);
    E.rippleTrimToPlayhead(s, 13, 'prev');
    near(s.tracks.video[0].clips[1].start, 10); near(s.tracks.video[0].clips[1].in, 23);
    E.rippleTrimToPlayhead(s, 15, 'next');
    near(Math.max(...s.tracks.video[0].clips.map(clipEnd)), 15);
  });
  await t('move přepíše cíl', () => {
    const s = seqWith([0, 10], [20, 30]);
    const c = s.tracks.video[0].clips[1];
    E.moveClips(s, E.linked(s, c).map((x) => x.id), -5);
    const v = s.tracks.video[0].clips.map((x) => [x.start, clipEnd(x)]);
    assert.deepStrictEqual(v, [[0, 5], [5, 15]]);
  });
  await t('Rolling Edit posune střih, délka sekvence stejná', () => {
    const s = seqWith([0, 10], [20, 30]);
    const [a, b] = s.tracks.video[0].clips;
    E.rollEdit(s, a.id, b.id, 2, { mediaDuration: () => 100 });
    near(clipEnd(a), 12); near(b.start, 12); near(b.in, 22); near(clipEnd(b), 20);
    near(clipEnd(s.tracks.audio[0].clips[0]), 12, 'zvuk');
  });
  await t('Slip posune obsah, poloha stejná', () => {
    const s = seqWith([10, 20]);
    const c = s.tracks.video[0].clips[0];
    E.slipClip(s, c.id, -3, { mediaDuration: () => 100 });
    near(c.start, 0); near(c.in, 7); near(c.out, 17); near(s.tracks.audio[0].clips[0].in, 7);
    E.slipClip(s, c.id, -50, { mediaDuration: () => 100 });
    near(c.in, 0, 'nepřeteče před začátek média');
  });
  await t('Track Select Forward', () => {
    const s = seqWith([0, 10], [20, 30], [40, 45]);
    assert.strictEqual(E.clipsFrom(s, 12).length, 4);
  });
  await t('undo/redo', () => {
    const p = new Project();
    p.addSequence(seqWith([0, 10]));
    const s = p.activeSequence();
    p.edit('řez', () => E.razor(s, 5));
    assert.strictEqual(p.activeSequence().tracks.video[0].clips.length, 2);
    p.undo();
    assert.strictEqual(p.activeSequence().tracks.video[0].clips.length, 1);
    p.redo();
    assert.strictEqual(p.activeSequence().tracks.video[0].clips.length, 2);
  });
  await t('Zpět vrací smazanou složku, odebrané médium i přesun do složky (audit 11)', () => {
    const p = new Project();
    p.addSequence(seqWith([0, 10]));
    const m1 = p.addMedia({ path: 'C:\a.mp4', name: 'a.mp4', duration: 5 });
    const m2 = p.addMedia({ path: 'C:\b.mp4', name: 'b.mp4', duration: 5 });
    const bin = p.edit('New Folder', () => p.addBin('Složka'));
    assert.strictEqual(p.bins.length, 1);
    p.edit('Move to Folder', () => p.moveItem('media', m1.id, bin.id));
    assert.strictEqual(p.mediaById(m1.id).bin, bin.id);
    p.edit('Delete Folder', () => p.deleteBin(bin.id));
    assert.strictEqual(p.bins.length, 0); assert.strictEqual(p.mediaById(m1.id).bin, null);
    p.undo(); // složka je zpět a obsah v ní
    assert.strictEqual(p.bins.length, 1); assert.strictEqual(p.mediaById(m1.id).bin, bin.id);
    p.redo();
    assert.strictEqual(p.bins.length, 0);
    p.undo();
    p.edit('Remove From Project', () => p.removeMedia(m2.id));
    assert.strictEqual(p.mediaById(m2.id), null);
    // později naimportované médium krok Zpět nesmí odebrat
    const m3 = p.addMedia({ path: 'C:\c.mp4', name: 'c.mp4', duration: 5 });
    p.undo();
    assert.ok(p.mediaById(m2.id), 'odebrané médium je zpět'); assert.ok(p.mediaById(m3.id), 'nové médium zůstalo');
    p.redo();
    assert.strictEqual(p.mediaById(m2.id), null); assert.ok(p.mediaById(m3.id));
    p.undo(); p.undo(); p.undo(); // zpět až před přesun do složky
    assert.strictEqual(p.bins.length, 0); assert.ok(p.mediaById(m1.id) && p.mediaById(m2.id) && p.mediaById(m3.id));
  });
  await t('SRT parser', () => {
    const c = parseSrt('1\n00:00:01,000 --> 00:00:02,500\nAhoj\nsvěte\n\n2\n00:00:03,000 --> 00:00:04,000\nDruhý\n');
    assert.strictEqual(c.length, 2); near(c[0].end, 2.5); assert.strictEqual(c[0].text, 'Ahoj\nsvěte');
  });

  const video = process.argv[2];
  if (video && fs.existsSync(video)) {
    const p = new Project();
    const api = createApi(p);
    await t('API buildSequence + getSequence na skutečném videu', async () => {
      const r = await api.buildSequence({ name: 'TEST', audioFades: 2, segments: [{ source: video, in: 10.03, out: 13.51 }, { source: video, in: 30, out: 32 }] });
      assert.strictEqual(r.segments, 2);
      assert.strictEqual(r.audioFades, 4);
      const g = api.getSequence({ sequence: r.sequenceID });
      assert.strictEqual(g.clips.length, 4);
      near(g.clips[0].inPoint, 10.0); near(g.clips[0].outPoint, 13.52);
      near(g.duration, 5.52);
    });
    await t('API removeRanges ripple', async () => {
      const r = api.removeRanges({ ranges: [{ start: 1, end: 2 }] });
      near(r.duration, 4.52);
    });
    await t('detekce střihů obrazu (ffmpeg)', async () => {
      const r = await api.detectSceneCuts({ source: video, ranges: [{ from: 0, to: 30 }] });
      assert.ok(Array.isArray(r.cuts));
      console.log('   střihy:', r.cuts.join(', ') || '(žádné)');
    });
    await t('export MP4', async () => {
      const out = path.join(require('../src/core/media').CACHE, 'export', 'test-export.mp4');
      const t0 = Date.now();
      const r = await api.exportSequence({ output: out });
      const pr = await require('../src/core/media').probe(out);
      console.log(`   ${r.sizeMB} MB, ${pr.duration.toFixed(3)} s, ${pr.width}×${pr.height}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      near(Math.round(pr.duration * 25) / 25, 4.52);
      assert.ok(pr.hasAudio && pr.hasVideo);
    });
    await t('přechody + exporty všech formátů', async () => {
      const r = await api.buildSequence({ name: 'TRANS', segments: [{ source: video, in: 100, out: 103 }, { source: video, in: 200, out: 203 }, { source: video, in: 300, out: 303 }] });
      const s = p.seqById(r.sequenceID);
      const md = () => 2000;
      const a = E.applyTransitionAt(s, 3, 'cross', 1, undefined, md);
      const b = E.applyTransitionAt(s, 6, 'dipBlack', 1, undefined, md);
      E.applyTransitionAt(s, 0, 'dipBlack', 0.5, undefined, md);
      assert.strictEqual(a.applied, 1); assert.strictEqual(b.applied, 1);
      assert.strictEqual(s.tracks.video[0].clips[1].vIn.type, 'cross');
      const media = require('../src/core/media');
      const ex = require('../src/core/exporter');
      const segs = ex.videoSegments(s, 0, 9);
      assert.ok(segs.some((x) => x.cross), 'segment s prolínačkou');
      for (const fmt of ['h264', 'h265', 'prores_hq', 'mov_h264', 'xdcam', 'dnxhr']) {
        const t0 = Date.now();
        const out = path.join(media.CACHE, 'export', 'fmt-' + fmt + '.' + ex.FORMATS[fmt].ext);
        const res = await ex.exportSequence(p, s, { output: out, format: fmt, loudness: fmt === 'h264' ? 'social' : 'off' });
        const { out: o } = await media.run(media.FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt,channels:format=duration', '-of', 'compact', res.output]);
        const info = String(o).trim().replace(/\r?\n/g, ' | ');
        console.log(`   ${fmt}: ${res.sizeMB} MB, ${((Date.now() - t0) / 1000).toFixed(1)} s · ${info}`);
        const dur = Number((String(o).match(/duration=([\d.]+)/) || [])[1]);
        assert.ok(Math.abs(dur - 9) < 0.1, fmt + ' délka ' + dur);
      }
      // snímek uprostřed prolínačky a ve zatmívačce
      const mp4 = path.join(media.CACHE, 'export', 'fmt-h264.mp4');
      await media.run(media.FFMPEG, ['-y', '-v', 'error', '-ss', '3', '-i', mp4, '-frames:v', '1', '-vf', 'scale=320:-2', mp4.replace('.mp4', '-cross.jpg')]);
      await media.run(media.FFMPEG, ['-y', '-v', 'error', '-ss', '5.98', '-i', mp4, '-frames:v', '1', '-vf', 'scale=320:-2', mp4.replace('.mp4', '-dip.jpg')]);
      console.log('   náhledy:', mp4.replace('.mp4', '-cross.jpg'), mp4.replace('.mp4', '-dip.jpg'));
    });
    await t('reframe 9:16', async () => {
      const src = p.sequences[0];
      const r = await api.reframeSequence({ sequence: src.id, num: 9, den: 16, width: 1080, height: 1920 });
      assert.strictEqual(r.width, 1080);
      const s = p.seqById(r.sequenceID);
      assert.ok(s.tracks.video[0].clips.every((c) => c.fit === 'cover'));
      console.log(`   záběrů ${r.shots}, střihů kamery ${r.cameraSplits}, obličej v ${r.facesFound}; posX ${s.tracks.video[0].clips.map((c) => c.posX.toFixed(2)).join(', ')}`);
      assert.ok(r.facesFound > 0, 'obličej nenalezen');
      const out = path.join(require('../src/core/media').CACHE, 'export', 'test-916.mp4');
      await api.exportSequence({ sequence: s.id, output: out });
      await require('../src/core/media').run(require('../src/core/media').FFMPEG, ['-y', '-v', 'error', '-ss', '1', '-i', out, '-frames:v', '1', '-vf', 'scale=270:-2', out.replace('.mp4', '.jpg')]);
      console.log('   náhled:', out.replace('.mp4', '.jpg'));
    });
  }
  // kolo 1: hranice věty v pauze a slova sekvence z přepisu (web/ai/transcripts.js)
  const TR = require('../web/ai/transcripts');
  await t('hranice: 20ms ticho uvnitř slova není pauza, bere se skutečná pauza', () => {
    // 2 s zvuku 16 kHz: slovo 0–0,8 s (s 25ms dírou v 0,5 s), pauza 0,8–1,0 s, slovo 1,0–2,0 s
    const x = new Float32Array(32000);
    for (let i = 0; i < x.length; i++) { const t0 = i / 16000; const speech = (t0 < 0.8 && !(t0 > 0.5 && t0 < 0.525)) || t0 >= 1.0; x[i] = speech ? 0.3 * Math.sin(i * 0.2) : 0.0005 * Math.sin(i * 0.37); }
    const thr = 0.3 / Math.SQRT2 * Math.pow(10, -15 / 20);
    // konec slova odhadnutý na 0,55 s (uvnitř slova, u díry): úzké okno [0,45; 0,8] → pauza musí být až za 0,8 s
    const r = TR.pauseNear(x, 0, 0.45, 0.8, 1.3, 1, thr);
    assert.ok(r.ok && r.t > 0.8 && r.t < 1.0, 'hranice ' + r.t.toFixed(3));
    // začátek odhadnutý na 1,1 s (uvnitř druhého slova): hledá dřív → pauza 0,8–1,0
    const q = TR.pauseNear(x, 0, 1.05, 1.2, 0.3, -1, thr);
    assert.ok(q.ok && q.t > 0.8 && q.t < 1.0, 'začátek ' + q.t.toFixed(3));
    // souvislá řeč bez pauzy → ok: false (panel radí přidat větu)
    const y = new Float32Array(32000).map((v, i) => 0.3 * Math.sin(i * 0.2));
    assert.strictEqual(TR.pauseNear(y, 0, 0.5, 0.8, 1.5, 1, thr).ok, false);
  });
  await t('titulky z přepisu: jen slova, která v klipu zazní, v čase sekvence', () => {
    const tr = { words: [{ w: 'Ahoj', s: 9.5, e: 9.9 }, { w: 'jak', s: 10.0, e: 10.3 }, { w: '-', s: 10.3, e: 10.35 }, { w: '- se', s: 10.4, e: 10.7 }, { w: 'máš', s: 10.8, e: 11.4 }, { w: 'dnes', s: 11.6, e: 12.0 }] };
    const ws = TR.clipWords(tr, { start: 5, in: 10, out: 11.5 });
    assert.deepStrictEqual(ws.map((w) => w.w), ['jak', 'se', 'máš']);
    near(ws[0].s, 5); near(ws[2].e, 6.4);
  });
  await t('hák: začátek 0,15 s před nástupem řeči, konec s dozněním 0,2 s (ne do další řeči)', () => {
    // pauza 0–0,9 s, řeč 0,9–2,0, pauza 2,0–2,25, řeč od 2,25
    const x = new Float32Array(48000);
    for (let i = 0; i < x.length; i++) { const t0 = i / 16000; const sp = (t0 >= 0.9 && t0 < 2.0) || t0 >= 2.25; x[i] = sp ? 0.3 * Math.sin(i * 0.2) : 0.0005 * Math.sin(i * 0.37); }
    const thr = 0.3 / Math.SQRT2 * Math.pow(10, -15 / 20);
    const tin = TR.tightenIn(x, 0, 0.1, thr);
    assert.ok(tin > 0.7 && tin < 0.8, 'In ' + tin.toFixed(3));
    const tout = TR.tightenOut(x, 0, 2.1, thr);
    assert.ok(tout > 2.08 && tout <= 2.2, 'Out ' + tout.toFixed(3));
  });
  await t('karaoke: první slovo fráze začne s řečí, slovo v tichu vypadne', () => {
    const x = new Float32Array(48000);
    for (let i = 0; i < x.length; i++) { const t0 = i / 16000; x[i] = (t0 >= 0.9 && t0 < 2.4) ? 0.3 * Math.sin(i * 0.2) : 0.0005 * Math.sin(i * 0.37); }
    const thr = 0.3 / Math.SQRT2 * Math.pow(10, -15 / 20);
    const ws = [{ w: 'to.', s: 0.1, e: 0.35 }, { w: 'Tady', s: 0.5, e: 0.9 }, { w: 'není', s: 0.9, e: 1.4 }, { w: 'jiná', s: 1.4, e: 2.4 }];
    const r = TR.speechAlign(ws, x, 0, thr);
    assert.deepStrictEqual(r.map((w) => w.w), ['Tady', 'není', 'jiná']);
    // vyslovené slovo s nepřesným časem (v tichu podle přepisu) nevypadne – jen konec předchozí věty
    const r2 = TR.speechAlign([{ w: 'Tak', s: 0.3, e: 0.5 }, { w: 'neříká', s: 0.9, e: 1.4 }, { w: 'se', s: 1.4, e: 2.4 }], x, 0, thr);
    assert.deepStrictEqual(r2.map((w) => w.w), ['Tak', 'neříká', 'se']);
    assert.ok(Math.abs(r[0].s - 0.9) < 0.05, 'Tady ' + r[0].s.toFixed(3));
    near(r[2].e, 2.4);
  });
  await t('titulky: úlomek předchozí věty v pauze na začátku klipu vypadne, vyslovené slovo zůstane', () => {
    // řeč 0,9–2,4 s; klip od 0,6 s. „to.“ (konec předchozí věty) časované do pauzy 0,62–0,8 s
    const x = new Float32Array(48000);
    for (let i = 0; i < x.length; i++) { const t0 = i / 16000; x[i] = (t0 >= 0.9 && t0 < 2.4) ? 0.3 * Math.sin(i * 0.2) : 0.0005 * Math.sin(i * 0.37); }
    const thr = 0.3 / Math.SQRT2 * Math.pow(10, -15 / 20);
    const sents = [{ w0: 0, w1: 2 }, { w0: 3, w1: 5 }];
    const ws = [{ w: 'zvládáš', s: 0.0, e: 0.3, k: 1 }, { w: 'to.', s: 0.62, e: 0.8, k: 2 }, { w: 'Tady', s: 0.95, e: 1.2, k: 3 }, { w: 'není', s: 1.2, e: 1.6, k: 4 }, { w: 'jiná', s: 1.6, e: 2.3, k: 5 }];
    const r = TR.dropEdgeFragments(ws, sents, { in: 0.6, out: 2.5 }, x, 0, thr);
    assert.deepStrictEqual(r.filter((w) => (w.s + w.e) / 2 >= 0.6).map((w) => w.w), ['Tady', 'není', 'jiná']);
    // dlouhá slepená věta: In v pauze, ale před hlavní větou ještě zazní slovo úlomku („Tak“ v 0,95 s) → zůstane
    const ws3 = [{ w: 'doporučila', s: 0.0, e: 0.3, k: 1 }, { w: 'Tak', s: 0.95, e: 1.1, k: 2 }, { w: 'Tady', s: 1.3, e: 1.5, k: 3 }, { w: 'není', s: 1.5, e: 1.9, k: 4 }, { w: 'jiná', s: 1.9, e: 2.3, k: 5 }];
    assert.ok(TR.dropEdgeFragments(ws3, [{ w0: 0, w1: 2 }, { w0: 3, w1: 5 }], { in: 0.6, out: 2.5 }, x, 0, thr).some((w) => w.w === 'Tak'));
    // ruční střih uprostřed řeči (In 0,95 s v řeči): úlomek předchozí věty je slyšet → zůstane
    const ws2 = ws.map((w) => (w.w === 'to.' ? Object.assign({}, w, { s: 0.96, e: 1.05 }) : w.w === 'Tady' ? Object.assign({}, w, { s: 1.06 }) : w));
    assert.ok(TR.dropEdgeFragments(ws2, sents, { in: 0.95, out: 2.5 }, x, 0, thr).some((w) => w.w === 'to.'));
  });
  await t('kraje výroku: „to.“ na konci zazní → zůstane; „stalo.“ z předchozí věty v pauze → vypadne', () => {
    // řeč 0,9–2,0 (věta B) a 2,05–2,2 („to.“ – konec věty B podle zvuku, přepis ho dal do věty C); pauza 2,2–2,5, Out 2,45
    const x = new Float32Array(48000);
    for (let i = 0; i < x.length; i++) { const t0 = i / 16000; x[i] = ((t0 >= 0.9 && t0 < 2.0) || (t0 >= 2.05 && t0 < 2.2)) ? 0.3 * Math.sin(i * 0.2) : 0.0005 * Math.sin(i * 0.37); }
    const thr = 0.3 / Math.SQRT2 * Math.pow(10, -15 / 20);
    const sents = [{ w0: 0, w1: 1 }, { w0: 2, w1: 4 }, { w0: 5, w1: 7 }];
    const ws = [{ w: 'co', s: 0.2, e: 0.4, k: 0 }, { w: 'stalo.', s: 0.62, e: 0.85, k: 1 }, { w: 'Ty', s: 0.9, e: 1.1, k: 2 }, { w: 'musíš', s: 1.1, e: 1.5, k: 3 }, { w: 'zvládnout', s: 1.5, e: 2.0, k: 4 },
      { w: 'to.', s: 2.05, e: 2.2, k: 5 }, { w: 'A', s: 2.7, e: 2.8, k: 6 }, { w: 'jediné', s: 2.8, e: 2.95, k: 7 }];
    const r = TR.dropEdgeFragments(ws, sents, { in: 0.75, out: 2.45 }, x, 0, thr).filter((w) => (w.s + w.e) / 2 >= 0.75 && (w.s + w.e) / 2 < 2.45).map((w) => w.w);
    assert.deepStrictEqual(r, ['Ty', 'musíš', 'zvládnout', 'to.']);
  });
  // kolo 4 (review-3): časy slov přepisu bývají proti zvuku pozdě o 0,1–0,6 s → o krajích rozhoduje pauza ve zvuku
  const sig = (spans) => { const x = new Float32Array(16000 * 5); for (let i = 0; i < x.length; i++) { const u = i / 16000; x[i] = spans.some(([a, b]) => u >= a && u < b) ? 0.3 * Math.sin(i * 0.2) : 0.0005 * Math.sin(i * 0.37); } return x; };
  await t('titulky: slovo před In v krátkém hlubokém propadu (přepis pozdě o 0,3 s) → bez titulku (výrok 23:20 „stalo.“)', async () => {
    // zvuk: „…vlastně stalo“ 0,2–1,70, mezera 60 ms, „Ale jako to uvědomění“ 1,76–3,0, pauza do 3,6
    const x = sig([[0.2, 1.7], [1.76, 3.0], [3.6, 4.5]]);
    const words = [{ w: 'vlastně', s: 1.37, e: 1.70 }, { w: 'stalo.', s: 1.73, e: 2.02 }, { w: 'Ale', s: 2.04, e: 2.24 }, { w: 'jako', s: 2.26, e: 2.51 },
      { w: 'to', s: 2.53, e: 2.68 }, { w: 'uvědomění.', s: 2.69, e: 3.25 }, { w: 'Zrovna', s: 3.9, e: 4.3 }];
    const tr = { words, duration: 5, sentences: TR.sentences(words), model: 'onnx-community/whisper-large-v3-turbo_timestamped' };
    const r = await TR.clipCaptionWords({ pcm16k: x }, tr, { in: 1.73, out: 3.25, start: 0 });
    assert.deepStrictEqual(r.map((w) => w.w), ['Ale', 'jako', 'to', 'uvědomění.']);
  });
  await t('titulky: poslední slovo, které podle přepisu leží za Out (přepis pozdě o 0,6 s), zazní → zůstane (V5 „to.“)', async () => {
    // zvuk: věta 0,5–2,0 (končí „…zvládnout to.“), pauza 2,0–2,6, další věta od 2,6; Out 2,2
    const x = sig([[0.5, 2.0], [2.6, 3.5]]);
    const words = [{ w: 'My', s: 0.6, e: 0.8 }, { w: 'se', s: 0.8, e: 1.0 }, { w: 'musíme', s: 1.0, e: 1.85 }, { w: 'zvládnout', s: 1.9, e: 2.45 },
      { w: 'to.', s: 2.5, e: 2.8 }, { w: 'Když', s: 2.82, e: 3.1 }, { w: 'jsem', s: 3.1, e: 3.4 }];
    const tr = { words, duration: 5, sentences: TR.sentences(words) };
    const r = await TR.clipCaptionWords({ pcm16k: x }, tr, { in: 0.35, out: 2.2, start: 0 });
    assert.deepStrictEqual(r.map((w) => w.w), ['My', 'se', 'musíme', 'zvládnout', 'to.']);
    assert.ok(r[r.length - 1].e <= 2.2 + 1e-9, 'konec titulku za Out');
  });
  await t('titulky: první slovo věty po nádechu („tak“ / „Takže“) nevypadne, když nádech přepis posune', async () => {
    // zvuk: „…stalo,“ do 0,38, ticho, nádech 0,48–0,62 (slabší), hluboký propad, „tak neříkat…“ od 0,70
    const x = sig([[0.0, 0.38], [0.70, 2.5]]);
    for (let i = Math.round(0.48 * 16000); i < 0.62 * 16000; i++) x[i] = 0.06 * Math.sin(i * 0.9);
    const words = [{ w: 'stalo,', s: 0.06, e: 0.57 }, { w: 'tak', s: 0.75, e: 1.05 }, { w: 'neříkat', s: 1.07, e: 1.66 }, { w: 'tyhle', s: 1.7, e: 2.1 }, { w: 'věci.', s: 2.1, e: 2.5 }];
    const tr = { words, duration: 5, sentences: TR.sentences(words) };
    const r = await TR.clipCaptionWords({ pcm16k: x }, tr, { in: 0.66, out: 2.6, start: 0 });
    assert.deepStrictEqual(r.map((w) => w.w), ['tak', 'neříkat', 'tyhle', 'věci.']);
  });
  await t('hranice v souvislé řeči: varování podle zvuku, ne podle časů přepisu (cutBounds.inOk)', async () => {
    // hluboký 60ms propad mezi větami = čistá hranice (bez varování); střih uprostřed souvislé řeči = varování
    const x = sig([[0.2, 1.7], [1.76, 3.0], [3.6, 4.5]]);
    const words = [{ w: 'stalo.', s: 1.3, e: 1.72 }, { w: 'Ale', s: 1.8, e: 2.0 }, { w: 'jako', s: 2.0, e: 2.95 }, { w: 'Zrovna', s: 3.7, e: 4.4 }];
    const tr = { words, duration: 5, sentences: TR.sentences(words) };
    const b = await TR.cutBounds({ pcm16k: x }, tr, 1, 2);
    assert.ok(b.inOk && b.outOk, JSON.stringify(b));
    const y = sig([[0.2, 4.5]]);
    const b2 = await TR.cutBounds({ pcm16k: y }, tr, 1, 2);
    assert.ok(!b2.inOk, 'souvislá řeč bez varování');
  });
  await t('halucinace: „www…“ přes hudbu a „Titulky vytvořil …“ vypadnou, vyslovená adresa zůstane', () => {
    const words = [{ w: 'www.hradeckralove.cz', s: 0, e: 8.56 }, { w: 'Talk.', s: 9.3, e: 9.64 }, { w: 'Psala', s: 10, e: 10.3 }, { w: 'jsem', s: 10.3, e: 10.5 },
      { w: 'na', s: 10.5, e: 10.6 }, { w: 'web', s: 10.6, e: 10.8 }, { w: 'Nova.cz.', s: 10.8, e: 11.3 }, { w: 'Titulky', s: 20, e: 21.5 }, { w: 'vytvořil', s: 21.6, e: 23 }, { w: 'JohnyX.', s: 23.1, e: 24.8 }];
    const r = TR.dropHallucinations(words);
    assert.deepStrictEqual(r.words.map((w) => w.w), ['Talk.', 'Psala', 'jsem', 'na', 'web', 'Nova.cz.']);
    assert.deepStrictEqual(r.removed.map((x) => x.text), ['www.hradeckralove.cz', 'Titulky vytvořil JohnyX.']);
    assert.ok(TR.hallucinated('Titulky vytvořil JohnyX.') && !TR.hallucinated('Titulky jsou hotové.'));
  });
  await t('export: sekundové bloky zvuku bez prázdného posledního bloku (16,000 01 s → AudioData s 0 vzorky, regrese kolo 4)', () => {
    const { audioBlocks } = require('../src/core/util');
    assert.deepStrictEqual(audioBlocks(16.00001, 48000), new Array(16).fill(48000));
    assert.deepStrictEqual(audioBlocks(2.5, 48000), [48000, 48000, 24000]);
    assert.ok(audioBlocks(15.96, 48000).every((n) => n > 0));
  });
  await t('B1: vložení z Přepisu po titulcích nerozřízne klip a titulky zůstanou na svém klipu (kolo 5)', () => {
    const s = seqWith([10, 26]); // „V5“ 0–16 s
    s.captions = [{ start: 0.15, end: 1.84, text: 'My jsme vůbec neměli' }, { start: 2, end: 15.9, text: 'zbytek' }];
    s.playhead = 0.2; // sem hlavu dřív přesunulo „Vytvořit titulky“
    const p = E.transcriptInsertPoint(s, s.playhead);
    assert.strictEqual(p.where, 'playhead'); near(p.at, 0); // hlava 0,2 s od začátku sekvence = hranice → před V5
    const p2 = E.transcriptInsertPoint(s, 7);
    assert.deepStrictEqual([p2.where, p2.at], ['end', 16]);
    E.editFromSource(s, M, 50, 69.88, p2.at, 'insert');
    const v = s.tracks.video[0].clips;
    assert.ok(v.every((c) => c.out - c.in >= 1), 'útržek klipu');
    near(v[0].start, 0); near(v[0].in, 10); near(v[1].start, 16);
    assert.deepStrictEqual(s.captions.map((c) => c.start), [0.15, 2]); // titulky V5 beze změny
    assert.deepStrictEqual(E.uncaptionedRanges(s).map((r) => [r.start, +r.end.toFixed(2)]), [[16, 35.88]]); // doplnit jen V2
    // vložení na začátek: titulky V5 se posunou přesně o délku vloženého úseku
    E.editFromSource(s, M, 80, 85, p.at, 'insert');
    near(s.captions[0].start, 5.15); near(s.captions[1].start, 7);
  });
  await t('notebook: odhady pro lidi a titulky z přesného úseku jen ze slov uvnitř klipu (kolo 5)', () => {
    const { aboutT } = require('../src/core/util');
    assert.deepStrictEqual([aboutT(17.7, true), aboutT(52, true), aboutT(100, true), aboutT(150, true), aboutT(30, false)], ['asi 20 s', 'asi minutu', 'asi 1 min 40 s', 'asi 3 min', 'about 30 s']);
    // přesný přepis zvuku klipu [In, Out]: slova už jsou v čase zdroje uvnitř klipu → titulky v čase sekvence
    const ws = [{ w: 'A', s: 104.3, e: 104.4 }, { w: 'zjistilo', s: 104.45, e: 104.9 }, { w: 'pozdě.', s: 106.0, e: 106.6 }];
    const r = TR.clipWords({ words: ws }, { in: 104.25, out: 123.37, start: 16.32 });
    assert.deepStrictEqual(r.map((w) => w.w), ['A', 'zjistilo', 'pozdě.']);
    near(r[0].s, 16.37);
    assert.deepStrictEqual(TR.prefetchState().state, 'none');
  });
  await t('rozhraní: žádné id dvakrát v jednom stavu panelu (redaktor-5: trNext = šipka hledání i tlačítko titulků)', () => {
    // id, která se v kódu opakují jen v různých větvích (nikdy nejsou vidět současně)
    const branches = new Set(['trStatus', 'trCount', 'trList', 'trFoot', 'capList', 'capFoot', 'trEmptyBtn', 'trIns', 'trInsMore', 'trAuto', 'trQ', 'trPf', 'trStop', 'trGo']);
    for (const f of ['src/ui/transcript-panel.js', 'src/ui/caption-list.js']) {
      const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
      const ids = [...src.matchAll(/id="([A-Za-z][\w-]*)"/g)].map((m) => m[1]);
      const dup = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))].filter((x) => !branches.has(x));
      assert.deepStrictEqual(dup, [], f + ': ' + dup.join(', '));
    }
  });
  await t('české uvozovky v titulcích', () => {
    const CLq = require('../src/core/captionlayout');
    assert.strictEqual(CLq.czQuotes('řekl: "Já jedu za tebou," a'), 'řekl: „Já jedu za tebou,“ a');
    assert.strictEqual(CLq.czQuotes("it's"), "it's");
  });
  await t('WER: záměny, vypuštění, vložení', () => {
    const W = require('./asr-wer');
    const r = W.wer('Ty nemáš v tu chvíli jinou možnost.', 'Ty ne máš v tuh výle jinou možnost');
    assert.strictEqual(r.n, 7);
    assert.strictEqual(r.sub + r.del + r.ins, 4);
    assert.strictEqual(W.wer('Je[?] jí teď líp', 'je jí teď líp').wer, 0);
  });
  await t('oprava titulku → přepis: slova v úseku nahradí opravený text, sousedé zůstanou', () => {
    const tr = { words: [{ w: 'nic', s: 0, e: 0.4 }, { w: 'slišet.', s: 0.5, e: 1.0 }, { w: 'My', s: 1.2, e: 1.4 }, { w: 'potřebujem', s: 1.4, e: 2.0 }, { w: 'jenom', s: 2.1, e: 2.5 }], sentences: [] };
    const r = TR.applyFixes(tr, [{ s: 0.5, e: 2.0, text: 'slyšet. My potřebujeme' }]);
    assert.deepStrictEqual(r.words.map((w) => w.w), ['nic', 'slyšet.', 'My', 'potřebujeme', 'jenom']);
    near(r.words[1].s, 0.5); assert.ok(r.words[3].e <= 2.0 + 1e-9);
    assert.ok(r.sentences.length >= 2, 'věty přepočítané');
    assert.strictEqual(tr.words[1].w, 'slišet.', 'původní přepis beze změny');
    // dopsané slovo na kraji opravy, které v přepisu je hned před úsekem → nezdvojí se
    const t2 = { words: [{ w: 'Tak', s: 0.0, e: 0.2 }, { w: 'neříká', s: 0.3, e: 0.6 }, { w: 'se', s: 0.6, e: 0.8 }, { w: 'tyhle', s: 0.9, e: 1.2 }], sentences: [] };
    const r3 = TR.applyFixes(t2, [{ s: 0.3, e: 0.8, text: 'Tak neříkejte' }]);
    assert.deepStrictEqual(r3.words.map((w) => w.w), ['Tak', 'neříkejte', 'tyhle']);
  });
  await t('oprava titulku najde svá slova v přepisu i při posunutých časech', () => {
    const ws = [{ w: 'nepotřebujeme', s: 9.57, e: 10.2 }, { w: 'nic', s: 10.34, e: 10.5 }, { w: 'slišet.', s: 10.55, e: 10.9 }, { w: 'My', s: 10.99, e: 11.1 }];
    const sp = TR.matchSpan(ws, 10.2, 10.86, 'nic slišet.');
    assert.ok(sp && Math.abs(sp.s - 10.34) < 1e-6 && Math.abs(sp.e - 10.9) < 1e-6, JSON.stringify(sp));
    assert.strictEqual(TR.matchSpan(ws, 10.2, 10.86, 'úplně jiný text tady'), null);
  });
  await t('přepis: věta > 8 s se rozdělí na pauze u čárky, oprava i hledání fungují dál', () => {
    // 16 s věta: slova po 0,5 s, pauza 0,4 s po čárce v 7 s a 0,3 s bez čárky v 11 s
    const ws = []; let at = 0;
    for (let i = 0; i < 30; i++) { const w = i === 13 ? 'rodina,' : i === 21 ? 'domů' : 'slovo' + i; ws.push({ w, s: at, e: at + 0.45 }); at += 0.5 + (i === 13 ? 0.4 : i === 21 ? 0.3 : 0); }
    ws[29].w = 'konec.';
    const S = TR.sentences(ws);
    assert.ok(S.length >= 2, 'rozděleno: ' + S.length);
    assert.ok(S.every((s) => s.e - s.s <= 8.01), S.map((s) => (s.e - s.s).toFixed(1)).join(', '));
    assert.strictEqual(ws[S[0].w1].w, 'rodina,', 'první kus končí u čárky');
    assert.ok(S[1].cont, 'další kus = pokračování věty');
    const fixed = TR.applyFixes({ words: ws, sentences: S }, [{ s: ws[14].s, e: ws[14].e, text: 'opraveno' }]);
    assert.ok(fixed.words.some((w) => w.w === 'opraveno') && fixed.sentences.every((s) => s.e - s.s <= 8.01));
  });
  await t('díry v přepisu: řeč bez slov > 3 s se najde (i pod jedním nesmyslně dlouhým „slovem“)', () => {
    const x = new Float32Array(16000 * 12);
    for (let i = 0; i < x.length; i++) { const t0 = i / 16000; x[i] = (t0 < 10 && Math.floor(t0 * 4) % 4 !== 3) ? 0.3 * Math.sin(i * 0.2) : 0.0005 * Math.sin(i * 0.37); }
    const thr = 0.3 / Math.SQRT2 * Math.pow(10, -15 / 20);
    const h = TR.findHoles([{ w: 'Krasný', s: 0, e: 9.5 }, { w: 'den.', s: 9.6, e: 10 }], x, 0, thr, 0, 12);
    assert.strictEqual(h.length, 1); assert.ok(h[0].s < 0.5 && h[0].e > 9, JSON.stringify(h));
    assert.strictEqual(TR.findHoles([{ w: 'a', s: 0, e: 2.5 }, { w: 'b', s: 2.6, e: 5 }, { w: 'c', s: 5.1, e: 7.6 }, { w: 'd', s: 7.7, e: 10 }], x, 0, thr, 0, 12).length, 0);
  });
  await t('Zpět vrací i opravy přepisu (asrFixes v kroku Zpět)', () => {
    const p = new Project();
    p.edit('Edit Caption', () => { p.asrFixes = { m1: [{ s: 1, e: 2, text: 'x' }] }; });
    assert.strictEqual(p.asrFixes.m1.length, 1);
    p.undo();
    assert.ok(!p.asrFixes.m1);
    p.redo();
    assert.strictEqual(p.asrFixes.m1[0].text, 'x');
  });
  await t('bezpečnost: projekt z cizí ruky se při načtení vyčistí (S12 – podvržený .pzcut spustil kód)', () => {
    const raw = JSON.parse('{"__proto__":{"polluted":1},"name":"P","media":[{"id":"m1","name":"<img src=x onerror=alert(1)>","width":"1920\\" onmouseover=x","thumbUrl":"javascript:x","thumb":"C:/x\'.png","path":"C:/a.mp4"},{"id":"bad\\"><img>","name":"x"}],'
      + '"sequences":[{"id":"s1\\"><img>","name":"x"},{"id":"s2","name":"<b>","fps":"25","markers":[{"time":1,"type":"Comment","name":"n"}],'
      + '"tracks":{"video":[{"clips":[{"id":"c1","mediaId":"m1","gainDb":"<script>","vIn":{"type":"<x>","dur":1},"vOut":{"type":"dipBlack","dur":"1"},"start":0,"in":0,"out":2,"constructor":{"x":1}}]}]}}],'
      + '"openSequenceIds":["s2","x\\"y"]}');
    const p = new Project();
    p.load(raw, null);
    assert.strictEqual(({}).polluted, undefined);
    assert.strictEqual(p.media.length, 1); assert.strictEqual(p.media[0].width, 0); assert.ok(!('thumbUrl' in p.media[0]) && !('thumb' in p.media[0]));
    assert.strictEqual(p.sequences.length, 1); assert.strictEqual(p.sequences[0].fps, 25);
    const c = p.sequences[0].tracks.video[0].clips[0];
    assert.strictEqual(c.gainDb, 0); assert.strictEqual(c.vIn, null); assert.strictEqual(c.vOut.type, 'dipBlack'); assert.strictEqual(c.vOut.dur, 1);
    assert.ok(!Object.prototype.hasOwnProperty.call(c, 'constructor'));
    assert.strictEqual(p.sequences[0].markers[0].type, 'Comment');
    assert.deepStrictEqual(p.openSequenceIds, ['s2']);
    assert.strictEqual(require('../src/core/sanitize').esc('"<a>\'&'), '&quot;&lt;a&gt;&#39;&amp;');
  });
  await t('starší projekt bez openSequenceIds otevře aktivní sekvenci; uncBlocked se nepřebírá (revize S14)', () => {
    const p = new Project();
    p.load({ name: 'x', media: [{ id: 'm1', path: 'a.mp4', uncBlocked: true }], sequences: [{ id: 's1', name: 'A', tracks: {} }], activeSequenceId: 's1' }, null);
    assert.deepStrictEqual(p.openSequenceIds, ['s1']);
    assert.ok(!('uncBlocked' in p.media[0]));
  });
  await t('média mimo místní disk z projektu jsou offline a zablokovaná (S15 Bezpečnost – i řídicí znaky, file:, URL)', () => {
    process.env.PZ_CHECK_PATHS = '1';
    delete require.cache[require.resolve('../src/core/sanitize')];
    const SAN = require('../src/core/sanitize');
    const B = '\\';
    const net = [B + B + 'srv' + B + 'a.mp4', '//srv/a.mp4', '/' + B + 'srv' + B + 'a.mp4', B + B + '?' + B + 'UNC' + B + 'srv' + B + 'a.mp4',
      B + '??' + B + 'UNC' + B + 'srv' + B + 'a', B + B + '?' + B + 'GLOBALROOT' + B + 'Device' + B + 'Mup' + B + 'srv' + B + 'a',
      '\u0001' + B + B + 'srv' + B + 'a.mp4', 'file:' + B + B + 'srv' + B + 'a.mp4', 'file://srv/a.mp4', 'http://srv/a.mp4', 'concat:a|b',
      'subfile:,,start,0,end,0,:' + B + B + 'srv' + B + 'a', B + B + '.' + B + 'C:' + B + '..' + B + 'UNC' + B + 'srv' + B + 'a', 'C:' + B + 'x' + B + '..' + B + 'UNC' + B + 'srv' + B + 'a', 'a.mp4'];
    const local = ['C:' + B + 'Videos' + B + 'a.mp4', 'O:/AI/a.mp4', B + B + '?' + B + 'C:' + B + 'Videos' + B + 'a.mp4'];
    const d = SAN.sanitizeProject({ media: [...net, ...local].map((p, i) => ({ id: 'm' + i, path: p, playable: true, missing: false, proxy: B + B + 'srv' + B + 'p.mp4' })), sequences: [] });
    for (let i = 0; i < net.length; i++) {
      const m = d.media[i];
      assert.ok(m.uncBlocked && m.missing === true && m.playable === false && !('proxy' in m), 'nezablokováno: ' + JSON.stringify(net[i]));
    }
    for (let i = 0; i < local.length; i++) assert.ok(!d.media[net.length + i].uncBlocked, 'místní zablokováno: ' + local[i]);
    assert.strictEqual(d.media[0].uncBlocked, 'srv');
    assert.strictEqual(d.media[6].uncBlocked, 'srv'); // řídicí znak se odstranil a teprve pak rozhodlo
    delete process.env.PZ_CHECK_PATHS;
    delete require.cache[require.resolve('../src/core/sanitize')];
  });
  await t('export nepřepíše zdroj ani bez přípony / přes jiný zápis cesty (revize S14)', async () => {
    const os = require('os');
    const ex = require('../src/core/exporter');
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-ow-'));
    const src = path.join(d, 'rozhovor.mp4');
    fs.writeFileSync(src, 'zdroj');
    const p = new Project();
    p.load({ name: 'x', media: [{ id: 'm1', path: src, name: 'rozhovor.mp4' }], sequences: [{ id: 's1', name: 'A', tracks: { video: [{ clips: [] }], audio: [{ clips: [] }] } }] }, null);
    for (const out of [path.join(d, 'rozhovor'), path.join(d, 'ROZHOVOR.MP4'), path.join(d, '.', 'rozhovor.mp4')]) {
      await assert.rejects(ex.exportSequence(p, p.sequences[0], { output: out }), /overwrite the source/);
    }
    assert.strictEqual(fs.readFileSync(src, 'utf8'), 'zdroj');
    fs.rmSync(d, { recursive: true, force: true });
  });
  await t('výřez po záběrech: geometrie (klik na osobu → střed výřezu, dva lidé v obraze zdroje)', () => {
    const FR = require('../src/core/framing');
    for (const x of [0.3, 0.5, 0.62]) {
      const c = { fit: 'cover', scale: 1, posX: FR.posXFor(x, 1920, 1080, 1080, 1920) };
      const v = FR.visibleSpan(c, 1920, 1080, 1080, 1920);
      near((v.x0 + v.x1) / 2, x, 'střed výřezu');
    }
    const f = FR.defaultSplit([{ x: 0.25, y: 0.3, w: 0.05 }, { x: 0.8, y: 0.35, w: 0.06 }, { x: 0.5, y: 0.5, w: 0.01 }]);
    assert.ok(f.a.x < f.b.x, 'horní = levá osoba');
    const [h1, h2] = FR.halves(1920);
    assert.strictEqual(h1 + h2, 1920);
    for (const h of [f.a, f.b, { x: 0, y: 0, w: 1 }, { x: 1, y: 1, w: 0.1 }]) {
      const r = FR.splitRect(h, 1920, 1080, 1080, h1);
      assert.ok(r.sx >= 0 && r.sy >= 0 && r.sx + r.sw <= 1920 + 1e-6 && r.sy + r.sh <= 1080 + 1e-6, 'výřez uvnitř zdroje');
      near(r.sw / r.sh, 1080 / h1, 'poměr půlky');
    }
    const c2 = { fit: 'cover', posX: 0.2 };
    FR.rememberAuto(c2); c2.posX = -0.5; c2.frame = { mode: 'fit' };
    assert.ok(FR.isChanged(c2));
    FR.resetToAuto(c2);
    assert.ok(!FR.isChanged(c2)); near(c2.posX, 0.2);
  });
  await t('výřez po záběrech: podvržené clip.frame z projektu → jen známý režim a čísla (hodnoty jdou do ffmpeg)', () => {
    const SAN = require('../src/core/sanitize');
    const d = SAN.sanitizeProject({ media: [{ id: 'm1', path: 'C:/a.mp4' }], sequences: [{ id: 's1', tracks: { video: [{ clips: [
      { id: 'c1', mediaId: 'm1', frame: { mode: 'split', a: { x: '0.5,drawtext=text=x', y: 1e9, w: -3 }, b: 'x' } },
      { id: 'c2', mediaId: 'm1', frame: { mode: 'evil;rm' }, frameAuto: 'x' },
      { id: 'c3', mediaId: 'm1', frame: { mode: 'fit', extra: 1 } },
    ] }], audio: [] } }] });
    const [c1, c2, c3] = d.sequences[0].tracks.video[0].clips;
    assert.deepStrictEqual(c1.frame, { mode: 'split', a: { x: 0.3, y: 1, w: 0.1 }, b: { x: 0.7, y: 0.4, w: 0.42 } });
    assert.ok(!('frame' in c2) && !('frameAuto' in c2));
    assert.deepStrictEqual(c3.frame, { mode: 'fit' });
    const vf = require('../src/core/framing').ffmpegFilter(c1, 1920, 1080, 1080, 1920, 'yuv420p', 'fps=25,');
    assert.ok(!/drawtext|NaN|undefined/.test(vf), vf);
  });
  await t('výřez po záběrech: export 9:16 – výřez, celý záběr s rozmazaným pozadím, dva lidé, prolínačka mezi nimi', async () => {
    const os = require('os');
    const media = require('../src/core/media');
    const ex = require('../src/core/exporter');
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pz-fr-'));
    const src = path.join(d, 'src.mp4');
    await media.run(media.FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=25:d=7', '-f', 'lavfi', '-i', 'sine=f=440:d=7',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
    const p = new Project();
    const m = Object.assign({}, M, { id: 'mf', path: src, name: 'src.mp4', duration: 7 });
    p.media.push(m);
    const s = newSequence({ fps: 25, width: 1080, height: 1920 });
    E.editFromSource(s, m, 0, 2, 0, 'overwrite');
    E.editFromSource(s, m, 2, 4, 2, 'overwrite');
    E.editFromSource(s, m, 4, 6, 4, 'overwrite');
    const [a, b, c] = s.tracks.video[0].clips;
    for (const x of [a, b, c]) x.fit = 'cover';
    a.posX = 0.5;
    b.frame = { mode: 'fit' };
    c.frame = require('../src/core/framing').defaultSplit([]);
    p.sequences.push(s); p.activeSequenceId = s.id;
    assert.strictEqual(E.applyTransitionAt(s, 4, 'cross', 0.6, undefined, () => 2000).applied, 1);
    const out = path.join(d, 'out.mp4');
    const res = await ex.exportSequence(p, s, { output: out, format: 'h264', loudness: 'off' });
    const { out: o } = await media.run(media.FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'compact', res.output]);
    assert.ok(/width=1080\|height=1920/.test(String(o)), String(o));
    const dur = Number((String(o).match(/duration=([\d.]+)/) || [])[1]);
    assert.ok(Math.abs(dur - 6) < 0.1, 'délka ' + dur);
    // pás nad celým záběrem (rozmazané pozadí) není černý; v dělené půlce je obraz nahoře i dole
    const px = async (t, y) => {
      const r = await media.run(media.FFMPEG, ['-v', 'error', '-ss', String(t), '-i', res.output, '-frames:v', '1', '-vf', `crop=1080:40:0:${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], { binary: true });
      return r.out && r.out.length ? r.out[0] : (Buffer.isBuffer(r.stdout) ? r.stdout[0] : -1);
    };
    const bgTop = await px(3, 100);
    if (bgTop >= 0) assert.ok(bgTop > 20, 'rozmazané pozadí nad celým záběrem: jas ' + bgTop);
    if (process.env.PZ_KEEP) console.log('   výstup:', res.output); else fs.rmSync(d, { recursive: true, force: true });
  });
  /* ---- Čisté střihy: mapa střihů, brána a ověření na SYNTETICKÉM zvuku se známou pravdou (bez ffmpeg a médií) ---- */
  {
    const CT = require('../web/ai/transcripts');
    const CC = require('../web/ai/cleancut');
    const SR = 16000;
    // „slova“ = šumové záblesky s hladkou obálkou, mezi nimi ticho (šum 0,0003); gap = ticho za slovem v s (0 = bez mezery)
    function synth(spec, lead = 0.5, tail = 1.0) {
      let seed = 12345;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
      let total = lead + tail; for (const s of spec) total += s.d + (s.gap || 0);
      const pcm = new Float32Array(Math.round(total * SR));
      for (let i = 0; i < pcm.length; i++) pcm[i] = rnd() * 0.0003;
      const words = [], quiet = [];
      let at = lead;
      for (const s of spec) {
        const n0 = Math.round(at * SR), n = Math.round(s.d * SR), ramp = Math.round(0.004 * SR);
        for (let i = 0; i < n; i++) pcm[n0 + i] += rnd() * 0.3 * Math.min(1, i / ramp, (n - i) / ramp);
        words.push({ w: s.w || 'slovo', s: at, e: at + s.d });
        at += s.d;
        if (s.gap) quiet.push([at, at + s.gap]);
        at += s.gap || 0;
      }
      return { pcm, words, quiet, duration: pcm.length / SR };
    }
    const inQuiet = (q, u) => q.some(([a, b]) => u >= a - 1e-6 && u <= b + 1e-6) || u < 0.5 || false;
    const mk = (S) => { const t = { words: S.words, duration: S.duration }; t.sentences = CT.sentences(S.words); return { t, file: { pcm16k: S.pcm, name: 'syn' } }; };
    // pravda: mezery 0,40 / 0,15 / 0 (souvislá řeč) / 0,05 (hluboký propad, ale kratší než pauza 60 ms) / 0,30 / 0,02 (příliš krátká) / 0,40 / 0 / 0,50
    const GAPS = [0.4, 0.15, 0, 0.05, 0.3, 0.02, 0.4, 0, 0.5];
    const spec = GAPS.map((g, i) => ({ w: 'w' + i + (i === 0 || i === 4 || i === 8 ? '.' : ''), d: 0.5 + (i % 2) * 0.1, gap: g })).concat([{ w: 'konec.', d: 0.4, gap: 0 }]);
    const S1 = synth(spec);

    await t('cutMap: mezera bez ticha nebo s tichem 20 ms je nečistá, mezery ≥ 50 ms (hluboký propad) a 0,15 s čisté', async () => {
      const { t: tr, file } = mk(S1);
      const map = CT.cutMap(file, tr, 0);
      const truth = { 0: true, 1: true, 2: false, 3: true, 4: true, 5: false, 6: true, 7: false, 8: true };
      for (const [k, want] of Object.entries(truth)) {
        const B = await map.boundary(Number(k));
        assert.strictEqual(B.ok, want, `mezera ${k}: ok=${B.ok} (${B.why}), čekáno ${want}`);
      }
    });
    await t('toWords: časy po slovech z modelu se převezmou (bez approx, oříznuté na kousek); chybí-li čas, kousek se rozpočítá (approx)', async () => {
      const chunks = [{ text: ' Dobrý', ts: [0.2, 0.5] }, { text: ' den,', ts: [0.5, 0.9] }, { text: ' vítejte.', ts: [1.4, 30.4] }];
      const w = CT.toWords({ words: true, chunks }, 100, 129);
      assert.deepStrictEqual(w.map((x) => x.w), ['Dobrý', 'den,', 'vítejte.']);
      assert.ok(w.every((x) => !x.approx), 'časy z modelu nejsou přibližné');
      assert.ok(Math.abs(w[0].s - 100.2) < 1e-9 && Math.abs(w[1].e - 100.9) < 1e-9, JSON.stringify(w));
      assert.ok(w[2].e <= 129 + 1e-9, 'konec slova nepřesáhne konec kousku: ' + w[2].e);
      const bad = CT.toWords({ words: true, chunks: [{ text: ' Dobrý', ts: [0.2, 0.5] }, { text: ' den.', ts: [0.5, null] }] }, 100, 104);
      assert.deepStrictEqual(bad.map((x) => x.w), ['Dobrý', 'den.']);
      assert.ok(bad.every((x) => x.approx) && bad[0].s >= 100 && bad[1].e <= 104, 'bez časů slov přibližně v rozsahu kousku: ' + JSON.stringify(bad));
      assert.deepStrictEqual(CT.toWords({ words: true, chunks: [] }, 0, 10), []);
    });
    await t('cutCheck: krátká pauza (100 ms) je bez přepisu „short“, s přesnými časy slov na mezeře přepisu čistá, s posunutými časy ne', async () => {
      const S = synth([{ w: 'a.', d: 0.5, gap: 0.4 }, { w: 'b', d: 0.5, gap: 0.1 }, { w: 'c.', d: 0.5, gap: 0.4 }, { w: 'd.', d: 0.5, gap: 0 }]);
      const file = { pcm16k: S.pcm, name: 'syn' };
      const mid = (S.quiet[1][0] + S.quiet[1][1]) / 2;
      const r0 = await CT.cutCheck(file, mid);
      assert.strictEqual(r0.state, 'short', JSON.stringify(r0));
      const r1 = await CT.cutCheck(file, mid, S.words);
      assert.ok(r1.clean === true && r1.state === 'clean' && r1.onGap === true, JSON.stringify(r1));
      const off = S.words.map((w) => ({ w: w.w, s: w.s + 0.25, e: w.e + 0.25 }));
      const r2 = await CT.cutCheck(file, mid, off);
      assert.strictEqual(r2.state, 'short', 'mezera přepisu jinde → krátké ticho nestačí: ' + JSON.stringify(r2));
    });
    await t('cutMap: slabá sykavka na kraji slova (jen výšky, ~25 dB pod řečí) není ticho – řez jí neprochází a pauzu neprodlužuje', async () => {
      const gaps = [0.4, 0.22, 0.42, 0.4, 0];
      const S = synth(gaps.map((g, i) => ({ w: 's' + i + '.', d: 0.5, gap: g })));
      // sykavka = prvních 120 ms mezery za slovem 1 a 2: šum jen ve výškách (druhá diference), širokopásmově ~25 dB pod slovem
      let seed = 777; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
      const sib = [S.quiet[1][0], S.quiet[2][0]];
      for (const a of sib) {
        const n0 = Math.round(a * SR), n = Math.round(0.12 * SR); let p1 = rnd(), p2 = rnd();
        for (let i = 0; i < n; i++) { const r = rnd(); S.pcm[n0 + i] += (r - 2 * p1 + p2) * 0.007; p2 = p1; p1 = r; }
      }
      const { t: tr, file } = mk(S);
      const ap = { words: tr.words.map((w) => Object.assign({}, w, { approx: true })), duration: tr.duration }; ap.sentences = CT.sentences(ap.words);
      const web = CT.cutMap(file, ap, 0);
      const B1 = await web.boundary(1); // za sykavkou zbývá jen 100 ms ticha: dřív 220 ms „ticha“ a řez v sykavce
      assert.strictEqual(B1.ok, false, 'web: 100 ms za sykavkou nestačí: ' + JSON.stringify([B1.ok, B1.why, B1.endT]));
      const B2 = await web.boundary(2); // za sykavkou 300 ms ticha: čisté, řez až za ní
      assert.ok(B2.ok && B2.endT >= sib[1] + 0.1 && B2.startT >= sib[1] + 0.1, 'web: řez za sykavkou: ' + JSON.stringify([B2.ok, B2.why, B2.endT, B2.startT, sib[1] + 0.12]));
      const P1 = await CT.cutMap(file, tr, 0).boundary(1); // přesné časy slov: 100 ms stačí, ale řez leží za sykavkou
      assert.ok(P1.ok && P1.endT >= sib[0] + 0.1 && P1.startT >= sib[0] + 0.1, 'přesné: řez za sykavkou: ' + JSON.stringify([P1.ok, P1.why, P1.endT, P1.startT, sib[0] + 0.12]));
    });
    await t('cutMap: každý bod označený ok leží v tichu a je ≥ 15 dB pod řečí (nezávislé měření)', async () => {
      const { t: tr, file } = mk(S1);
      for (const fps of [0, 25]) {
        const map = CT.cutMap(file, tr, fps);
        let nOk = 0;
        for (let k = -1; k < tr.words.length; k++) {
          const B = await map.boundary(k);
          if (!B.ok) continue;
          nOk++;
          for (const u of [B.endT, B.startT]) {
            if (u === null) continue;
            let e = 0, n = 0;
            for (let i = Math.round((u - 0.015) * SR); i < Math.round((u + 0.015) * SR); i++) { if (i < 0 || i >= S1.pcm.length) continue; e += S1.pcm[i] * S1.pcm[i]; n++; }
            const db = 20 * Math.log10(Math.sqrt(e / n) / 0.1); // řeč ~0,17 RMS → práh −15 dB ≈ 0,03
            assert.ok(db < -15, `mezera ${k} bod ${u.toFixed(3)} s: ${db.toFixed(1)} dB`);
          }
        }
        assert.ok(nOk >= 4, 'aspoň čtyři čisté mezery (fps ' + fps + '), je ' + nOk);
      }
    });
    await t('cutMap: bod konce a začátku téže mezery patří téže pauze; s fps leží na hranici snímku', async () => {
      const { t: tr, file } = mk(S1);
      const map = CT.cutMap(file, tr, 25);
      const B = await map.boundary(0), gap = S1.quiet[0];
      assert.ok(Math.abs(gap[0] - 1.0) < 1e-9);
      assert.ok(B.ok);
      for (const u of [B.endT, B.startT]) { assert.ok(u >= gap[0] - 0.01 && u <= gap[1] + 0.01, 'mimo pauzu ' + u); assert.ok(Math.abs(u * 25 - Math.round(u * 25)) < 1e-6, 'není na snímku ' + u); }
    });
    await t('cutBounds: konec věty i a začátek věty i+1 mají stejný verdikt (symetrie)', async () => {
      const { t: tr, file } = mk(S1);
      const S = tr.sentences;
      assert.ok(S.length >= 3);
      for (let i = 0; i < S.length - 1; i++) {
        const x = await CT.cutBounds(file, tr, S[i].w0, S[i].w1), y = await CT.cutBounds(file, tr, S[i + 1].w0, S[i + 1].w1);
        assert.strictEqual(x.outOk, y.inOk, `věta ${i + 1}|${i + 2}`);
      }
    });
    await t('nearestClean: nejbližší čistá hranice do 3 slov a 1,2 s, dál odmítne', async () => {
      // 12 slov po 0,5 s; čisté jen mezery za slovem 1 a 8 (0,4 s ticha), jinak souvislá řeč
      const sp = []; for (let i = 0; i < 12; i++) sp.push({ w: 'a' + i, d: 0.5, gap: i === 1 || i === 8 ? 0.4 : 0 });
      const { t: tr, file } = mk(synth(sp));
      const map = CT.cutMap(file, tr, 0), W = tr.words;
      const o1 = await CT.nearestClean(map, W, 'out', 2, {});          // konec slovem 2 → o slovo dřív (konec 1)
      assert.ok(o1 && o1.j === 1 && o1.added === false && o1.changed.join() === '2', JSON.stringify(o1 && o1.j));
      const i1 = await CT.nearestClean(map, W, 'in', 4, {});            // začátek slovem 4 → o 2 slova dřív (začátek 2, 1,0 s) = přidá slova 2 a 3
      assert.ok(i1 && i1.j === 2 && i1.d === -2 && i1.added === true && i1.changed.join() === '2,3', JSON.stringify(i1 && [i1.j, i1.d, i1.changed]));
      const i2 = await CT.nearestClean(map, W, 'in', 5, {});            // 3 slova = 1,5 s > 1,2 s → odmítnuto
      assert.strictEqual(i2, null);
      assert.strictEqual(await CT.nearestClean(map, W, 'out', 5, {}), null, 'nejbližší čistá hranice za slovem 8 je 3 slova dál (1,5 s > 1,2 s)');
      const far = await CT.nearestClean(map, W, 'out', 5, { maxWords: 10, maxSecs: 10 });
      assert.ok(far && far.j === 8 && far.added, 'bez limitu najde konec slovem 8');
      assert.strictEqual(await CT.nearestClean(map, W, 'out', 5, { maxWords: 10, maxSecs: 10, dir: -1 }).then((r) => r && r.j), 1, 'směr dozadu najde konec slovem 1');
    });
    await t('nearestClean: při shodě vzdálenosti přednost slovům téže věty před cizí větou', async () => {
      // čisté jsou hranice za slovem 2 a za slovem 4 (stejně daleko od slova 3); slovo 3 je jedna věta s 4, slovo 2 je jiná věta
      const sp = []; for (let i = 0; i < 8; i++) sp.push({ w: 'b' + i, d: 0.3, gap: i === 2 || i === 4 ? 0.4 : 0 });
      const { t: tr, file } = mk(synth(sp));
      const map = CT.cutMap(file, tr, 0);
      const sentOf = (q) => (q <= 2 ? 1 : 2);
      const r = await CT.nearestClean(map, tr.words, 'in', 3, { sentOf }); // začátek slovem 3: začátek 3 je mezera 2|3 (čistá, d 0)
      assert.ok(r && r.j === 3 && r.d === 0);
      const r2 = await CT.nearestClean(map, tr.words, 'out', 3, { sentOf }); // konec slovem 3: konec 2 (ubere slovo 3, věta 2) × konec 4 (přidá slovo 4, věta 2)
      assert.ok(r2 && r2.j === 4 && !r2.foreign, 'obě změny jsou o 1 slovo, vybere se ta ve větě slova 3: ' + JSON.stringify(r2 && [r2.j, r2.foreign]));
      const r3 = await CT.nearestClean(map, tr.words, 'out', 3, { sentOf: (q) => (q <= 3 ? 1 : 2) });
      assert.ok(r3 && r3.j === 2 || r3.j === 4, 'jinak jedna z nich');
      assert.ok(r3.j === 2 && !r3.foreign, 'konec 2 jen ubírá slovo téže věty, konec 4 by přidal cizí větu: ' + r3.j);
    });
    await t('brána: čistý výběr projde beze změny, nečistý kraj se posune a ohlásí, nečistý bez náhrady vrátí picks', async () => {
      const sp = []; for (let i = 0; i < 12; i++) sp.push({ w: 'c' + i + (i === 1 || i === 8 || i === 11 ? '.' : ''), d: 0.5, gap: i === 1 || i === 8 ? 0.4 : 0 });
      const { t: tr, file } = mk(synth(sp));
      const map = CT.cutMap(file, tr, 25);
      const M = { id: 'm1' };
      const S = tr.sentences; // věty: 0–1, 2–8, 9–11
      assert.strictEqual(S.length, 3);
      const g0 = await CC.cleanGate(CT, M, tr, map, [{ a: S[1].w0, b: S[1].w1, id0: 2, id1: 2 }]);
      assert.deepStrictEqual([g0.moved.length, g0.refused.length, g0.segments.length], [0, 0, 1]);
      // rozsah slov 5–6: začátek by musel o 3 slova (1,5 s > 1,2 s) dřív → odmítnuto s picks
      const g1 = await CC.cleanGate(CT, M, tr, map, [{ a: 5, b: 6, id0: 2, id1: 2 }]);
      assert.strictEqual(g1.refused.length, 1);
      assert.ok(/replace picks #2 with \[/.test(g1.refused[0]), g1.refused[0]);
      assert.ok(/start 3 words earlier \(adds "c2 c3 c4"\) → replace picks #2 with \[2\]/.test(g1.refused[0]), g1.refused[0]);
      // rozsah 2–7 (začátek čistý, konec o 1 slovo vedle mezery 8): konec 7 → konec 8 je o slovo dál a čistý
      const g2 = await CC.cleanGate(CT, M, tr, map, [{ a: 2, b: 7, id0: 2, id1: 2 }]);
      assert.strictEqual(g2.refused.length, 0, g2.refused.join('|'));
      assert.strictEqual(g2.moved.length, 1);
      assert.ok(/#2 end: moved 1 word later – added "c8\."/.test(g2.moved[0]), g2.moved[0]);
      // náhradní picks jsou ve stejné syntaxi jako vstup: picksFor
      assert.strictEqual(CC.picksFor(tr, 0, 11), '[1,2,3]');
      assert.strictEqual(CC.picksFor(tr, 1, 9), '[{"id":1,"fromWord":1},2,{"id":3,"toWord":0}]');
    });
    await t('brána: oba kraje se posunou proti sobě (v 28min záznamu pád „opt is not a function“) → odmítnuto s návrhem, bez výjimky', async () => {
      // jediná čistá mezera je za slovem 6: rozsah 6–7 → začátek se posune na 7, konec na 6 → žádné slovo nezbývá
      const sp = []; for (let i = 0; i < 12; i++) sp.push({ w: 'e' + i, d: 0.5, gap: i === 6 ? 0.4 : 0 });
      const { t: tr, file } = mk(synth(sp));
      const map = CT.cutMap(file, tr, 25);
      const g = await CC.cleanGate(CT, { id: 'm1' }, tr, map, [{ a: 6, b: 7, id0: 1, id1: 1 }]);
      assert.strictEqual(g.segments.length, 0);
      assert.strictEqual(g.refused.length, 1, JSON.stringify(g));
      assert.ok(/no words|replace picks/.test(g.refused[0]), g.refused[0]);
    });
    await t('brána: nečistá hranice věty se posune na hranici sousední věty (celá věta, jen přidá/ubere), uprostřed věty ne', async () => {
      // věty 0–2, 3–5, 6–8, 9–11; pauza jen za slovy 2 a 8 (za 5 je souvislá řeč)
      const sp = []; for (let i = 0; i < 12; i++) sp.push({ w: 'v' + i + (i % 3 === 2 ? '.' : ''), d: 0.5, gap: i === 2 || i === 8 ? 0.4 : 0 });
      const { t: tr, file } = mk(synth(sp));
      const map = CT.cutMap(file, tr, 25);
      const S = tr.sentences;
      assert.strictEqual(S.length, 4);
      const g = await CC.cleanGate(CT, { id: 'm1' }, tr, map, [{ a: S[2].w0, b: S[2].w1, id0: 3, id1: 3 }]);
      assert.strictEqual(g.refused.length, 0, g.refused.join('|'));
      assert.strictEqual(g.segments.length, 1);
      assert.strictEqual(g.moved.length, 1);
      assert.ok(/#3 start: moved 3 words earlier – added "v3 v4 v5\."/.test(g.moved[0]) && /whole sentence/.test(g.moved[0]), g.moved[0]);
      // uprostřed věty (slovo 7) se nezačíná – o volbě slov rozhoduje volající
      const g2 = await CC.cleanGate(CT, { id: 'm1' }, tr, map, [{ a: 7, b: 8, id0: 3, id1: 3 }]);
      assert.strictEqual(g2.refused.length, 1, JSON.stringify(g2));
    });
    await t('snapRawCut: bod v řeči se přichytí na pauzu do ±0,3 s, čistý zůstane, daleká pauza = unclean, ticho = unmeasured', async () => {
      const sp = []; for (let i = 0; i < 10; i++) sp.push({ w: 'd' + i, d: 0.6, gap: i === 3 ? 0.4 : 0 });
      const S = synth(sp), file = { pcm16k: S.pcm, name: 'syn' };
      const gap = S.quiet[0];
      const inSpeech = gap[0] - 0.2;
      const r = await CT.snapRawCut(file, inSpeech, 0.3, 25, 1);
      assert.strictEqual(r.status, 'moved', JSON.stringify(r));
      assert.ok(r.t >= gap[0] - 0.01 && r.t <= gap[1] + 0.01, 'v pauze: ' + r.t);
      const ok = await CT.snapRawCut(file, (gap[0] + gap[1]) / 2, 0.3, 0, 1);
      assert.strictEqual(ok.status, 'clean'); assert.ok(Math.abs(ok.t - (gap[0] + gap[1]) / 2) < 1e-9);
      const far = await CT.snapRawCut(file, gap[0] - 1.0, 0.3, 25, -1);
      assert.strictEqual(far.status, 'unclean');
      const sil = await CT.snapRawCut({ pcm16k: new Float32Array(10 * SR), name: 'ticho' }, 3, 0.3, 25, -1);
      assert.strictEqual(sil.status, 'unmeasured');
      const near = await CT.nearestCleanCut(file, gap[0] - 0.15, 0.5, 0, 1);
      assert.ok(near && near.moved && near.d <= 0.5 && near.t >= gap[0] - 0.01, JSON.stringify(near));
      assert.strictEqual(await CT.nearestCleanCut(file, gap[0] - 1.0, 0.2, 0, 1), null);
    });
    await t('krátké ticho: 70 ms při přibližných časech slov NENÍ čisté, při přesných a sedící mezeře ano, 200 ms čisté vždy', async () => {
      const sp = []; for (let i = 0; i < 6; i++) sp.push({ w: 'g' + i + (i === 2 ? '.' : ''), d: 0.6, gap: i === 1 ? 0.07 : i === 3 ? 0.2 : 0 });
      const S = synth(sp), file = { pcm16k: S.pcm, name: 'kratke' };
      const mkT = (approx) => { const w = S.words.map((x) => (approx ? { ...x, approx: true } : { ...x })); const t = { words: w, duration: S.duration }; t.sentences = CT.sentences(w); return t; };
      const ap = CT.cutMap(file, mkT(true), 0), pr = CT.cutMap(file, mkT(false), 0);
      const a1 = await ap.boundary(1), p1 = await pr.boundary(1);
      assert.strictEqual(a1.ok, false); assert.strictEqual(a1.why, 'short'); assert.ok(a1.silMs >= 60 && a1.silMs < 150, 'silMs ' + a1.silMs);
      assert.strictEqual(p1.ok, true, 'přesné časy + mezera přepisu: ' + p1.why);
      assert.strictEqual((await ap.boundary(3)).ok, true, '200 ms přibližné');
      assert.strictEqual((await pr.boundary(3)).ok, true, '200 ms přesné');
      // přesné časy, ale pauza NESEDÍ na mezeru přepisu (slova posunutá o 0,4 s) → platí pravidlo 150 ms
      const w2 = S.words.map((x) => ({ ...x, s: x.s + 0.4, e: x.e + 0.4 })); const t2 = { words: w2, duration: S.duration }; t2.sentences = CT.sentences(w2);
      assert.strictEqual((await CT.cutMap(file, t2, 0).boundary(1)).ok, false);
      // ruční časy (bez slov): 70 ms není jisté, 200 ms ano; cutCheck říká proč
      const g1 = S.quiet[0], g3 = S.quiet[1];
      const c1 = await CT.cutCheck(file, (g1[0] + g1[1]) / 2), c3 = await CT.cutCheck(file, (g3[0] + g3[1]) / 2);
      assert.ok(c1.clean === false && c1.state === 'short' && c1.silMs < 150, JSON.stringify(c1));
      assert.ok(c3.clean === true && c3.state === 'clean' && c3.silMs >= 150, JSON.stringify(c3));
      assert.strictEqual((await CT.cutCheck(file, g1[0] - 0.3)).state, 'speech');
      const r1 = await CT.snapRawCut(file, (g1[0] + g1[1]) / 2, 0.05, 0, 1);
      assert.strictEqual(r1.status, 'unclean'); assert.strictEqual(r1.state, 'short');
    });
    await t('surePauses: jisté pauzy ≥ 150 ms ze syntetické řeči, 70 ms mezi ně nepatří, lazy cache', async () => {
      const sp = []; for (let i = 0; i < 6; i++) sp.push({ w: 'g' + i, d: 0.6, gap: i === 1 ? 0.07 : i === 3 ? 0.3 : 0 });
      const S = synth(sp), file = { pcm16k: S.pcm, name: 'sp1' };
      const r = await CT.surePauses(file, 0, S.duration);
      assert.ok(r.every((x) => x.e - x.s >= 0.15), JSON.stringify(r));
      const g3 = S.quiet[1], g1 = S.quiet[0];
      assert.ok(r.some((x) => x.s <= g3[0] + 0.05 && x.e >= g3[1] - 0.05), '300 ms pauza chybí');
      assert.ok(!r.some((x) => x.s < g1[1] && x.e > g1[0]), '70 ms pauza nemá být jistá');
      assert.deepStrictEqual(await CT.surePauses(file, 0, S.duration), r);
    });
    await t('pausesnap: bod střihu v pauze, přednost stávajících cílů, mezipaměť po kusech', async () => {
      const PS = require('../src/core/pausesnap');
      const r = { s: 10, e: 10.4 };
      const o = PS.pausePoint(r, 'out', 25), i = PS.pausePoint(r, 'in', 25), m = PS.pausePoint(r, 'razor', 25);
      assert.ok(o > 10.02 && o < 10.2 && i > 10.2 && i < 10.38 && Math.abs(m - 10.2) < 0.05);
      for (const x of [o, i, m]) assert.ok(Math.abs(x * 25 - Math.round(x * 25)) < 1e-6, 'snímek');
      assert.strictEqual(PS.pausePoint({ s: 10, e: 10.05 }, 'out', 25), null, 'pauza užší než mřížka snímků');
      const clip = { start: 100, in: 8, out: 20 };
      assert.deepStrictEqual(PS.clipPausePoints(clip, [r, { s: 30, e: 31 }], 'razor', 0).map((x) => +x.toFixed(2)), [102.2]);
      assert.deepStrictEqual(PS.nearestPoint([1, 2, 3.2], 3, 0.5), { t: 3.2, d: 0.20000000000000018 });
      assert.strictEqual(PS.nearestPoint([1], 3, 0.5), null);
      assert.deepStrictEqual(PS.chooseSnap({ t: 5, snapped: true }, [5.1], 5.05, 1), { t: 5, snapped: true });
      assert.deepStrictEqual(PS.chooseSnap({ t: 5.05, snapped: false }, [5.1, 9], 5.05, 1), { t: 5.1, snapped: true, pause: true });
      assert.deepStrictEqual(PS.chooseSnap({ t: 5.05, snapped: false }, [9], 5.05, 1), { t: 5.05, snapped: false });
      assert.strictEqual(PS.cutTip({ clean: true }), null);
      assert.strictEqual(PS.cutTip({ clean: null }), null);
      assert.strictEqual(PS.cutTip({ clean: false, state: 'short', silMs: 90 }), 'Pause too short to be sure (90 ms)');
      assert.strictEqual(PS.cutTip({ clean: false, state: 'speech' }), 'Cut inside speech – a word may be clipped');
      let calls = 0; const got = [];
      const pc = new PS.PauseCache(async (k, a, b) => { calls++; return [{ s: a + 10, e: a + 11 }]; }, (k) => got.push(k), 30);
      assert.deepStrictEqual(pc.get('m', 5, 20), []); // první dotaz: nic, kus se donačítá
      await new Promise((rs) => setTimeout(rs, 10));
      assert.strictEqual(calls, 1); assert.deepStrictEqual(got, ['m']);
      assert.strictEqual(pc.get('m', 5, 20).length, 1);
      pc.get('m', 5, 20); assert.strictEqual(calls, 1, 'kus se nevyžádá dvakrát');
      pc.get('m', 5, 70); await new Promise((rs) => setTimeout(rs, 10)); assert.strictEqual(calls, 3, 'jen chybějící kusy');
    });
    await t('cutCheck: změří úroveň a čistotu bodu střihu', async () => {
      const sp = []; for (let i = 0; i < 6; i++) sp.push({ w: 'e' + i, d: 0.6, gap: i === 2 ? 0.4 : 0 });
      const S = synth(sp), file = { pcm16k: S.pcm, name: 'syn' }, gap = S.quiet[0];
      const a = await CT.cutCheck(file, (gap[0] + gap[1]) / 2), b = await CT.cutCheck(file, gap[0] - 0.3);
      assert.ok(a.measurable && a.clean === true && a.db < -15, JSON.stringify(a));
      assert.ok(b.measurable && b.clean === false && b.db > -6, JSON.stringify(b));
    });
    await t('sequenceCuts: zvukové střihy A1 s úrovní a verdiktem (navazující klipy se nepočítají)', async () => {
      const sp = []; for (let i = 0; i < 6; i++) sp.push({ w: 'f' + i, d: 0.6, gap: i === 2 ? 0.4 : 0 });
      const S = synth(sp), file = { pcm16k: S.pcm, name: 'syn' }, gap = S.quiet[0], mid = (gap[0] + gap[1]) / 2;
      const m = { id: 'mS', hasAudio: true };
      const s = newSequence({ fps: 25 });
      // klip 1 končí v pauze, klip 2 začíná v řeči; za ním navazující kus téhož zdroje (bez střihu)
      s.tracks.audio[0].clips.push(newClip({ ...M, id: 'mS' }, 'audio', 0, 0.5, mid), newClip({ ...M, id: 'mS' }, 'audio', mid - 0.5, gap[1] + 0.2, gap[1] + 1.0), newClip({ ...M, id: 'mS' }, 'audio', mid - 0.5 + 0.8, gap[1] + 1.0, gap[1] + 1.6));
      s.tracks.audio[0].clips[1].start = mid - 0.5; s.tracks.audio[0].clips[2].start = mid - 0.5 + 0.8;
      const cuts = await CT.sequenceCuts(s, { mediaById: () => m, fileOf: () => file, clipEnd });
      assert.strictEqual(cuts.length, 4, JSON.stringify(cuts.map((c) => c.side)));
      assert.deepStrictEqual(cuts.map((c) => c.side), ['in', 'out', 'in', 'out']);
      assert.strictEqual(cuts[1].clean, true); assert.strictEqual(cuts[2].clean, false);
    });
  }
  console.log(`\n${ok} prošlo, ${fail} selhalo`);
  process.exit(fail ? 1 : 0);
})();
