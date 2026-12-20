"""Original score, sound design and narration mix for the OneView intro film. numpy only, nothing downloaded.
  python make_audio.py            writes intro-audio.wav (44.1 kHz stereo, 40.0 s) beside this file
The narration lines are the wav files make_voice.sh renders into vo/ with the macOS voice."""
import wave, pathlib, numpy as np

SR, DUR = 44100, 40.0
N = int(SR * DUR); here = pathlib.Path(__file__).resolve().parent
rng = np.random.default_rng(7)
music = np.zeros((N, 2)); wet = np.zeros((N, 2)); voice = np.zeros((N, 2)); vwet = np.zeros((N, 2))

def place(bus, sig, t0, gain=1.0, pan=0.0):
    i = int(round(t0 * SR));
    if i >= N or i + len(sig) <= 0: return
    a = max(0, -i); i = max(0, i); sig = sig[a:N - i + a] if i + len(sig) - a > N else sig[a:]
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    bus[i:i + len(sig), 0] += sig * gain * l * 1.414; bus[i:i + len(sig), 1] += sig * gain * r * 1.414

def tt(d): return np.arange(int(d * SR)) / SR
def fade(sig, a=0.004, r=0.01):
    na, nr = max(1, min(int(a * SR), len(sig) // 2)), max(1, min(int(r * SR), len(sig) // 2)); e = np.ones(len(sig)); e[:na] = np.linspace(0, 1, na); e[-nr:] *= np.linspace(1, 0, nr); return sig * e
def band(sig, lo, hi, soft=0.25):
    """Band-limit in the frequency domain with soft edges (in octaves)."""
    S = np.fft.rfft(sig); f = np.fft.rfftfreq(len(sig), 1 / SR) + 1e-9
    g = 1 / (1 + (lo / f) ** (2 / soft)) if lo else 1.0
    g = g * (1 / (1 + (f / hi) ** (2 / soft))) if hi else g
    return np.fft.irfft(S * g, len(sig))
def noise(d): return rng.standard_normal(int(d * SR))
def sweep_noise(d, f0, f1, width=1.2):
    """Noise whose band glides from f0 to f1: three fixed bands cross-faded, so it needs no time-varying filter."""
    n = noise(d); x = np.linspace(0, 1, len(n)); out = np.zeros(len(n)); cs = np.geomspace(f0, f1, 5)
    for k, c in enumerate(cs):
        w = np.clip(1 - np.abs(x * 4 - k), 0, 1); out += band(n, c / width, c * width) * w
    return out
def bell(f, d=2.4, bright=1.0):
    t = tt(d); s = np.zeros(len(t))
    for mult, amp, tau in ((1, 1.0, d * .42), (2.0, .34 * bright, d * .22), (2.76, .22 * bright, d * .14), (5.4, .1 * bright, d * .07), (8.9, .05 * bright, d * .04)):
        s += amp * np.sin(2 * np.pi * f * mult * t) * np.exp(-t / tau)
    return fade(s, .002, .05)
def pluck(f, d=.34, warm=.5):
    t = tt(d); s = (np.sin(2 * np.pi * f * t) + warm * .5 * np.sin(4 * np.pi * f * t) + warm * .2 * np.sin(6 * np.pi * f * t)) * np.exp(-t / (d * .32)); return fade(s, .003, .02)
def bass(f, d=.24):
    t = tt(d); s = sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, 6)) * np.exp(-t / (d * .5)); return fade(s, .004, .02)
def kick(d=.22, f0=118, f1=44):
    t = tt(d); ph = 2 * np.pi * (f1 * t + (f0 - f1) * (.045) * (1 - np.exp(-t / .045))); return fade(np.sin(ph) * np.exp(-t / .09), .001, .02)
def boom(d=2.6, f0=86, f1=36, tau=.95):
    t = tt(d); ph = 2 * np.pi * (f1 * t + (f0 - f1) * .16 * (1 - np.exp(-t / .16))); return fade(np.sin(ph) * np.exp(-t / tau) + .25 * np.sin(2 * ph) * np.exp(-t / (tau * .4)), .002, .2)
def pad(freqs, d, a=.6, r=1.2, det=.004):
    t = tt(d); s = np.zeros((len(t), 2))
    for f in freqs:
        for k, (dt, pn) in enumerate(((-det, -.6), (det, .6), (0, 0))):
            w = np.sin(2 * np.pi * f * (1 + dt) * t + k) + .3 * np.sin(4 * np.pi * f * (1 + dt) * t) + .12 * np.sin(6 * np.pi * f * (1 + dt) * t)
            s[:, 0] += w * (1 - pn) / 2; s[:, 1] += w * (1 + pn) / 2
    e = np.ones(len(t)); na, nr = int(a * SR), int(r * SR); e[:na] = np.linspace(0, 1, na) ** 1.5; e[-nr:] *= np.linspace(1, 0, nr) ** 1.5
    return s * e[:, None] / len(freqs)
