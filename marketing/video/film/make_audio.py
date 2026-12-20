"""Soundtrack for the OneView film (40.0 s, 44.1 kHz stereo): two generated score takes cut on their bar lines so the
hits land on the picture cuts, sound design synthesized here, and the narration clips in vo/.
  python make_audio.py            writes film-audio.wav beside this file
Score: music/take1.wav (orchestral body and final chord) and music/take2.wav (dark opening with a hit every 8 s).
Both are 120 BPM with the first beat at 0.05 s, so every edit below sits on a 2-second bar line."""
import wave, pathlib, numpy as np

SR, DUR = 44100, 40.0
N = int(SR * DUR); here = pathlib.Path(__file__).resolve().parent
rng = np.random.default_rng(11)
score = np.zeros((N, 2)); sfx = np.zeros((N, 2)); wet = np.zeros((N, 2)); voice = np.zeros((N, 2)); vwet = np.zeros((N, 2))

def place(bus, sig, t0, gain=1.0, pan=0.0):
    i = int(round(t0 * SR))
    if i >= N or i + len(sig) <= 0: return
    a = max(0, -i); i = max(0, i); sig = sig[a:N - i + a] if i + len(sig) - a > N else sig[a:]
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    bus[i:i + len(sig), 0] += sig * gain * l * 1.414; bus[i:i + len(sig), 1] += sig * gain * r * 1.414
def place2(bus, sig2, t0, gain=1.0):
    i = int(round(t0 * SR)); m = min(len(sig2), N - i)
    if m > 0: bus[i:i + m] += sig2[:m] * gain
