'use strict';
/* Nástroj audit_sequence (kontrola hotového střihu, TESTOVACI-METODIKA.md) na syntetickém médiu se známou pravdou:
 * „řeč“ = šumové výbuchy 0,4 s po 0,7 s (−20 dB), mezi nimi ticho; tři barevné záběry po 7 / 7 / 6 s.
 *   A) střihy uprostřed ticha  → audit nesmí nahlásit nic
 *   B) střihy uprostřed výbuchů → audit musí nahlásit všech 6 bodů „inside speech“
 *   C) posunutý klip (díra)     → audit musí nahlásit mezeru v obraze i ve zvuku
 *   node web/serve.js 8793   (port mimo konektor)
 *   node test/audit-seq.js [--web http://localhost:8793/] [--port 9398]
 */
const { spawn, execSync, execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(opt('--port', 9398)), WEB = opt('--web', 'http://localhost:8793/');
const PROF = path.join(os.tmpdir(), 'pz-auditseq-' + Date.now());
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MEDIA = path.join(__dirname, 'media', 'audit-seq.mp4');
const DEVPATH = 'O:/TN_strihatko/test/media/audit-seq.mp4'; // /devfile pouští jen vybrané složky
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on('error', rej));
const kill = () => { try { execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='chrome.exe'\\" | ? { $_.CommandLine -like '*remote-debugging-port=${PORT}*' } | % { Stop-Process -Id $_.ProcessId -Force }"`, { stdio: 'ignore' }); } catch (e) { /* už neběží */ } };

function makeMedia() {
  if (fs.existsSync(MEDIA)) return;
  const shots = [[7, 'red'], [7, 'blue'], [6, 'green']];
  const v = shots.map(([d, c], i) => `color=c=${c}:s=320x180:r=25:d=${d},noise=alls=12:allf=t[v${i}]`).join(';');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-filter_complex', `${v};[v0][v1][v2]concat=n=3:v=1:a=0,format=yuv420p[v]`,
    '-f', 'lavfi', '-i', "anoisesrc=d=20:c=pink:r=48000:a=0.1,volume='if(lt(mod(t,0.7),0.4),1,0.001)':eval=frame",
    '-map', '[v]', '-map', '0:a', '-c:v', 'libx264', '-g', '50', '-c:a', 'aac', '-shortest', MEDIA]);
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
  const CLEAN = [[1.95, 6.15], [8.25, 12.45], [15.25, 19.45]]; // středy ticha: 0,55 + 0,7·k
  const LOUD = [[1.6, 5.8], [7.9, 12.1], [14.9, 19.1]];        // středy výbuchů: 0,2 + 0,7·k
  const res = await c.ev(`
    await __pzDevImport('/devfile?p=' + encodeURIComponent(${JSON.stringify(DEVPATH)}), 'audit-seq.mp4');
    await new Promise((r) => setTimeout(r, 1500));
    const a = TN.app, m = a.project.media[a.project.media.length - 1];
    const auto = window.__pzEdgeShots; window.__pzEdgeShots = null;
    const build = async (name, clips) => (await a.api.buildSequence({ name, segments: clips.map(([i, o]) => ({ source: m.id, in: i, out: o })), audioFades: 0 }));
    await build('clean', ${JSON.stringify(CLEAN)});
    await build('loud', ${JSON.stringify(LOUD)});
    const rg = await build('gap', ${JSON.stringify(CLEAN)});
    const g = a.project.sequences.find((x) => x.id === rg.sequenceID);
    for (const k of ['video', 'audio']) g.tracks[k][0].clips[1].start += 0.5; // díra 0,5 s před druhým klipem
    window.__pzEdgeShots = auto;
    const T = __pzDev.tools;
    return { clean: await T.audit_sequence({ name: 'clean' }), loud: await T.audit_sequence({ name: 'loud' }), gap: await T.audit_sequence({ name: 'gap' }) };
  `);
  c.close(); kill();
  try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) { /* zamčené */ }

  let ok = true;
  const check = (label, cond, got) => { console.log(`${cond ? '✔' : '✖'} ${label}${cond ? '' : ' – ' + got}`); if (!cond) ok = false; };
  check('A střihy v tichu: audit bez nálezů', /No issues/.test(res.clean) && /measured in the audio: 6, 0 inside speech/.test(res.clean), res.clean);
  check('B střihy v řeči: všech 6 bodů nahlášeno', /measured in the audio: 6, 6 inside speech/.test(res.loud), res.loud);
  check('C díra: mezera v obraze i ve zvuku', /V1 gap 0\.50/.test(res.gap) && /A1 gap 0\.50/.test(res.gap), res.gap);
  console.log(ok ? 'audit-seq: OK' : 'audit-seq: CHYBA');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); kill(); process.exit(2); });