def place2(bus, sig2, t0, gain=1.0):
    i = int(round(t0 * SR)); m = min(len(sig2), N - i)
    if m > 0: bus[i:i + m] += sig2[:m] * gain
def click(d=.012, lo=2500, hi=9000): return fade(band(noise(d + .02), lo, hi)[:int(d * SR)], .0005, .008)
def hat(d=.03): return band(noise(d + .02), 7000, 14000)[:int(d * SR)] * np.exp(-tt(d) / .008)
def clap(d=.14): return band(noise(d + .05), 900, 3600)[:int(d * SR)] * np.exp(-tt(d) / .04)
def whoosh(d, f0, f1, shape="up"):
    s = sweep_noise(d, f0, f1); x = np.linspace(0, 1, len(s)); e = x ** 2.2 if shape == "up" else (1 - x) ** 1.6 if shape == "down" else np.sin(np.pi * x) ** 1.5; return s * e

D2, A2, D3, FS3, A3, D4, E4, FS4, A4, D5, E5, FS5, A5, B5, D6, E6, FS6 = 73.42, 110.0, 146.83, 185.0, 220.0, 293.66, 329.63, 369.99, 440.0, 587.33, 659.25, 739.99, 880.0, 987.77, 1174.66, 1318.51, 1479.98

# ---------- 0 to 5 s: the signature. A low hit, then three rising bells (D, A, D) over an open chord. No speech here.
HIT = 0.10
place(music, boom(2.8, 88, 37, 1.0), HIT, .5); place(music, click(.02, 1500, 8000), HIT, .4)
for k, (f, dt) in enumerate(((D5, .02), (A5, .32), (D6, .68))):
    b = bell(f, 3.2); place(music, b, HIT + dt, .30, (-.35, .3, 0)[k]); place(wet, b, HIT + dt, .34, (.4, -.4, 0)[k])
p0 = pad([D3, A3, D4, E4, FS4], 4.9, a=1.6, r=2.2); place2(music, p0, HIT, .16); place2(wet, p0, HIT, .13)
place(music, whoosh(.9, 600, 5000, "up"), 4.1, .10); place(wet, whoosh(.9, 600, 5000, "up"), 4.1, .12)

# ---------- 5 to 12 s: tension. Two low notes a semitone apart, a clock that speeds up, a riser, then a breath of silence.
t = tt(7.0); x = t / 7.0
drone = (np.sin(2 * np.pi * D2 * t) + .8 * np.sin(2 * np.pi * 77.78 * t) + .35 * np.sin(2 * np.pi * D3 * 1.003 * t) + .22 * np.sin(2 * np.pi * 207.65 * t) * (.5 + .5 * np.sin(2 * np.pi * 5.5 * t)))
place(music, fade(drone * (.25 + .75 * x ** 1.4), .5, .03), 5.0, .20)
place(music, whoosh(.6, 4000, 500, "down"), 5.0, .10)
ticks = [5.5 + .5 * k for k in range(5)] + [8.0 + .25 * k for k in range(8)] + [10.0 + .125 * k for k in range(8)] + [11.0 + .0625 * k for k in range(15)]
for k, tk in enumerate(ticks):
    c = click(.01, 3000, 9000); g = .16 + .14 * (tk - 5.5) / 6.5; place(music, c, tk, g, -.5 if k % 2 else .5); place(wet, c, tk, g * .25)
for sec in range(5, 12):
    place(music, kick(.3, 70, 38), sec + .0, .34 + .03 * (sec - 5)); place(music, kick(.3, 62, 36), sec + .22, .22 + .02 * (sec - 5))
t2 = tt(1.9); rise = np.sin(2 * np.pi * (180 * t2 + (1500 - 180) / (2 * 1.9) * t2 ** 2)) * (t2 / 1.9) ** 2.5
place(music, fade(rise, .05, .004), 10.05, .09); place(music, fade(whoosh(1.9, 300, 7000, "up"), .02, .004), 10.05, .22)
music[int(11.955 * SR):int(12.0 * SR)] *= 0.0                       # the breath before the dashboard

# ---------- 12 to 35 s: the pulse at 120 beats a minute. One chord per chapter, a new layer at each cut.
BEAT = .5
CH = [(12.0, 19.0, D2, [D4, FS4, A4, D5], [D3, A3, FS4]), (19.0, 25.0, 61.74, [246.94, D4, FS4, 493.88], [123.47, FS3, D4]),
      (25.0, 31.0, 98.0, [196.0, 246.94, D4, 392.0], [98.0, D3, 246.94]), (31.0, 35.0, A2, [A3, 277.18, E4, A4], [A2, E4 / 2, 277.18])]
