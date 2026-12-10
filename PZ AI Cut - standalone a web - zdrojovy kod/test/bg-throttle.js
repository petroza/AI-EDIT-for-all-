'use strict';
/* Karta na pozadí (AI tok 10. 12.): Chrome po 5 min skrytí pouští řetězené setTimeout jen jednou za minutu – AI úlohy
 * z panelu (build, titulky) pak trvaly minuty až hodinu. Test: izolovaný Chrome s brzděním už po 10 s skrytí, stránka
 * schovaná za jinou kartou; měří řetěz setTimeout (kontrola, že brzdění opravdu běží) a dekódování zvuku jako cutBounds.
 *   node web/serve.js 8793   (port mimo konektor – jinak by se testovací karta připojila k AI uživatele)
 *   node test/bg-throttle.js <video.mp4 ve složce povolené pro /devfile> [--port 9395]
 */
const { spawn, execSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const media = argv.find((x, i) => !x.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
const PORT = Number(opt('--port', 9395)), WEB = opt('--web', 'http://localhost:8793/');
const PROF = path.join(os.tmpdir(), 'pz-bgthr-' + Date.now());
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p, method = 'GET') => new Promise((res, rej) => {
  const rq = http.request({ host: '127.0.0.1', port: PORT, path: p, method }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); });
  rq.on('error', rej); rq.end();
});
const kill = () => { try { execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='chrome.exe'\\" | ? { $_.CommandLine -like '*remote-debugging-port=${PORT}*' } | % { Stop-Process -Id $_.ProcessId -Force }"`, { stdio: 'ignore' }); } catch (e) { /* neběží */ } };

async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const m = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true, timeout: 600000 });
    if (m.result && m.result.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 400));
    return m.result && m.result.result && m.result.result.value;
  };
  return { send, ev, close: () => ws.close() };
}

(async () => {
  if (!media) { console.log('použití: node test/bg-throttle.js <video.mp4>'); process.exit(2); }
  spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`, '--no-first-run', '--no-default-browser-check',
    '--enable-features=IntensiveWakeUpThrottling:grace_period_seconds/10', '--window-size=1400,900', WEB], { detached: true, stdio: 'ignore' }).unref();
  let page = null;
  for (let i = 0; i < 40 && !page; i++) { await sleep(500); try { page = (await getJson('/json')).find((t) => t.type === 'page' && t.url.startsWith(WEB)); } catch (e) { /* startuje */ } }
  if (!page) throw new Error('Chrome se nespustil');
  const c = await cdp(page.webSocketDebuggerUrl);
  await sleep(4000);
  const vp = String(media).replace(/\\/g, '/');
  await c.ev(`await __pzDevImport('/devfile?p=' + encodeURIComponent(${JSON.stringify(vp)}), 'klip.mp4'); await new Promise((r) => setTimeout(r, 1500)); return 1;`);
  const MEASURE = `const m = TN.app.project.media[0], f = __pzDev.vfs.getFile(m.path), D = __pzDev.decode, T = __pzDev.T;
    const d = m.duration, out = { hidden: document.hidden };
    let t = performance.now(); for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); out.timers12 = Math.round(performance.now() - t);
    t = performance.now();
    for (const s of [0.2, 0.4, 0.6, 0.8].map((k) => k * d)) { await T.speechLevel(f, s, s + 8); await D.decodeAudioRange(f, s - 1.5, s + 2.2); await D.decodeAudioRange(f, s + 3, s + 11); }
    out.audio = Math.round(performance.now() - t);
    return out;`;
  const front = await c.ev(MEASURE);
  console.log('karta vpředu :', JSON.stringify(front));
  // jiná karta dopředu – střižna je skrytá; počkat na konec lhůty (10 s)
  const other = await getJson('/json/new?about:blank', 'PUT');
  await getJson('/json/activate/' + other.id);
  await sleep(14000);
  const back = await c.ev(MEASURE);
  console.log('karta vzadu  :', JSON.stringify(back));
  c.close(); kill();
  try { fs.rmSync(PROF, { recursive: true, force: true }); } catch (e) { /* zamčené */ }
  const ok = back.hidden && back.audio < Math.max(3000, front.audio * 5);
  console.log(back.timers12 > 2000 ? 'brzdění časovačů na pozadí běží (řetěz 12× setTimeout ' + back.timers12 + ' ms)' : 'POZOR: brzdění se neprojevilo – test nic nedokazuje');
  console.log(ok ? 'OK: dekódování zvuku na pozadí nebrzdí' : 'CHYBA: dekódování na pozadí je pomalé');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); kill(); process.exit(2); });
