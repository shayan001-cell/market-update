"""Score and narration mix for the Order Blocks demo film. numpy only, nothing downloaded.
  ../../../.venv/bin/python make_audio.py     writes film-audio.wav (44.1 kHz stereo, 53.5 s) beside this file
The narration lines are the wav files make_voice.sh renders into vo/ with the macOS voice.
The score is a 120 bpm four-on-the-floor bed: kick, off-beat hats, an eighth-note bass, claps and pads that pump with the kick."""
import wave, pathlib, numpy as np

SR, DUR, BEAT = 44100, 53.5, 0.5
N = int(SR * DUR); here = pathlib.Path(__file__).resolve().parent
rng = np.random.default_rng(11)
# when each narration line starts (seconds); the film's captions and camera follow the same clock
VO = {"01": 0.4, "02": 2.0, "03": 3.8, "04": 7.11, "05": 11.35, "06": 15.3, "07": 20.35, "08": 24.0, "09": 30.03, "10": 32.6, "11": 38.29, "12": 41.71, "13": 47.8}
drums = np.zeros((N, 2)); bed = np.zeros((N, 2)); voice = np.zeros(N)

def tt(d): return np.arange(int(d * SR)) / SR
def put(bus, sig, t0, gain=1.0, pan=0.0):
    i = int(t0 * SR); m = min(len(sig), N - i)
    if m <= 0 or i < 0: return
    if bus.ndim == 1: bus[i:i + m] += sig[:m] * gain
    else: bus[i:i + m, 0] += sig[:m] * gain * (1 - pan); bus[i:i + m, 1] += sig[:m] * gain * (1 + pan)
def env(n, a, r):
    e = np.ones(n); na, nr = max(1, int(a * SR)), max(1, int(r * SR)); e[:na] = np.linspace(0, 1, na) ** 1.5; e[-nr:] *= np.linspace(1, 0, nr) ** 1.5; return e
def bandnoise(d, lo, hi):
    n = rng.standard_normal(int(d * SR)); S = np.fft.rfft(n); f = np.fft.rfftfreq(len(n), 1 / SR); S[(f < lo) | (f > hi)] = 0; return np.fft.irfft(S, len(n))
def pad(freqs, d):
    t = tt(d); s = np.zeros(len(t))
    for f in freqs:
        for det in (-0.005, 0, 0.005): s += np.sin(2 * np.pi * f * (1 + det) * t + f) + 0.3 * np.sin(4 * np.pi * f * (1 + det) * t)
    return s / (len(freqs) * 3) * env(len(t), 0.15, 0.4)
def pluck(f, d=0.22):
    t = tt(d); return (np.sin(2 * np.pi * f * t) + 0.4 * np.sin(4 * np.pi * f * t)) * np.exp(-t / (d * 0.3)) * env(len(t), 0.003, 0.02)
def bass(f, d=0.22):
    t = tt(d); return sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, 5)) * np.exp(-t / (d * 0.6)) * env(len(t), 0.004, 0.02)
def kick(d=0.26):
    t = tt(d); ph = 2 * np.pi * (48 * t + 90 * 0.04 * (1 - np.exp(-t / 0.04))); return np.sin(ph) * np.exp(-t / 0.1)
def hat(d=0.05): return bandnoise(d, 7000, 15000) * np.exp(-tt(d) / 0.012)
def clap(d=0.16): return bandnoise(d, 900, 4200) * np.exp(-tt(d) / 0.045)
def boom(d=2.2):
    t = tt(d); ph = 2 * np.pi * (36 * t + 50 * 0.16 * (1 - np.exp(-t / 0.16))); return np.sin(ph) * np.exp(-t / 0.7) * env(len(t), 0.002, 0.3)
def riser(d=1.5): return bandnoise(d, 900, 10000) * np.linspace(0, 1, int(d * SR)) ** 2.4

A1, F1, C2, G1 = 55.0, 43.65, 65.41, 49.0
CH = [(A1, (220.0, 261.63, 329.63)), (F1, (174.61, 220.0, 261.63)), (C2, (196.0, 261.63, 329.63)), (G1, (196.0, 246.94, 293.66))]
BAR = 4 * BEAT; pump = np.ones(N)
nb = int(DUR / BAR) + 1
for b in range(nb):
    t0 = b * BAR; root, tri = CH[b % 4]
    full = 11.0 <= t0 < 41.7                        # the demo carries the full kit; intro and outro are lighter
    put(bed, pad(tri, BAR + 0.3), t0, 0.34)
    for q in range(4):
        tq = t0 + q * BEAT
        if tq >= 1.9:
            put(drums, kick(), tq, 0.55 if full else 0.42)
            i = int(tq * SR); m = min(int(0.28 * SR), N - i)
            if m > 0: pump[i:i + m] = np.minimum(pump[i:i + m], np.linspace(0.42, 1, int(0.28 * SR))[:m])
            put(drums, hat(), tq + BEAT / 2, 0.16 if full else 0.09, pan=0.25)
            if full and q % 2 == 1: put(drums, clap(), tq, 0.22)
        if tq >= 1.9:
            for e in range(2): put(bed, bass(root * (2 if (q + e) % 4 == 3 else 1)), tq + e * BEAT / 2, 0.30)
        if full:
            for e in range(2): put(bed, pluck(tri[(q * 2 + e) % 3] * 2), tq + e * BEAT / 2, 0.085, pan=0.45 if e else -0.45)
for at in (0.0, 1.9, 11.0, 41.7): put(drums, boom(), at, 0.5)
for at in (11.0, 41.7): put(bed, riser(), at - 1.5, 0.11)
bed *= pump[:, None]

for name, at in VO.items():
    w = wave.open(str(here / "vo" / f"{name}.wav")); raw = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(float) / 32768
    if w.getnchannels() == 2: raw = raw.reshape(-1, 2).mean(1)
    assert at + len(raw) / SR < DUR, name
    put(voice, raw, at, 1.0)

# duck the music under the voice
music = bed + drums
win = int(0.12 * SR); lvl = np.convolve(np.abs(voice), np.ones(win) / win, mode="same"); lvl = np.clip(lvl / (lvl.max() or 1) * 6, 0, 1)
music *= (1 - 0.5 * lvl)[:, None]
mix = music * 0.85 + (voice * 1.25)[:, None]
fade = np.ones(N); nf = int(1.6 * SR); fade[-nf:] = np.linspace(1, 0, nf); mix *= fade[:, None]
mix = np.tanh(mix / (np.abs(mix).max() or 1) * 1.2) * 0.92
with wave.open(str(here / "film-audio.wav"), "w") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype("<i2").tobytes())
print("film-audio.wav", round(N / SR, 1), "s")