place(music, boom(2.2, 96, 40, .7), 12.0, .7); place(music, whoosh(.9, 6000, 700, "down"), 12.0, .16); place(wet, bell(D5, 2.5), 12.0, .2)
for a, b, root, arp, chord in CH:
    pd = pad(chord, b - a + .6, a=.5, r=.9); lvl = .16 + .05 * (a - 12) / 19; place2(music, pd, a, lvl); place2(wet, pd, a, lvl * .5)
    nb = int(round((b - a) / BEAT))
    for i in range(nb):
        tb = a + i * BEAT
        place(music, kick(), tb, .46)
        for e in range(2):                                          # eighth notes
            te = tb + e * .25; k = i * 2 + e
            place(music, bass(root if (k % 8) not in (6, 7) else root * 1.5), te, .15 if e else .09)
            seq = arp + arp[-2:0:-1]; f = seq[k % len(seq)]; g = .085 + .06 * (te - 12) / 23; pn = .55 if k % 2 else -.55
            pl = pluck(f * 2 if te >= 31 and k % 2 else f); place(music, pl, te, g, pn); place(wet, pl, te, g * .5, -pn); place(music, pl, te + .375, g * .34, -pn); place(music, pl, te + .75, g * .13, pn)
            if te >= 15.5 and e == 1: place(music, hat(), te, .07 + .04 * (te >= 25), .3)
            if te >= 25.0: place(music, hat(.02), te + .125, .035, -.3)
        if tb >= 25.0 and i % 2 == 1: c = clap(); place(music, c, tb, .15); place(wet, c, tb, .12)
for tc, g in ((15.5, .13), (17.5, .09), (19.0, .13), (20.5, .09), (22.0, .13)):
    place(music, whoosh(.5, 500, 6000, "up"), tc - .45, g); place(music, whoosh(.45, 5000, 900, "down"), tc, g * .8); place(wet, bell(A5, 1.6, .6), tc, .07)
for k in range(20): place(music, click(.006, 5000, 11000), 12.4 + k * .125, .03)          # the price counting up
place(music, whoosh(1.2, 3000, 300, "down"), 25.0, .2); place(music, boom(1.6, 70, 40, .5), 25.0, .4)   # the cards fly apart
for k, (tl, f) in enumerate(zip((28.0, 28.5, 29.0, 29.5, 30.0, 30.25, 30.5, 30.75), (D5, E5, FS5, A5, B5, D6, E6, FS6))):   # each card locks in, one step up the scale
    b = bell(f, 1.5, .8); place(music, b, tl + .3, .13, (-.4, .4)[k % 2]); place(wet, b, tl + .3, .14); place(music, click(.008, 2500, 8000), tl + .3, .2)
place(music, boom(1.8, 84, 42, .6), 31.0, .5); sh = whoosh(1.8, 2500, 9000, "mid"); place(music, sh, 31.25, .05, -.5); place(music, sh, 31.3, .05, .5)
t3 = tt(1.95); r2 = np.sin(2 * np.pi * (220 * t3 + (1760 - 220) / (2 * 1.95) * t3 ** 2)) * (t3 / 1.95) ** 2.2
place(music, fade(r2, .05, .004), 33.0, .07); place(music, fade(whoosh(1.95, 400, 9000, "up"), .02, .004), 33.0, .2)
for k in range(8): place(music, clap(.08), 34.0 + k * .125, .05 + .012 * k)
music[int(34.955 * SR):int(35.0 * SR)] *= 0.0

# ---------- 35 to 40 s: resolution. The same three bells, quicker, over the full D major chord, then a clean tail.
place(music, boom(3.4, 92, 36, .8), 35.0, .55); place(music, click(.02, 1500, 8000), 35.0, .45); place(music, whoosh(1.4, 8000, 600, "down"), 35.0, .12)
pf = pad([D2, A2, D3, FS3, A3, D4, FS4, A4, E5], 5.0, a=.05, r=3.2, det=.003); place2(music, pf, 35.0, .30); place2(wet, pf, 35.0, .2)
for k, (f, dt) in enumerate(((D5, 0), (A5, .25), (D6, .5), (FS6, 1.0))):
    b = bell(f, 3.6); place(music, b, 35.0 + dt, .2, (-.35, .3, 0, .15)[k]); place(wet, b, 35.0 + dt, .26, (.4, -.4, 0, -.2)[k])

