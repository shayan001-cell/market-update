"""Timeline, score and narration mix for the OneView Crypto promo. numpy only, nothing downloaded.
  ../../../.venv/bin/python make_audio.py     writes timeline.json and film-audio.wav (44.1 kHz stereo) beside this file
The narration lines are the wav files make_voice.sh renders into vo/. They are laid end to end with short gaps; the film reads
timeline.json so its scenes, captions and camera follow the voice. The score is an original 80s-style synth bed at 120 bpm:
kick, gated snare, a filtered eighth-note bass, a sixteenth-note arpeggio with echo, and wide pads that pump with the kick.
The mix: a shared stereo reverb, the voice cleaned up (rumble cut, a little presence, levelled) and kept in front, a soft limiter at the end."""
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
drums = np.zeros((N, 2)); bed = np.zeros((N, 2)); low = np.zeros((N, 2)); air = np.zeros((N, 2)); voice = np.zeros(N)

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
def shape(sig, fn):                                    # filter by a curve over frequency
    S = np.fft.rfft(sig, axis=0); f = np.fft.rfftfreq(len(sig), 1 / SR); g = fn(f); return np.fft.irfft(S * (g[:, None] if sig.ndim == 2 else g), len(sig), axis=0)
def lowpass(sig, fc, order=4): return shape(sig, lambda f: 1 / np.sqrt(1 + (f / fc) ** (2 * order)))
def highpass(sig, fc, order=2): return shape(sig, lambda f: 1 / np.sqrt(1 + (fc / np.maximum(f, 1e-6)) ** (2 * order)))
def reverb(sig, secs=1.9, pre=0.018):                  # a smooth stereo hall: filtered noise tails, different left and right
    n = int(secs * SR); t = np.arange(n) / SR; out = np.zeros_like(sig); m = len(sig) + n
    for ch in (0, 1):
        ir = rng.standard_normal(n) * np.exp(-t / (secs * 0.22)); ir = lowpass(highpass(ir, 250), 5200, 2); ir /= np.sqrt((ir ** 2).sum())
        out[:, ch] = np.roll(np.fft.irfft(np.fft.rfft(sig[:, ch], m) * np.fft.rfft(ir, m), m)[:len(sig)], int(pre * SR))
    return out
def echo(sig, d, fb=0.42, taps=4):
    out = sig.copy(); k = int(d * SR)
    for i in range(1, taps + 1):
        if i * k < len(sig): out[i * k:, ::(1 if i % 2 else -1)] += sig[:-i * k] * fb ** i
    return out
def level(sig, win=0.03, thresh=0.16, ratio=3.0):       # gentle compressor: evens out loud and quiet words
    w = int(win * SR); e = np.sqrt(np.convolve(sig ** 2, np.ones(w) / w, mode="same")) + 1e-9
    g = np.where(e > thresh, (thresh + (e - thresh) / ratio) / e, 1.0); w2 = int(0.05 * SR); return sig * np.convolve(g, np.ones(w2) / w2, mode="same")
def saw(f, t, harm): return sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, harm + 1))
def pad(freqs, d):
    t = tt(d); s = np.zeros(len(t))
    for f in freqs:
        for det in (-0.008, -0.003, 0.003, 0.008): s += saw(f * (1 + det), t, 9)
    return s / (len(freqs) * 4) * env(len(t), 0.25, 0.6)
def pluck(f, d=0.2):
    t = tt(d); return saw(f, t, 5) * np.exp(-t / (d * 0.28)) * env(len(t), 0.003, 0.02)
def bass(f, d=0.23):
    t = tt(d); return (saw(f, t, 10) + 0.6 * np.sin(2 * np.pi * f / 2 * t)) * np.exp(-t / (d * 0.8)) * env(len(t), 0.004, 0.02)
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
    p = pad(tri, BAR + 0.3); put(bed, p, t0, 0.2, pan=-0.35); put(bed, np.roll(p, int(0.011 * SR)), t0, 0.2, pan=0.35)
    for q in range(4):
        tq = t0 + q * BEAT
        put(drums, kick(), tq, 0.55 if full else 0.4)
        i = int(tq * SR); m = min(int(0.28 * SR), N - i)
        if m > 0: pump[i:i + m] = np.minimum(pump[i:i + m], np.linspace(0.42, 1, int(0.28 * SR))[:m])
        put(drums, hat(), tq + BEAT / 2, 0.15 if full else 0.08, pan=0.25)
        if q % 2 == 1: put(drums, snare(), tq, 0.3 if full else 0.16)
        for e in range(2): put(low, bass(root * (2 if e else 1)), tq + e * BEAT / 2, 0.3)
        arp = [tri[0], tri[1], tri[2], tri[1] * 2]
        for e in range(4): put(air, pluck(arp[(q + e) % 4] * 2), tq + e * BEAT / 4, 0.07 if full else 0.035, pan=0.5 if e % 2 else -0.5)
for at_ in (0.0, T_DEMO - 0.3, T_END - 0.3): put(drums, boom(), at_, 0.5)
for at_ in (T_DEMO - 0.3, T_END - 0.3): put(bed, riser(), at_ - 1.5, 0.1)
low = lowpass(low, 420, 3); bed = lowpass(bed, 3800, 2); air = echo(lowpass(air, 5200, 2), BEAT * 0.75)
bed = (bed + air) * pump[:, None]; low *= (0.35 + 0.65 * pump)[:, None]
wet = reverb(highpass(bed * 0.9 + drums * 0.35, 300))
music = highpass(bed + low + drums + wet * 0.55, 32)
for n in names: put(voice, clips[n], at[n], 1.0)
voice = highpass(voice, 85, 3); voice = shape(voice, lambda f: 1 + 0.35 * np.exp(-((np.log2(np.maximum(f, 1) / 4200)) ** 2) / 0.5) - 0.2 * np.exp(-((np.log2(np.maximum(f, 1) / 300)) ** 2) / 0.4))
voice = level(voice); voice /= np.abs(voice).max() or 1
win = int(0.15 * SR); lvl = np.convolve(np.abs(voice), np.ones(win) / win, mode="same"); lvl = np.clip(lvl / (lvl.max() or 1) * 7, 0, 1)
music *= (1 - 0.6 * lvl)[:, None]                        # the music steps back whenever she speaks
music /= np.abs(music).max() or 1
vv = np.stack([voice, voice], 1); mix = music * 0.5 + vv * 0.8 + reverb(vv, 0.7) * 0.035
fade = np.ones(N); nf = int(1.8 * SR); fade[-nf:] = np.linspace(1, 0, nf) ** 2; mix *= fade[:, None]
mix = np.tanh(mix / (np.abs(mix).max() or 1) * 1.35) / np.tanh(1.35) * 0.9
with wave.open(str(here / "film-audio.wav"), "w") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype("<i2").tobytes())
print("film-audio.wav", DUR, "s", json.dumps(at))
