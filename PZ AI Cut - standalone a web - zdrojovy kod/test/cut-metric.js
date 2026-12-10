'use strict';
// node cutmetric.js <video> '<[[in,out],...]>'  – porovná metriky „řez v řeči“ na všech hranicích
const { spawnSync } = require('child_process');
const F = process.argv[2], clips = JSON.parse(process.argv[3]);
const pts = []; clips.forEach(([i, o], k) => { pts.push({ k: k + 1, side: 'IN', t: i }); pts.push({ k: k + 1, side: 'OUT', t: o }); });
const lo = Math.min(...pts.map(p => p.t)) - 6, hi = Math.max(...pts.map(p => p.t)) + 6;
const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, lo)), '-t', String(hi - lo), '-i', F, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
const x = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 4)), x0 = Math.max(0, lo);
const rms = (t, w = 0.03) => { const i0 = Math.round((t - x0) * 16000 - w * 8000), n = Math.round(w * 16000); if (i0 < 0 || i0 + n > x.length) return null; let e = 0; for (let k = i0; k < i0 + n; k++) e += x[k] * x[k]; return Math.sqrt(e / n); };
const db = (v) => 20 * Math.log10(v + 1e-9);
const q75 = (c, R) => { const v = []; for (let u = c - R; u < c + R; u += 0.02) { const q = rms(u); if (q !== null) v.push(q); } v.sort((a, b) => a - b); return v[Math.floor(v.length * 0.75)]; };
for (const p of pts) {
  const here = rms(p.t), l = db(here);
  const r15 = db(q75(p.t, 1.5)), r4 = db(q75(p.t, 4));
  let mn = 1e9, mnT = p.t; for (let u = p.t - 0.12; u <= p.t + 0.12; u += 0.01) { const q = rms(u); if (q !== null && db(q) < mn) { mn = db(q); mnT = u; } }
  let mx = -1e9; for (let u = p.t - 0.2; u <= p.t + 0.2; u += 0.01) { const q = rms(u); if (q !== null) mx = Math.max(mx, db(q)); }
  console.log(`#${String(p.k).padStart(2)} ${p.side.padEnd(3)} t=${p.t.toFixed(2)} abs ${l.toFixed(0)} | re±1.5s ${(l - r15).toFixed(0)} re±4s ${(l - r4).toFixed(0)} | valley(±.12) ${mn.toFixed(0)} @${(mnT - p.t).toFixed(2)} | max±.2 ${mx.toFixed(0)} dip-to-max ${(l - mx).toFixed(0)}`);
}
