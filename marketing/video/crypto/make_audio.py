"""Timeline, score and narration mix for the OneView Crypto promo. numpy only, nothing downloaded.
  ../../../.venv/bin/python make_audio.py     writes timeline.json and film-audio.wav (44.1 kHz stereo) beside this file
The narration lines are the wav files make_voice.sh renders into vo/. They are laid end to end with short gaps; the film reads
timeline.json so its scenes, captions and camera follow the voice. The score is an original 80s-style synth bed at 120 bpm:
kick, gated snare, an eighth-note saw bass, a sixteenth-note arpeggio and pads that pump with the kick."""
import json, wave, pathlib, numpy as np

SR, BEAT = 44100, 0.5
here = pathlib.Path(__file__).resolve().parent
rng = np.random.default_rng(7)
def load(name):
    w = wave.open(str(here / "vo" / f"{name}.wav")); raw = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(float) / 32768
    return raw.reshape(-1, 2).mean(1) if w.getnchannels() == 2 else raw
names = [f"{i:02d}" for i in range(1, 13)]; clips = {n: load(n) for n in names}
GAP = {"03": 0.55, "04": 0.6, "09": 0.5, "11": 0.7}            # a longer breath where the scene changes
at, t = {}, 0.45
for n in names: t += GAP.get(n, 0.28) if n != "01" else 0; at[n] = round(t, 3); t += len(clips[n]) / SR
DUR = round(np.ceil((t + 2.0) * 2) / 2, 1); N = int(SR * DUR)
json.dump({"dur": DUR, "start": [at[n] for n in names], "len": [round(len(clips[n]) / SR, 3) for n in names]}, open(here / "timeline.json", "w"))
T_DEMO, T_END = at["04"], at["11"]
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
def saw(f, t, harm): return sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, harm + 1))
def pad(freqs, d):
    t = tt(d); s = np.zeros(len(t))
    for f in freqs:
        for det in (-0.006, 0.006): s += saw(f * (1 + det), t, 6)
    return s / (len(freqs) * 2) * env(len(t), 0.2, 0.5)
def pluck(f, d=0.2):
    t = tt(d); return saw(f, t, 5) * np.exp(-t / (d * 0.28)) * env(len(t), 0.003, 0.02)
def bass(f, d=0.23):
    t = tt(d); return saw(f, t, 7) * np.exp(-t / (d * 0.7)) * env(len(t), 0.004, 0.02)
def kick(d=0.26):
    t = tt(d); ph = 2 * np.pi * (48 * t + 90 * 0.04 * (1 - np.exp(-t / 0.04))); return np.sin(ph) * np.exp(-t / 0.1)
def hat(d=0.05): return bandnoise(d, 7000, 15000) * np.exp(-tt(d) / 0.012)
def snare(d=0.24):                                    # the gated 80s snare: a burst of noise held flat, then cut
    t = tt(d); g = np.where(t < 0.17, 1.0, np.exp(-(t - 0.17) / 0.012)); return (bandnoise(d, 700, 6500) * 0.8 + np.sin(2 * np.pi * 190 * t) * np.exp(-t / 0.05)) * g * env(len(t), 0.001, 0.01)
def boom(d=2.2):
    t = tt(d); ph = 2 * np.pi * (36 * t + 50 * 0.16 * (1 - np.exp(-t / 0.16))); return np.sin(ph) * np.exp(-t / 0.7) * env(len(t), 0.002, 0.3)
def riser(d=1.5): return bandnoise(d, 900, 10000) * np.linspace(0, 1, int(d * SR)) ** 2.4

CH = [(55.0, (220.0, 261.63, 329.63)), (43.65, (174.61, 220.0, 261.63)), (65.41, (196.0, 261.63, 329.63)), (49.0, (196.0, 246.94, 293.66))]   # Am F C G
BAR = 4 * BEAT; pump = np.ones(N)
for b in range(int(DUR / BAR) + 1):
    t0 = b * BAR; root, tri = CH[b % 4]; full = T_DEMO - 0.6 <= t0 < T_END - 0.4
    put(bed, pad(tri, BAR + 0.3), t0, 0.30)
    for q in range(4):
        tq = t0 + q * BEAT
        put(drums, kick(), tq, 0.55 if full else 0.4)
        i = int(tq * SR); m = min(int(0.28 * SR), N - i)
        if m > 0: pump[i:i + m] = np.minimum(pump[i:i + m], np.linspace(0.42, 1, int(0.28 * SR))[:m])
        put(drums, hat(), tq + BEAT / 2, 0.15 if full else 0.08, pan=0.25)
        if q % 2 == 1: put(drums, snare(), tq, 0.3 if full else 0.16)
        for e in range(2): put(bed, bass(root * (2 if e else 1)), tq + e * BEAT / 2, 0.26)
        arp = [tri[0], tri[1], tri[2], tri[1] * 2]
        for e in range(4): put(bed, pluck(arp[(q + e) % 4] * 2), tq + e * BEAT / 4, 0.075 if full else 0.045, pan=0.5 if e % 2 else -0.5)
for at_ in (0.0, T_DEMO - 0.3, T_END - 0.3): put(drums, boom(), at_, 0.5)
for at_ in (T_DEMO - 0.3, T_END - 0.3): put(bed, riser(), at_ - 1.5, 0.1)
bed *= pump[:, None]
for n in names: put(voice, clips[n], at[n], 1.0)
music = bed + drums
win = int(0.12 * SR); lvl = np.convolve(np.abs(voice), np.ones(win) / win, mode="same"); lvl = np.clip(lvl / (lvl.max() or 1) * 6, 0, 1)
music *= (1 - 0.55 * lvl)[:, None]
mix = music * 0.8 + (voice * 1.3)[:, None]
fade = np.ones(N); nf = int(1.6 * SR); fade[-nf:] = np.linspace(1, 0, nf); mix *= fade[:, None]
mix = np.tanh(mix / (np.abs(mix).max() or 1) * 1.2) * 0.92
with wave.open(str(here / "film-audio.wav"), "w") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype("<i2").tobytes())
print("film-audio.wav", DUR, "s", json.dumps(at))