# ---------- reverb: decaying noise as the room, a different one for each ear
def reverb(x, secs=2.6, tau=.7, seed=1):
    r = np.random.default_rng(seed); n = int(secs * SR); out = np.zeros_like(x)
    for ch in range(2):
        ir = band(r.standard_normal(n) * np.exp(-np.arange(n) / (tau * SR)), 180, 6500); ir[:int(.012 * SR)] = 0; ir /= np.sqrt(np.sum(ir ** 2))
        L = len(x) + n; out[:, ch] = np.fft.irfft(np.fft.rfft(x[:, ch], L) * np.fft.rfft(ir, L), L)[:len(x)]
    return out
music += reverb(wet) * .55

# ---------- narration: one file per line from make_voice.sh, placed on the cuts
VO = [("01", 5.45), ("02", 8.65), ("03", 12.75), ("04", 17.5), ("05", 19.35), ("06", 22.35), ("07", 26.2), ("08", 28.25), ("09", 31.6), ("10", 35.3), ("11", 36.15), ("12", 37.25), ("13", 38.55)]
def load(name):
    w = wave.open(str(here / "vo" / f"{name}.wav")); assert w.getframerate() == SR and w.getnchannels() == 1
    x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(float) / 32768
    idx = np.where(np.abs(x) > .012)[0]; x = x[max(0, idx[0] - int(.01 * SR)):idx[-1] + int(.06 * SR)]       # trim the silence the voice adds
    S = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR) + 1e-9                                           # EQ: rumble out, a little less box, a little more presence
    g = 1 / (1 + (95 / f) ** 6); g *= 1 - .22 * np.exp(-(np.log2(f / 320)) ** 2 / .5); g *= 1 + .38 * np.exp(-(np.log2(f / 3800)) ** 2 / .7); g *= 1 / (1 + (f / 11000) ** 6)
    x = np.fft.irfft(S * g, len(x))
    w_ = int(.012 * SR); env = np.sqrt(np.convolve(x ** 2, np.ones(w_) / w_, "same") + 1e-9)                 # light compression, 3:1 above -20 dB
    over = np.maximum(0, 20 * np.log10(env) + 20); gain = 10 ** (-(over * (1 - 1 / 3)) / 20); k = int(.03 * SR); gain = np.convolve(gain, np.hanning(k) / np.hanning(k).sum(), "same")
    x = fade(x * gain, .004, .03); return x / (np.sqrt(np.mean(x ** 2)) + 1e-9) * .13
mask = np.zeros(N)
print("narration (start to end, seconds):")
for name, t0 in VO:
    x = load(name); place(voice, x, t0, 1.0); place(vwet, x, t0, .5); t1 = t0 + len(x) / SR
    mask[int((t0 - .1) * SR):int(min(DUR, t1 + .18) * SR)] = 1; print(f"  {name}  {t0:5.2f} to {t1:5.2f}")
k = int(.34 * SR); mask = np.convolve(mask, np.hanning(k) / np.hanning(k).sum(), "same")
DUCK_DB = -10.0; duck = np.where(np.arange(N) / SR >= 35.15, 10 ** (-15 / 20), 10 ** (DUCK_DB / 20))        # 10 dB under each line; 15 dB under the closing line, after the final hit has landed
music *= (1 - mask * (1 - duck))[:, None]
voice += reverb(vwet, 1.2, .28, seed=5) * .16

vr = lambda a, b, x: 20 * np.log10(np.sqrt(np.mean(x[int(a * SR):int(b * SR)] ** 2)) + 1e-9)
print("voice over music under each line (dB):", [round(vr(t0, t0 + 1.2, voice) - vr(t0, t0 + 1.2, music * .9), 1) for _, t0 in VO if t0 + 1.2 < DUR])
mix = music * .9 + voice * 1.0
e = np.ones(N); nf = int(.5 * SR); e[-nf:] = np.linspace(1, 0, nf) ** 1.6; mix *= e[:, None]                # clean tail: silent by 40.0
pk = np.max(np.abs(mix)); mix = np.tanh(mix / pk * 1.35) / np.tanh(1.35)                                    # soft knee instead of hard clipping
mix *= 10 ** (-1.2 / 20) / np.max(np.abs(mix))
out = here / "intro-audio.wav"; w = wave.open(str(out), "wb"); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype("<i2").tobytes()); w.close()
rms = lambda a, b: 20 * np.log10(np.sqrt(np.mean(mix[int(a * SR):int(b * SR)] ** 2)) + 1e-9)
print("wrote", out.name, f"{N / SR:.2f} s, peak {20 * np.log10(np.max(np.abs(mix))):.2f} dBFS")
print("level by scene (dB RMS):", {k: round(rms(a, b), 1) for k, (a, b) in {"logo 0-5": (0, 5), "tension 5-12": (5, 12), "pulse 12-25": (12, 25), "assemble 25-35": (25, 35), "end 35-40": (35, 40), "last 0.1 s": (39.9, 40)}.items()})
