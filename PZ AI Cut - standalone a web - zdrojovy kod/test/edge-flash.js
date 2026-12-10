'use strict';
/* Probliknutí cizího záběru na krajích klipů (AI tok 10. 12., sestřih rozhovoru 3 min): krátký klip 0,88 s končil snímkem
 * dalšího záběru a hned za ním klip začínal 3 snímky jiné kamery – úklid krajů krátké klipy přeskakoval a zbytek na začátku
 * klipu uprostřed sekvence neuměl, když ho soused převzít nemohl. Test: syntetické video se třemi barevnými záběry, sekvence
 * poskládaná stejně, fixEdgeShots ve skutečné stránce (headless Chrome), pak snímek po snímku: žádný cizí záběr.
 *   node web/serve.js 8793   (port mimo konektor)
 *   node test/edge-flash.js [--web http://localhost:8793/] [--port 9397]
 */
const { spawn, execSync, execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(opt('--port', 9397)), WEB = opt('--web', 'http://localhost:8793/');
const PROF = path.join(os.tmpdir(), 'pz-edgeflash-' + Date.now());
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MEDIA = path.join(__dirname, 'media', 'edge-flash.mp4');
// /devfile pouští jen vybrané složky – test/media přes starý odkaz O:\TN_strihatko
const DEVPATH = 'O:/TN_strihatko/test/media/edge-flash.mp4';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on('error', rej));
const kill = () => { try { execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='chrome.exe'\\" | ? { $_.CommandLine -like '*remote-debugging-port=${PORT}*' } | % { Stop-Process -Id $_.ProcessId -Force }"`, { stdio: 'ignore' }); } catch (e) { /* neběží */ } };

// záběry: A červený 0–4,48 s, B modrý 4,48–8,00 s, C zelený 8,00–12 s (šum, ať to není jedna barva)
const SHOTS = [[0, 4.48, 'red'], [4.48, 8.0, 'blue'], [8.0, 12.0, 'green']];
const shotAt = (t) => SHOTS.findIndex(([a, b]) => t >= a - 1e-6 && t < b - 1e-6);

function makeMedia() {
  if (fs.existsSync(MEDIA)) return;
  const v = SHOTS.map(([a, b, c], i) => `color=c=${c}:s=320x180:r=25:d=${(b - a).toFixed(2)},noise=alls=12:allf=t[v${i}]`).join(';');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-filter_complex', `${v};[v0][v1][v2]concat=n=3:v=1:a=0,format=yuv420p[v]`,
    '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=12', '-map', '[v]', '-map', '0:a', '-c:v', 'libx264', '-g', '50', '-c:a', 'aac', '-shortest', MEDIA]);
}

async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const m = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true, timeout: 300000 });
    if (m.result && m.result.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 600));
    return m.result && m.result.result && m.result.result.value;
  };
  return { ev, close: () => ws.close() };
}

(async () => {
  makeMedia();
  spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`, '--no-first-run', '--window-size=1366,768', WEB], { detached: true, stdio: 'ignore' }).unref();
  let page = null;
  for (let i = 0; i < 40 && !page; i++) { await sleep(500); try { const l = await getJson('/json'); page = Array.isArray(l) && l.find((t) => t.type === 'page' && t.url.startsWith(WEB)); } catch (e) { /* startuje */ } }
  if (!page) throw new Error('Chrome se nespustil');
  const c = await cdp(page.webSocketDebuggerUrl);
  await sleep(3000);
  // klipy: [zdroj in, out] – úvodní dlouhý (A), krátký s 1 snímkem B na konci, klip se 3 snímky B před střihem na C, dlouhý (C)
  const CLIPS = [[1.0, 3.0], [3.64, 4.52], [7.88, 10.0], [10.5, 11.5]];
  const res = await c.ev(`
    await __pzDevImport('/devfile?p=' + encodeURIComponent(${JSON.stringify(DEVPATH)}), 'edge-flash.mp4');
    await new Promise((r) => setTimeout(r, 1500));
    const a = TN.app, m = a.project.media[a.project.media.length - 1];
    // automatický úklid po vložení (renderer) vypnout, ať je vidět stav PŘED úklidem a úklid se volá jen jednou, tady
    const auto = window.__pzEdgeShots; window.__pzEdgeShots = null;
    const r0 = await a.api.buildSequence({ name: 'edge-flash', segments: ${JSON.stringify(CLIPS)}.map(([i, o]) => ({ source: m.id, in: i, out: o })), audioFades: 0 });
    const s = a.project.sequences.find((x) => x.id === r0.sequenceID);
    const before = s.tracks.audio[0].clips.map((c) => ({ start: c.start, in: c.in, out: c.out }));
    const vbefore = s.tracks.video[0].clips.map((c) => ({ start: c.start, in: c.in, out: c.out }));
    window.__pzEdgeShots = auto;
    const fileOf = (mm) => __pzDev.vfs.getFile(mm.path);
    const vBefore = (await __pzDev.RF.verifyEdges(a, s, fileOf)).length; // kontrola snímek po snímku musí problém před úklidem VIDĚT
    const r = await __pzDev.RF.fixEdgeShots(a, s, (mm) => __pzDev.vfs.getFile(mm.path), () => {});
    // druhý běh (aplikace úklid spouští i sama po vložení) nesmí nic dalšího změnit
    const snap = JSON.stringify(s.tracks);
    const r2 = await __pzDev.RF.fixEdgeShots(a, s, (mm) => __pzDev.vfs.getFile(mm.path), () => {});
    const stable = JSON.stringify(s.tracks) === snap;
    const vAfter = (await __pzDev.RF.verifyEdges(a, s, fileOf)).length;
    const M = require('../src/core/model');
    return { vBefore, vAfter, before, vbefore, stable, merged2: r2.merged, merged: r.merged, video: s.tracks.video[0].clips.map((c) => ({ start: c.start, in: c.in, out: c.out, hold: M.holdOf(c), holdIn: M.holdInOf(c) })),
      audio: s.tracks.audio[0].clips.map((c) => ({ start: c.start, in: c.in, out: c.out })) };
  `.replace("require('../src/core/model')", "({ holdOf: (c) => c && c.hold && Math.abs(c.hold.out - c.out) < 1e-6 ? c.hold.d : 0, holdInOf: (c) => c && c.holdIn && Math.abs(c.holdIn.in - c.in) < 1e-6 ? c.holdIn.d : 0 })"));
  c.close(); kill();
  try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) { /* zamčené */ }

  // snímek po snímku: zdroj obrazu (jako model.vSrc) musí ležet v hlavním záběru klipu (tom s nejvíc snímky v původním výběru)
  const fps = 25, bad = [];
  const main = res.vbefore.map(({ in: i, out: o }) => { const n = [0, 0, 0]; for (let t = i; t < o - 1e-6; t += 1 / fps) n[shotAt(t + 0.5 / fps)]++; return n.indexOf(Math.max(...n)); });
  let k = 0;
  for (const v of res.video) {
    const end = v.start + (v.out - v.in);
    // klip v sekvenci odpovídá původnímu podle pořadí (úklid klipy nemaže ani nepřidává)
    for (let t = v.start; t < end - 1e-6; t += 1 / fps) {
      const tm = t + 0.5 / fps;
      const src = v.in + (tm - v.start) - (v.hold && tm >= end - v.hold - 1e-6 ? v.hold : 0) + (v.holdIn && tm < v.start + v.holdIn - 1e-6 ? v.holdIn : 0);
      if (shotAt(src) !== main[k]) bad.push(`klip ${k + 1} v ${t.toFixed(2)} s ukáže záběr ${'ABC'[shotAt(src)]} (zdroj ${src.toFixed(2)} s)`);
    }
    k++;
  }
  // zvuk se nesmí pohnout (J/L střih jen obrazem)
  const audioOk = res.audio.length === res.before.length && res.audio.every((a, i) => ['start', 'in', 'out'].every((k) => Math.abs(a[k] - res.before[i][k]) < 1e-3));
  const covered = Math.abs(res.video.reduce((s, v) => s + v.out - v.in, 0) - res.audio.reduce((s, v) => s + v.out - v.in, 0)) < 1e-3
    && res.video.every((v, i) => i === 0 || Math.abs(res.video[i - 1].start + res.video[i - 1].out - res.video[i - 1].in - v.start) < 1e-3);
  console.log('před  :', res.vbefore.map((v) => `[${v.in.toFixed(2)}–${v.out.toFixed(2)}]`).join(' '));
  console.log('obraz:', res.video.map((v) => `[${v.in.toFixed(2)}–${v.out.toFixed(2)}${v.hold ? ' hold ' + Math.round(v.hold * fps) : ''}${v.holdIn ? ' holdIn ' + Math.round(v.holdIn * fps) : ''}]`).join(' '));
  for (const b of bad.slice(0, 10)) console.log('  ✘', b);
  console.log(audioOk ? '✔ zvuk beze změny' : '✘ zvuk se posunul');
  console.log(covered ? '✔ délka obrazu sedí se zvukem' : '✘ obraz a zvuk mají jinou délku');
  console.log(res.stable ? '✔ druhý běh úklidu nic nemění' : '✘ druhý běh úklidu sekvenci změnil (' + res.merged2 + ')');
  console.log(res.vBefore >= 2 ? `✔ kontrola snímek po snímku před úklidem vidí ${res.vBefore} problémy` : '✘ kontrola snímek po snímku problém před úklidem nevidí');
  console.log(res.vAfter === 0 ? '✔ kontrola snímek po snímku po úklidu: čisto' : `✘ kontrola po úklidu našla ${res.vAfter} problémů`);
  const ok = !bad.length && audioOk && covered && res.stable && res.vBefore >= 2 && res.vAfter === 0;
  console.log(ok ? 'edge-flash: OK (žádný snímek cizího záběru)' : `edge-flash: CHYBA (${bad.length} cizích snímků)`);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); kill(); process.exit(2); });
