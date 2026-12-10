'use strict';
// Kvalita zvukových střihů: pro každou hranici klipu hladina přímo na řezu (vůči řeči), pauza před prvním / po posledním
// zvuku řeči uvnitř klipu. Profesionální měřítko: řez v tichu, 0,08–0,45 s vzduchu před slovem, 0,1–0,5 s po slově.
const { spawnSync } = require('child_process');
const F = process.argv[2];
const clips = JSON.parse(process.argv[3]);
function pcm(a, b) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, a)), '-t', String(b - a), '-i', F, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  const buf = r.stdout; return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
}
const rms = (x, i0, n) => { let e = 0, k = 0; for (let i = Math.max(0, i0); i < Math.min(x.length, i0 + n); i++) { e += x[i] * x[i]; k++; } return k ? Math.sqrt(e / k) : 0; };
const db = (v, ref) => (20 * Math.log10((v + 1e-9) / (ref + 1e-9))).toFixed(0);
const rows = [];
clips.forEach(([i, o], k) => {
  const W = 1.0;
  const x = pcm(i - W, o + W), x0 = i - W, sr = 16000, win = 320; // 20 ms
  const lev = []; for (let p = 0; p + win <= x.length; p += 160) lev.push({ t: x0 + (p + win / 2) / sr, v: rms(x, p, win) });
  const inner = lev.filter((l) => l.t > i && l.t < o).map((l) => l.v).sort((a, b) => a - b);
  const speech = inner[Math.floor(inner.length * 0.75)] || 1e-6, thr = speech * Math.pow(10, -15 / 20);
  const at = (t) => rms(x, Math.round((t - x0) * sr) - 160, 320); // 20 ms okno se středem v t
  const firstOn = lev.find((l) => l.t > i && l.v > thr), lastOn = [...lev].reverse().find((l) => l.t < o && l.v > thr);
  const preIn = firstOn ? firstOn.t - i : null, postOut = lastOn ? o - lastOn.t : null;
  const atIn = at(i + 0.01), atOut = at(o - 0.01);
  const flags = [];
  if (atIn > thr) flags.push('řez IN ve zvuku');
  if (atOut > thr) flags.push('řez OUT ve zvuku');
  if (preIn !== null && preIn < 0.06) flags.push('málo vzduchu před slovem');
  if (preIn !== null && preIn > 0.6) flags.push('dlouhé ticho na začátku');
  if (postOut !== null && postOut < 0.08) flags.push('málo vzduchu po slově');
  if (postOut !== null && postOut > 0.7) flags.push('dlouhé ticho na konci');
  rows.push(`#${String(k + 1).padStart(2)} [${i.toFixed(2)}–${o.toFixed(2)}] IN ${db(atIn, speech)} dB, vzduch před ${preIn === null ? '?' : preIn.toFixed(2)} s | OUT ${db(atOut, speech)} dB, vzduch po ${postOut === null ? '?' : postOut.toFixed(2)} s ${flags.length ? '⚠ ' + flags.join(', ') : '✓'}`);
});
console.log(rows.join('\n'));
