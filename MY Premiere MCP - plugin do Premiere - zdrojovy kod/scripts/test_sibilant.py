"""Regresní test: slabá sykavka na kraji slova není ticho (worker/audiosync.py, zvýraznění výšek HF_G).
Umělý zvuk: „samohláska“ 0,4 s + slabá sykavka 0,12 s (širokopásmově o ~24 dB slabší) + pauza 0,4 s, v hluku
místnosti. Bez zvýraznění výšek (HF_G = 0) musí každá kontrola selhat – jinak test nic nehlídá.
Spuštění: .venv\Scripts\python.exe scripts\test_sibilant.py"""
import os
import sys
import tempfile
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import numpy as np  # noqa: E402

from worker import audiosync  # noqa: E402

SR = 16000
VOWEL, SIB, GAP = 0.40, 0.12, 0.40


def synth(hissy: bool = False) -> tuple[np.ndarray, list[tuple[float, float, float]]]:
    """Vrátí zvuk a seznam slov (začátek, konec samohlásky, konec sykavky). hissy = syčivá nahrávka (bílý šum)."""
    rng = np.random.default_rng(7)
    n = int(6.5 * SR)
    if hissy:
        room = rng.standard_normal(n) * 0.01
    else:
        # hluk místnosti: hlavně hloubky (klouzavý průměr bílého šumu, energie do ~500 Hz), asi -40 dB
        room = np.convolve(rng.standard_normal(n + 15), np.ones(16) / 4.0, mode="valid")[:n] * 0.01
    x = room.astype("float64")
    words, t = [], 0.3
    while t + VOWEL + SIB + GAP < 6.4:
        i0, i1, i2 = int(t * SR), int((t + VOWEL) * SR), int((t + VOWEL + SIB) * SR)
        tt = np.arange(i1 - i0) / SR
        x[i0:i1] += 0.3 * (np.sin(2 * np.pi * 150 * tt) + 0.5 * np.sin(2 * np.pi * 450 * tt)) / 1.1
        hiss = rng.standard_normal(i2 - i1)
        hiss[1:] -= hiss[:-1]  # horní propust: energie v 4–8 kHz
        x[i1:i2] += hiss / np.sqrt(np.mean(hiss * hiss)) * 0.012
        words.append((t, t + VOWEL, t + VOWEL + SIB))
        t += VOWEL + SIB + GAP
    return x, words


def run(path: str, words) -> dict:
    audiosync._PAUSE_CACHE.clear()
    w = words[3]
    end = audiosync.refine_edges({"path": path, "points": [
        {"at": w[1] - 0.02, "direction": "end", "maxExtend": 0.4}]}, None)["points"][0]
    lev = audiosync.edge_levels({"path": path, "edges": [
        {"t": w[1] + SIB / 2, "kind": "out"}, {"t": w[2] + 0.15, "kind": "out"}]}, None)["edges"]
    # „pauza“ uvnitř sykavky (okno jen přes ni) a skutečná pauza za slovem
    in_sib = audiosync.boundary_pauses(path, [(w[1] + 0.01, w[1] + 0.02)], before=0.0, after=0.09, min_ms=60)[0]
    real = audiosync.boundary_pauses(path, [(w[2], words[4][0])], before=0.0, after=0.0, min_ms=90)[0]
    return {"end": end["time"], "clean": end.get("clean"), "sib_rel": lev[0]["rel"], "gap_rel": lev[1]["rel"],
            "pause_in_sib": in_sib, "pause_real": real, "sib_end": w[2]}


def write_wav(x: np.ndarray) -> str:
    fd, path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    with wave.open(path, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    return path


def main() -> int:
    x, words = synth()
    path = write_wav(x)
    xh, words_h = synth(hissy=True)
    path_h = write_wav(xh)
    try:
        keep = audiosync.HF_G
        on = run(path, words)
        hiss = run(path_h, words_h)
        audiosync.HF_G = 0.0
        off = run(path, words)
        audiosync.HF_G = keep
    finally:
        os.remove(path)
        os.remove(path_h)
    checks = [
        ("konec úseku se doladí až za sykavku", on["end"] >= on["sib_end"] - 0.01, off["end"] >= off["sib_end"] - 0.01),
        ("hranice uprostřed sykavky dostane varování (> -12 dB)", on["sib_rel"] > -12, off["sib_rel"] > -12),
        ("sykavka se nepočítá jako pauza", not on["pause_in_sib"], not off["pause_in_sib"]),
        ("skutečná pauza zůstává pauzou", bool(on["pause_real"]), True),
        ("hranice v pauze je bez varování (≤ -20 dB)", on["gap_rel"] <= -20, True),
        ("syčivá nahrávka: pauza zůstává pauzou", bool(hiss["pause_real"]), True),
        ("syčivá nahrávka: hranice v pauze je bez varování (≤ -12 dB)", hiss["gap_rel"] <= -12, True),
    ]
    bad = 0
    for name, ok, ok_without in checks:
        guards = "" if ok_without else " (bez opravy selže – hlídá)"
        if ok_without and name in (checks[0][0], checks[1][0], checks[2][0]):
            guards = " ⚠ prochází i bez opravy – test nic nehlídá"
            bad += 1
        print(("OK  " if ok else "CHYBA ") + name + guards)
        bad += 0 if ok else 1
    print(f"zapnuto: {on}\nvypnuto: {off}\nsyčivá:  {hiss}")
    print("test_sibilant:", "OK" if not bad else f"{bad} chyb")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