def tt(d): return np.arange(int(d * SR)) / SR
def fade(sig, a=0.004, r=0.01):
    na, nr = max(1, min(int(a * SR), len(sig) // 2)), max(1, min(int(r * SR), len(sig) // 2)); e = np.ones(len(sig)); e[:na] = np.linspace(0, 1, na); e[-nr:] *= np.linspace(1, 0, nr)
    return sig * (e if sig.ndim == 1 else e[:, None])
def band(sig, lo, hi, soft=0.25):
    S = np.fft.rfft(sig); f = np.fft.rfftfreq(len(sig), 1 / SR) + 1e-9
    g = 1 / (1 + (lo / f) ** (2 / soft)) if lo else 1.0
    g = g * (1 / (1 + (f / hi) ** (2 / soft))) if hi else g
    return np.fft.irfft(S * g, len(sig))
def noise(d): return rng.standard_normal(int(d * SR))
def sweep_noise(d, f0, f1, width=1.2):
    n = noise(d); x = np.linspace(0, 1, len(n)); out = np.zeros(len(n)); cs = np.geomspace(f0, f1, 5)
    for k, c in enumerate(cs): out += band(n, c / width, c * width) * np.clip(1 - np.abs(x * 4 - k), 0, 1)
    return out
def whoosh(d, f0, f1, shape="up"):
    s = sweep_noise(d, f0, f1); x = np.linspace(0, 1, len(s)); e = x ** 2.4 if shape == "up" else (1 - x) ** 1.6 if shape == "down" else np.sin(np.pi * x) ** 1.5; return s * e
def bell(f, d=2.4, bright=1.0):
    t = tt(d); s = np.zeros(len(t))
    for mult, amp, tau in ((1, 1.0, d * .42), (2.0, .34 * bright, d * .22), (2.76, .22 * bright, d * .14), (5.4, .1 * bright, d * .07), (8.9, .05 * bright, d * .04)): s += amp * np.sin(2 * np.pi * f * mult * t) * np.exp(-t / tau)
    return fade(s, .002, .05)
def boom(d=2.6, f0=86, f1=36, tau=.95):
    t = tt(d); ph = 2 * np.pi * (f1 * t + (f0 - f1) * .16 * (1 - np.exp(-t / .16))); return fade(np.sin(ph) * np.exp(-t / tau) + .25 * np.sin(2 * ph) * np.exp(-t / (tau * .4)), .002, .2)
def thump(f0=62, f1=40, d=.34, tau=.11):
    t = tt(d); ph = 2 * np.pi * (f1 * t + (f0 - f1) * .05 * (1 - np.exp(-t / .05))); return fade(np.sin(ph) * np.exp(-t / tau), .003, .05)
def click(d=.012, lo=2500, hi=9000): return fade(band(noise(d + .02), lo, hi)[:int(d * SR)], .0005, .008)
def reverb(x, secs=2.6, tau=.7, seed=1):
    r = np.random.default_rng(seed); n = int(secs * SR); out = np.zeros_like(x)
    for ch in range(2):
        ir = band(r.standard_normal(n) * np.exp(-np.arange(n) / (tau * SR)), 180, 6500); ir[:int(.012 * SR)] = 0; ir /= np.sqrt(np.sum(ir ** 2))
        L = len(x) + n; out[:, ch] = np.fft.irfft(np.fft.rfft(x[:, ch], L) * np.fft.rfft(ir, L), L)[:len(x)]
    return out
def load(path, stereo=True):
    w = wave.open(str(path)); assert w.getframerate() == SR; x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(float) / 32768
    x = x.reshape(-1, w.getnchannels()); return (x if x.shape[1] == 2 else np.repeat(x, 2, 1)) if stereo else x.mean(1)
def cut(src, m0, m1, a=.03, r=.03): return fade(src[int(m0 * SR):int(m1 * SR)].copy(), a, r)
def ramp(t0, g0, t1, g1):                                             # gain curve on the score bus, in dB, between two film times
    i0, i1 = int(t0 * SR), int(t1 * SR); score[i0:i1] *= (10 ** (np.linspace(g0, g1, i1 - i0) / 20))[:, None]

T1, T2 = load(here / "music/take1.wav"), load(here / "music/take2.wav")
B = 0.05                                                               # first beat of both takes

# ---------- the score, cut on bar lines
place2(score, fade(cut(T2, B, B + 14.0), 1.3, .05), 4.00, .62)            # 4.00 to 18.00: dark opening; its first hit (8 s in) lands on 12.00
place2(score, cut(T2, B + 20.0 - .03, B + 24.0, .05, .03), 17.97, .62)    # 18.00 to 22.00: three bars skipped so the next hit lands on 22.00
place2(score, fade(cut(T2, B + 24.0 - .02, B + 26.4), .01, 2.2), 21.98, .62)   # the 22.00 hit, fading under the orchestra
place2(score, cut(T1, B + 12.0 - .02, B + 22.0, .01, .09), 21.98, .46)    # 22.00 to 32.00: the orchestral body, its big entry on the cut
ramp(22.0, -1.0, 29.6, 1.0); ramp(29.6, 1.0, 32.0, 7.0)                   # the crescendo
tail = np.zeros((N, 2)); i0, i1 = int(31.4 * SR), int(32.0 * SR); tail[i0:i1] = score[i0:i1] * np.linspace(.2, 1, i1 - i0)[:, None]
score[int(32.0 * SR):int(33.9 * SR)] = 0; score += reverb(tail, 2.2, .45, seed=3) * .5        # 32.00: the drop, with only the hall ringing
place2(score, fade(cut(T1, B + 28.0 - .02, len(T1) / SR), .008, 1.0), 33.98, .95)   # 34.00: the final chord and its long tail

# ---------- sound design
# 0 to 5: darkness, a heartbeat twice, a metallic resonance and particles gathering, then the impact that introduces the logo
for t0 in (0.80, 2.00):
    place(sfx, thump(), t0, .62); place(sfx, thump(54, 38, .3, .09), t0 + .23, .40); place(wet, thump(), t0, .10)
t = tt(2.9); res = sum(a * np.sin(2 * np.pi * f * t + k) for k, (f, a) in enumerate(((1174.7, 1.0), (1760.0, .55), (3241.0, .35), (4698.6, .22), (6341.0, .12)))) * (t / 2.9) ** 2.2
place(sfx, fade(res, .3, .05), 1.15, .030, -.25); place(wet, fade(res, .3, .05), 1.15, .05, .25)
sh = band(noise(2.9), 5200, 13000) * (np.linspace(0, 1, int(2.9 * SR)) ** 1.8) * (.6 + .4 * np.sin(2 * np.pi * 9 * tt(2.9)))
place(sfx, sh, 1.15, .020, .4); place(sfx, sh[::-1].copy()[::-1], 1.15, .016, -.4)
place(sfx, fade(whoosh(1.15, 220, 5200, "up"), .02, .004), 2.85, .20); place(sfx, fade(np.sin(2 * np.pi * np.cumsum(np.linspace(34, 78, int(1.1 * SR))) / SR) * np.linspace(0, 1, int(1.1 * SR)) ** 2, .01, .004), 2.9, .30)
sfx[int(3.965 * SR):int(4.0 * SR)] *= 0.0
place(sfx, boom(2.0, 94, 34, .38), 4.00, .95); place(sfx, click(.02, 1500, 8000), 4.00, .5); place(sfx, whoosh(1.3, 7000, 500, "down"), 4.00, .16); place(wet, bell(587.33, 3.0, .7), 4.02, .10)
# 5 to 12: through the market
place(sfx, whoosh(.8, 5000, 500, "down"), 5.00, .10); place(sfx, whoosh(.9, 400, 4200, "mid"), 6.9, .05, -.6); place(sfx, whoosh(.9, 500, 5200, "mid"), 9.6, .06, .6)
for k, tk in enumerate(np.arange(5.25, 11.9, .25)):
    if rng.random() < .35 + .5 * (tk - 5) / 7: place(sfx, click(.008, 3200, 10000), tk, .05 + .05 * (tk - 5) / 7, rng.uniform(-.8, .8))
place(sfx, fade(whoosh(1.6, 300, 7000, "up"), .02, .004), 10.40, .20); sfx[int(11.965 * SR):int(12.0 * SR)] *= 0.0
# 12 to 22: the dashboard
place(sfx, boom(1.6, 96, 40, .42), 12.00, .70); place(sfx, whoosh(1.0, 6500, 600, "down"), 12.00, .14); place(sfx, click(.015, 1800, 8000), 12.00, .35)
for tc in (15.5, 18.7): place(sfx, whoosh(.55, 600, 5200, "up"), tc - .5, .07); place(sfx, whoosh(.5, 5000, 900, "down"), tc, .06)
for k in range(16): place(sfx, click(.006, 5000, 11000), 12.5 + k * .125, .03, (-.5, .5)[k % 2])        # figures counting up
place(sfx, fade(whoosh(1.2, 400, 6000, "up"), .02, .004), 20.80, .14)
# 22 to 32: the power of clarity
place(sfx, boom(1.5, 92, 38, .40), 22.00, .75); place(sfx, whoosh(1.1, 7000, 500, "down"), 22.00, .13)
for tl in (23.4, 24.6, 25.8, 27.0, 28.2): place(sfx, click(.01, 2400, 8500), tl, .12); place(wet, click(.01, 2400, 8500), tl, .10)   # panels locking in
for k in range(12): place(sfx, click(.007, 3800, 10500), 23.0 + k * .2, .075, (-.55, .55)[k % 2]); place(wet, click(.007, 3800, 10500), 23.0 + k * .2, .04)   # the menu tour, page by page
place(sfx, fade(whoosh(3.0, 250, 9000, "up"), .05, .004), 29.00, .24); place(sfx, fade(np.sin(2 * np.pi * np.cumsum(np.linspace(40, 110, int(3.0 * SR))) / SR) * np.linspace(0, 1, int(3.0 * SR)) ** 2, .01, .004), 29.0, .22)
sfx[int(31.97 * SR):int(32.0 * SR)] *= 0.0
# 32 to 40: near silence, one pulse, the reveal, the three-note signature
place(sfx, boom(1.7, 64, 36, .55), 32.60, .50); place(wet, boom(1.7, 64, 36, .55), 32.60, .30)
sw = band(noise(1.0), 900, 9000) * np.linspace(0, 1, int(1.0 * SR)) ** 3.2; place(sfx, fade(sw, .01, .004), 33.00, .16)
place(sfx, boom(3.2, 96, 33, .75), 34.00, 1.0); place(sfx, click(.02, 1400, 8000), 34.00, .55); place(sfx, whoosh(1.6, 8000, 500, "down"), 34.00, .15)
for f, tn, pn in ((587.33, 39.00, -.3), (880.0, 39.25, .3), (1174.66, 39.50, 0)):
    b = bell(f, 1.3, .8); place(sfx, b, tn, .20, pn); place(wet, b, tn, .14, -pn)
sfx += reverb(wet, 2.6, .7, seed=1) * .6

# ---------- narration (ElevenLabs, the Soraya voice), one clip per sentence
VO = [("d0", 4.32), ("a1", 6.00), ("a2", 8.90), ("b1", 12.90), ("b2", 16.60), ("b3", 18.80), ("c1", 22.80), ("c2", 24.80), ("c3", 27.20), ("d1f", 34.80), ("d2f", 35.85), ("d3f", 37.55)]      # closing phrases, 8% faster so the three-note signature fits after them
def line(name):
    x = load(here / "vo" / f"{name}.wav", stereo=False); idx = np.where(np.abs(x) > .012)[0]; x = x[max(0, idx[0] - int(.01 * SR)):idx[-1] + int(.08 * SR)]
    S = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR) + 1e-9; x = np.fft.irfft(S / (1 + (85 / f) ** 6) * (1 + .18 * np.exp(-(np.log2(f / 4200)) ** 2 / .8)), len(x))     # rumble out, a little air
    return fade(x, .004, .04) / (np.sqrt(np.mean(x ** 2)) + 1e-9) * .17
mask = np.zeros(N); print("narration (start to end, seconds):")
for name, t0 in VO:
    x = line(name); place(voice, x, t0); place(vwet, x, t0, .5); t1 = t0 + len(x) / SR
    mask[int((t0 - .12) * SR):int(min(DUR, t1 + .2) * SR)] = 1; print(f"  {name}  {t0:5.2f} to {t1:5.2f}")
k = int(.36 * SR); mask = np.convolve(mask, np.hanning(k) / np.hanning(k).sum(), "same")
score *= (1 - mask * (1 - 10 ** (-7.5 / 20)))[:, None]; sfx *= (1 - mask * (1 - 10 ** (-5 / 20)))[:, None]
voice += reverb(vwet, 1.3, .3, seed=5) * .14

vr = lambda a, b, x: 20 * np.log10(np.sqrt(np.mean(x[int(a * SR):int(b * SR)] ** 2)) + 1e-9)
print("voice above music+effects under each line (dB):", [round(vr(t0 + .1, t0 + .9, voice) - vr(t0 + .1, t0 + .9, score + sfx), 1) for _, t0 in VO])
mix = score + sfx + voice
e = np.ones(N); nf = int(.35 * SR); e[-nf:] = np.linspace(1, 0, nf) ** 1.4; mix *= e[:, None]
pk = np.max(np.abs(mix)); mix = np.tanh(mix / pk * 1.5) / np.tanh(1.5); mix *= 10 ** (-1.0 / 20) / np.max(np.abs(mix))
out = here / "film-audio.wav"; w = wave.open(str(out), "wb"); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype("<i2").tobytes()); w.close()
rms = lambda a, b: round(20 * np.log10(np.sqrt(np.mean(mix[int(a * SR):int(b * SR)] ** 2)) + 1e-9), 1)
print("wrote", out.name, f"{N / SR:.2f} s, peak {20 * np.log10(np.max(np.abs(mix))):.2f} dBFS")
print("level by section (dB RMS):", {k: rms(a, b) for k, (a, b) in {"dark 0-0.8": (0, .78), "awakening 0.8-4": (.8, 4), "impact 4-5": (4, 5), "market 5-12": (5, 12), "dashboard 12-22": (12, 22), "clarity 22-30": (22, 30), "crescendo 30-32": (30, 32), "silence 32.1-32.55": (32.1, 32.55), "pulse 32.6-33": (32.6, 33), "finale 34-34.7": (34, 34.7), "close 35-38.9": (35, 38.9), "signature 39-39.6": (39, 39.6), "last 0.1": (39.9, 40)}.items()})
print("hit jumps (dB, 0.25 s after vs 0.4 s before):", {t: round(rms(t, t + .25) - rms(t - .4, t), 1) for t in (4.0, 12.0, 22.0, 34.0)})
