//==PRE==
window.__buildCaps = () => {
  const C = [[12.9, 16.25, "But opportunity begins with <b>understanding.</b>"], [16.6, 18.55, "See beyond <b>the noise.</b>"], [18.8, 21.6, "Discover <b>the bigger picture.</b>"]];
  const M = [[22.8, 24.5, "One perspective."], [24.8, 26.9, "Deeper intelligence."], [27.2, 31.3, "The clarity to make <b>every decision count.</b>"]];
  $("#caps").innerHTML = C.map(([a, b, h]) => `<div class="cap" data-a="${a}" data-b="${b}"><h2>${h}</h2></div>`).join("") + M.map(([a, b, h]) => `<div class="cap mid" data-a="${a}" data-b="${b}"><h2>${h}</h2></div>`).join("");
  $("#chart").insertAdjacentHTML("beforeend", '<i id="xh"></i><i id="xd"></i><div id="xt"><b></b><span></span></div>');
};
//==SPLIT==
// ---------- the timeline is fixed: 0 awakening, 5 the market never stops, 12 beyond the noise, 22 the power of clarity, 32 the reveal
$("#lg0i").src = $("#lg4i").src = $("#bug").src = $("#cvi").src = window.OVA.logo;
$$(".shine").forEach((el) => { el.style.webkitMaskImage = el.style.maskImage = "url(" + window.OVA.logo + ")"; });
const shine = (el, k) => { el.style.opacity = k > 0 && k < 1 ? 1 : 0; el.style.backgroundPosition = (120 - 140 * k).toFixed(2) + "% 0"; };
const cv = $("#cv"), DPR = window.devicePixelRatio || 1; cv.width = 1920 * DPR; cv.height = 1080 * DPR; const g = cv.getContext("2d");
const mkLayer = () => { const c = document.createElement("canvas"); c.width = cv.width; c.height = cv.height; return [c, c.getContext("2d")]; };
const [farC, farX] = mkLayer(), [nearC, nearX] = mkLayer(), [rayC, rayX] = mkLayer();
const TAU = Math.PI * 2, easeIn = (x) => cl(x) * cl(x) * cl(x), mod = (a, n) => ((a % n) + n) % n;
const GOLD = [243, 220, 166], ICE = [205, 222, 255], BLUE = [59, 123, 255];
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;

// ---------- particles that become the logo (the exact logo's own pixels are the targets)
let P0 = [], P2 = [];
function sampleLogo(img, W, H, step, x0, y0, x1) {
  const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); x.drawImage(img, 0, 0, W, H); const d = x.getImageData(0, 0, W, H).data, out = [];
  for (let yy = 0; yy < H; yy += step) for (let xx = 0; xx < (x1 || W); xx += step) { const i = (Math.floor(yy) * W + Math.floor(xx)) * 4; if (d[i + 3] > 140) out.push({ tx: x0 + xx, ty: y0 + yy, c: [d[i], d[i + 1], d[i + 2]] }); }
  return out;
}
const SYM_SHIFT = 470;                                   // the symbol sits in the middle until the wordmark resolves
function drawAwakening(t) {
  // two heartbeats: a soft swell of light and nothing else
  [0.8, 2.0].forEach((b) => { [[0, 1], [.26, .55]].forEach(([d, w]) => { const u = t - b - d; if (u <= 0) return; const e = (u < .12 ? u / .12 : Math.exp(-(u - .12) / .42)) * w * (1 - seg(t, 2.9, 3.6));
    const gr = g.createRadialGradient(960, 540, 0, 960, 540, 640); gr.addColorStop(0, rgba([110, 150, 255], .105 * e)); gr.addColorStop(.5, rgba([60, 100, 220], .04 * e)); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, 1920, 1080); }); });
  if (t < 1.15 || t > 4.05) return;
  g.globalCompositeOperation = "lighter";
  for (let i = 0; i < P0.length; i++) { const p = P0[i], st = 1.2 + p.d * 1.0; if (t < st) continue;
    const k = inout(seg(t, st, st + 1.4)), a = seg(t, st, st + .45) * (.3 + .7 * k) * (1 - seg(t, 3.5, 4.0)); if (a <= .004) continue;
    const vx = p.sx - p.tx, vy = p.sy - p.ty, th = (1 - k) * p.sw, co = Math.cos(th), si = Math.sin(th), m = 1 - k;
    const x = p.tx + (vx * co - vy * si) * m, y = p.ty + (vx * si + vy * co) * m, q = k * k * k, s = 1.3 + 1.5 * (1 - k) * p.z;
    g.fillStyle = rgba([Math.round(lerp(p.h[0], p.c[0], q)), Math.round(lerp(p.h[1], p.c[1], q)), Math.round(lerp(p.h[2], p.c[2], q))], a);
    g.fillRect(x - s / 2, y - s / 2, s, s); }
  g.globalCompositeOperation = "source-over";
}
// soft volumetric light: a glow and slow shafts, blurred on their own layer
function drawLight(cx, cy, L, t, gold) {
  if (L <= .003) return;
  const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 820); gr.addColorStop(0, rgba([70, 120, 255], .2 * L)); gr.addColorStop(.35, rgba([40, 80, 210], .085 * L)); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, 1920, 1080);
  rayX.setTransform(DPR, 0, 0, DPR, 0, 0); rayX.clearRect(0, 0, 1920, 1080); rayX.globalCompositeOperation = "lighter";
  for (let i = 0; i < 11; i++) { const a0 = (i / 11) * TAU + rnd(i + 40) * .5 + t * .022 * (i % 2 ? 1 : -1), w = .035 + rnd(i + 50) * .07, len = 900 + rnd(i + 60) * 700, col = gold && i % 4 === 1 ? GOLD : [150, 185, 255];
    const lg = rayX.createLinearGradient(cx, cy, cx + Math.cos(a0) * len, cy + Math.sin(a0) * len); lg.addColorStop(0, rgba(col, 0)); lg.addColorStop(.12, rgba(col, .16 * L)); lg.addColorStop(1, rgba(col, 0)); rayX.fillStyle = lg;
    rayX.beginPath(); rayX.moveTo(cx, cy); rayX.lineTo(cx + Math.cos(a0 - w) * len, cy + Math.sin(a0 - w) * len); rayX.lineTo(cx + Math.cos(a0 + w) * len, cy + Math.sin(a0 + w) * len); rayX.closePath(); rayX.fill(); }
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.filter = `blur(${22 * DPR}px)`; g.globalCompositeOperation = "lighter"; g.drawImage(rayC, 0, 0); g.restore();
}
// atmosphere: slow motes with parallax
const MOTES = Array.from({ length: 170 }, (_, i) => ({ x: rnd(i + 200) * 2200, y: rnd(i + 300) * 1240, z: .25 + rnd(i + 400) * .75, v: 6 + rnd(i + 500) * 22, ph: rnd(i + 600) * TAU, gold: rnd(i + 700) < .18 }));
function drawMotes(t, A) {
  if (A <= .003) return; g.globalCompositeOperation = "lighter";
  MOTES.forEach((m) => { const x = mod(m.x + t * m.v * m.z * 2.2, 2200) - 140, y = mod(m.y - t * m.v * .5 * m.z + 30 * Math.sin(t * .3 + m.ph), 1240) - 80, tw = .55 + .45 * Math.sin(t * 1.1 + m.ph * 3);
    const a = A * tw * (.05 + .2 * m.z * m.z), s = .8 + 2.2 * m.z * m.z; g.fillStyle = rgba(m.gold ? GOLD : ICE, a); g.beginPath(); g.arc(x, y, s, 0, TAU); g.fill(); });
  g.globalCompositeOperation = "source-over";
}

// ---------- 5 to 12: the fly-through. A deep field of real tickers, index lines, candles, flows and volatility, with depth of field
const ZL = 4600, FOC = 1150;
const LAB = D.tape.slice(0, 64).map((x, i) => { const top = i % 5 < 3;                                  /* tickers keep to a band above the charts and a thinner one below, so they do not sit on them */
  return { a: x.t, b: fnum(x.p), c: fpct(x.c, 1), k: x.c > 0.005 ? [61, 220, 151] : x.c < -0.005 ? [255, 107, 133] : [156, 156, 168], x: (rnd(i + 11) * 2 - 1) * 1500 - 120, y: top ? -(350 + rnd(i + 23) * 430) : 340 + rnd(i + 23) * 190, z: ((i + rnd(i + 37) * .6) / 64) * ZL }; });
const SYMS = Object.keys(D.ohlc || {}), PAN = [];
for (let i = 0; i < 11; i++) { const candle = i % 2 === 0 && SYMS.length, side = i % 2 ? 1 : -1; const sym = SYMS[(i >> 1) % Math.max(1, SYMS.length)];
  PAN.push({ kind: candle ? "candle" : "line", sym, data: candle ? D.ohlc[sym] : D.lines[i % D.lines.length], x: side * (470 + rnd(i + 71) * 430), y: -250 + rnd(i + 83) * 480, z: (i / 11) * ZL + rnd(i + 91) * 200, tint: i % 3 === 0 ? GOLD : i % 3 === 1 ? [133, 167, 255] : ICE }); }
const VSP = (D.vitals[0] && D.vitals[0].spark) || [], vlo = Math.min(...VSP), vhi = Math.max(...VSP);
let LW = null;                                                    // label widths at 100px, measured once the fonts are in
function drawUniverse(t, A) {
  const tau = Math.max(-.4, t - 5), zc = 430 * tau + 50 * tau * tau + 3600 * easeIn(seg(t, 11.1, 12.1)), ox = 70 * Math.sin(t * .45), oy = 34 * Math.cos(t * .38);
  [farX, nearX].forEach((c) => { c.setTransform(DPR, 0, 0, DPR, 0, 0); c.clearRect(0, 0, 1920, 1080); });
  const pick = (dz) => (dz > 2300 ? farX : dz < 620 ? nearX : g);
  const depthA = (dz) => seg(dz, 70, 300) * (1 - seg(dz, ZL * .7, ZL * .96));
  if (!LW) { g.font = '600 100px "Geist Mono"'; LW = LAB.map((l) => [g.measureText(l.a + " ").width, g.measureText(l.b + " ").width]); }
  // volatility ribbons under and over the corridor (the fear gauge's own path)
  for (let r = 0; r < 12; r++) { const dz = mod(r * (ZL / 12) - zc, ZL); if (dz < 120) continue; const s = FOC / dz, c = pick(dz), a = A * depthA(dz) * .5; if (a < .01 || !VSP.length) continue;
    [[560, 1], [-600, -1]].forEach(([yy, sg], q) => { c.beginPath(); VSP.forEach((v, i) => { const x = -1900 + (i / (VSP.length - 1)) * 3800, y = yy + sg * ((v - vlo) / (vhi - vlo || 1)) * 170 * (.6 + .4 * Math.sin(r + i * .2)); const X = 960 + (x - ox) * s, Y = 540 + (y - oy) * s; i ? c.lineTo(X, Y) : c.moveTo(X, Y); });
      c.strokeStyle = rgba(q ? [133, 167, 255] : GOLD, a * (q ? .8 : .7)); c.lineWidth = Math.max(.6, 2.2 * s); c.stroke(); }); }
  // liquidity: streams of light running ahead of the camera
  for (let sIdx = 0; sIdx < 6; sIdx++) for (let j = 0; j < 64; j++) { const z = mod((j / 64) * ZL + t * (700 + sIdx * 90) + sIdx * 311, ZL), dz = mod(z - zc, ZL); if (dz < 90) continue;
    const ph = sIdx * 1.047 + z * .0017, rr = 235 + 46 * Math.sin(z * .0042 + sIdx), x = Math.cos(ph) * rr * 1.55, y = Math.sin(ph) * rr * .8, s = FOC / dz, a = A * depthA(dz) * (.35 + .5 * (j % 4 === 0));
    if (a < .01) continue; const c = pick(dz); c.fillStyle = rgba(sIdx % 3 === 0 ? GOLD : [150, 185, 255], a); const rad = Math.max(.7, 5 * s); c.beginPath(); c.arc(960 + (x - ox) * s, 540 + (y - oy) * s, rad, 0, TAU); c.fill(); }
  // chart planes: real index lines and real daily candles
  PAN.forEach((p) => { const dz = mod(p.z - zc, ZL); if (dz < 150) return; const s = FOC / dz, a = A * depthA(dz); if (a < .01) return; const c = pick(dz), W = 760, H = 320, X0 = 960 + (p.x - ox) * s - W * s / 2, Y0 = 540 + (p.y - oy) * s - H * s / 2;
    c.save(); c.translate(X0, Y0); c.scale(s, s); c.globalAlpha = a;
    c.strokeStyle = "rgba(255,255,255,.10)"; c.lineWidth = 1.2 / Math.max(s, .2); c.beginPath(); c.roundRect(0, 0, W, H, 18); c.stroke(); c.fillStyle = "rgba(255,255,255,.018)"; c.fill();
    for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(18, H * k / 4); c.lineTo(W - 18, H * k / 4); c.strokeStyle = "rgba(255,255,255,.05)"; c.stroke(); }
    if (p.kind === "candle") { const d = p.data, lo = Math.min(...d.map((b) => b[2])), hi = Math.max(...d.map((b) => b[1])), yv = (v) => 26 + (1 - (v - lo) / (hi - lo || 1)) * (H - 52), cw = (W - 44) / d.length;
      d.forEach((b, i) => { const up = b[3] >= b[0], x = 22 + i * cw + cw / 2; c.strokeStyle = c.fillStyle = up ? "rgba(61,220,151,.85)" : "rgba(255,107,133,.85)"; c.lineWidth = 1.4; c.beginPath(); c.moveTo(x, yv(b[1])); c.lineTo(x, yv(b[2])); c.stroke();
        const y1 = yv(Math.max(b[0], b[3])), y2 = yv(Math.min(b[0], b[3])); c.fillRect(x - cw * .32, y1, cw * .64, Math.max(1.5, y2 - y1)); });
      c.fillStyle = "rgba(228,228,234,.8)"; c.font = '600 22px "Geist Mono"'; c.fillText(p.sym, 22, 34); }
    else { const d = p.data, lo = Math.min(...d), hi = Math.max(...d); c.beginPath(); d.forEach((v, i) => { const x = 22 + (i / (d.length - 1)) * (W - 44), y = 30 + (1 - (v - lo) / (hi - lo || 1)) * (H - 60); i ? c.lineTo(x, y) : c.moveTo(x, y); });
      c.strokeStyle = rgba(p.tint, .92); c.lineWidth = 2.6; c.lineJoin = "round"; c.stroke(); c.lineTo(W - 22, H - 12); c.lineTo(22, H - 12); c.closePath(); c.fillStyle = rgba(p.tint, .05); c.fill(); }
    c.restore(); });
  // tickers: real symbols, prices and day moves
  LAB.forEach((l, i) => { const dz = mod(l.z - zc, ZL); if (dz < 110) return; const s = FOC / dz, X = 960 + (l.x - ox) * s, Y = 540 + (l.y - oy) * s; if (X < -500 || X > 2100 || Y < -80 || Y > 1160) return;
    const a = A * depthA(dz) * (1 - seg(Y, 690, 840)) * .92; if (a < .012) return; const c = pick(dz), fs = Math.max(4, 34 * s), k = fs / 100;
    c.font = `600 ${fs.toFixed(1)}px "Geist Mono"`; c.textBaseline = "middle"; c.fillStyle = rgba([228, 228, 234], a); c.fillText(l.a, X, Y); c.fillStyle = rgba([138, 138, 150], a); c.fillText(l.b, X + LW[i][0] * k, Y); c.fillStyle = rgba(l.k, a); c.fillText(l.c, X + (LW[i][0] + LW[i][1]) * k, Y); });
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "lighter"; g.filter = `blur(${2.4 * DPR}px)`; g.drawImage(farC, 0, 0); g.filter = `blur(${8 * DPR}px)`; g.drawImage(nearC, 0, 0); g.restore();
}

// ---------- 31.6 to 34: the dashboard becomes particles, a single pulse, and the particles become the logo
function drawReveal(t) {
  if (t < 31.55 || t > 34.45) return;
  const u = t - 32.6; if (u > 0 && u < 1.25) { const k = ease(u / 1.25), r = 40 + 980 * k; g.strokeStyle = rgba([185, 204, 255], .42 * (1 - k)); g.lineWidth = 1.6 + 2 * (1 - k); g.beginPath(); g.arc(960, 500, r, 0, TAU); g.stroke();
    const e = u < .1 ? u / .1 : Math.exp(-(u - .1) / .4), gr = g.createRadialGradient(960, 500, 0, 960, 500, 560); gr.addColorStop(0, rgba([110, 150, 255], .15 * e)); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, 1920, 1080); }
  g.globalCompositeOperation = "lighter";
  const appear = seg(t, 31.58, 32.0), dim = lerp(.62, .2, seg(t, 32.0, 32.5)), out = 1 - seg(t, 34.0, 34.4);
  for (let i = 0; i < P2.length; i++) { const p = P2[i], st = 32.62 + p.d * .4, k = inout(seg(t, st, st + .9)), dr = seg(t, 31.6, 32.6);
    const sx = p.sx + (p.sx - 960) * .05 * dr + 14 * Math.sin(t * .8 + p.d * 30), sy = p.sy + (p.sy - 500) * .05 * dr + 10 * Math.cos(t * .7 + p.d * 21);
    const vx = sx - p.tx, vy = sy - p.ty, th = (1 - k) * p.sw * .6, co = Math.cos(th), si = Math.sin(th), m = 1 - k, x = p.tx + (vx * co - vy * si) * m, y = p.ty + (vx * si + vy * co) * m;
    const a = appear * out * lerp(dim * (.45 + .55 * p.z), .95, k); if (a <= .004) continue; const q = k * k, s = 1.2 + 1.3 * (1 - k) * p.z;
    g.fillStyle = rgba([Math.round(lerp(p.h[0], p.c[0], q)), Math.round(lerp(p.h[1], p.c[1], q)), Math.round(lerp(p.h[2], p.c[2], q))], a); g.fillRect(x - s / 2, y - s / 2, s, s); }
  g.globalCompositeOperation = "source-over";
}

// ---------- camera for the dashboard: each shot frames one rectangle
const SAFE = { x: 110, y: 126, w: 1700, h: 668 };
const fit = ([x, y, w, h], k = .97) => ({ cx: x + w / 2, cy: y + h / 2, s: Math.min(SAFE.w / w, SAFE.h / h) * k });
const U = (a, b) => { const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]); return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y]; };
const FAR = { cx: 880, cy: 500, s: .72 }, WIDE = { cx: 880, cy: 480, s: .82 }, PUSH = { cx: 820, cy: 430, s: .93 };
const SHOTS = [                                   // [start, from, to, cards in focus]
  [12.0, fit(CARDS.hero), fit(CARDS.hero), ["hero"]],
  [15.5, fit(U(CARDS.map, CARDS.part)), fit(U(CARDS.map, CARDS.part)), ["map", "part"]],
  [18.7, fit(U(CARDS.mood, CARDS.swing)), fit(U(CARDS.mood, CARDS.swing)), ["mood", "swing"]],
  [20.45, fit(U(CARDS.lev, CARDS.sect)), fit(U(CARDS.lev, CARDS.sect)), ["lev", "sect"]],
  [22.0, FAR, FAR, null], [26.0, FAR, WIDE, null], [29.2, WIDE, PUSH, null], [32.0, PUSH, PUSH, null],
];
const camOf = (i, t) => { const [a, f, gg] = SHOTS[i], b = i + 1 < SHOTS.length ? SHOTS[i + 1][0] : 40, q = seg(t, a, b), k = inout(q); return { cx: lerp(f.cx, gg.cx, k), cy: lerp(f.cy, gg.cy, k), s: lerp(f.s, gg.s, k) * (i < 4 ? 1 + .04 * q : 1) }; };
function camera(t) {
  let i = 0; while (i + 1 < SHOTS.length && t >= SHOTS[i + 1][0] - .12) i++;
  const cur = camOf(i, t); if (!i) return { ...cur, i };
  const k = inout(seg(t, SHOTS[i][0] - .12, SHOTS[i][0] + .85)); if (k >= 1) return { ...cur, i };
  const prev = camOf(i - 1, Math.min(t, SHOTS[i][0])); return { cx: lerp(prev.cx, cur.cx, k), cy: lerp(prev.cy, cur.cy, k), s: Math.exp(lerp(Math.log(prev.s), Math.log(cur.s), k)), i, k };
}
const START = { hero: [12.35, 2.5], map: [15.85, 1.0], part: [16.5, .7], mood: [18.9, .8], swing: [19.1, .7], vit: [19.3, 1.1], lev: [20.65, 1.1], sect: [21.0, 1.2] };
const SCAT = { hero: [-250, -10, -5, .9, 160], mood: [300, -30, 6, .95, -380], swing: [380, 70, -7, 1, 520], vit: [-90, 40, 3, .7, -520], map: [-360, 90, 5, .92, -220], part: [-190, 150, -6, 1, 600], lev: [110, 90, 8, .95, -440], sect: [330, 110, -4, .98, 300] };
const LAND = { hero: 26.0, mood: 26.4, swing: 26.8, vit: 27.2, map: 27.6, part: 27.9, lev: 28.2, sect: 28.5 };
const cardEls = {}; $$(".card").forEach((el) => { cardEls[el.dataset.id] = el; });
const txt = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
/*CARDS*/
const fdate = (s) => new Date(s + "T12:00:00Z").toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
function crosshair(t) {
  const o = ease(seg(t, 29.4, 29.75)) * (1 - ease(seg(t, 31.2, 31.55))); ["#xh", "#xd", "#xt"].forEach((s) => { $(s).style.opacity = o; }); if (o <= 0) return;
  const n = CH.n, pos = lerp(.22, .84, inout(seg(t, 29.5, 31.2))), i = Math.round(pos * (n - 1)), p = D.series[i], x = (i / (n - 1)) * 100, y = (1 - (p.c - CH.lo) / (CH.hi - CH.lo)) * 100;
  $("#xh").style.left = $("#xd").style.left = $("#xt").style.left = x + "%"; $("#xd").style.top = y + "%";
  txt($("#xt b"), p.live ? "Latest price" : fdate(p.t)); txt($("#xt span"), fnum(p.c)); $("#xt").style.transform = x > 56 ? "translateX(calc(-100% - 16px))" : "translateX(16px)";
}

const TOUR = [["home", "", "Overview"], ["live", "Live", "Intraday"], ["liveview", "Live", "Intraday view"], ["watch", "", "Watchlist"], ["macro", "Markets", "Market context"], ["theme", "Markets", "Themes"], ["stock", "Markets", "Stocks"], ["scan", "Markets", "Scanner"], ["map", "Research", "Company map"], ["smart", "Research", "Filings and flow"], ["bigbets", "Research", "Big money bets"], ["xray", "Research", "Tipster X-ray"]];
$("#twall").innerHTML = TOUR.map(([f, g, n], i) => `<div class="tt" style="left:${110 + (i % 4) * 432}px;top:${44 + Math.floor(i / 4) * 274}px"><span>${g ? g + " · " : ""}<b>${n}</b></span><i style="background-image:url(pages/${f}-c.jpg)"></i><em></em></div>`).join("");
window.DUR = 40; window.FPS = 24;
window.render = (t) => {
  t = Math.max(0, Math.min(40, t));
  // ---- the room: true black to open, a band of blue light after the logo lands, near-black again before the reveal
  const bg = $("#bg"); bg.style.opacity = (t < 5 ? seg(t, 3.7, 4.3) : t < 31.9 ? 1 : t < 34 ? lerp(1, .12, seg(t, 31.9, 32.2)) + .88 * seg(t, 33.85, 34.05) : 1).toFixed(3);
  bg.style.setProperty("--gy", (48 + 6 * Math.cos(t / 8)) + "%");
  const ga = t < 5 ? .1 + .14 * Math.exp(-Math.max(0, t - 4) * 1.4) : t < 12 ? lerp(.1, .05, seg(t, 5, 7)) : t < 29 ? lerp(.05, .1, seg(t, 12, 13.2)) : t < 34 ? lerp(.1, .2, seg(t, 29, 31.9)) : .1 + .2 * Math.exp(-(t - 34) * 1.1);
  bg.style.setProperty("--ga", ga.toFixed(3));
  const fl = (c, a, d, pre = .05) => (t >= c - pre ? a * Math.exp(-Math.max(0, t - c) / d) : 0) * (t < c ? seg(t, c - pre, c) : 1);
  $("#flash").style.opacity = Math.min(1, fl(4.0, .2, .26) + fl(12.0, .3, .2, .3) + fl(34.0, .27, .3)).toFixed(3);
  $("#blk").style.opacity = seg(t, 39.6, 39.95).toFixed(3);
  $("#cover").style.opacity = t < .8 ? (1 - inout(seg(t, .42, .74))).toFixed(3) : 0;      /* frame 0 is the name: what a shared video shows before it plays */
  const f = Math.round(t * 24); $("#grain").style.opacity = (.055 * seg(t, .8, 2.4)).toFixed(4); $("#grain").style.backgroundPosition = `${-Math.floor(rnd(f + 900) * 256)}px ${-Math.floor(rnd(f + 977) * 256)}px`;

  // ---- canvas: light, particles, the universe
  g.setTransform(DPR, 0, 0, DPR, 0, 0); g.clearRect(0, 0, 1920, 1080);
  if (t < 5.1) { const L = (ease(seg(t, 2.5, 3.95)) * .55 + .75 * Math.exp(-Math.max(0, t - 4) / .9) * (t >= 3.96 ? 1 : 0) + (t >= 4 ? .45 : 0)) * (1 - seg(t, 4.55, 5.0)); drawLight(960, 540, L, t, true); drawAwakening(t); }
  if (t > 4.9 && t < 12.4) drawUniverse(t, ease(seg(t, 4.95, 5.7)) * (1 - seg(t, 12.0, 12.3)));
  drawMotes(t, t < 5 ? seg(t, 2.6, 4.2) * .8 : t < 12 ? .55 : t < 31.9 ? .8 + .5 * seg(t, 29, 31.9) : t < 34 ? lerp(1.3, .12, seg(t, 31.9, 32.3)) + .9 * seg(t, 33.7, 34.05) : 1);
  drawReveal(t);
  if (t >= 33.5) drawLight(960, 377, .34 * seg(t, 33.5, 34.0) + (t >= 34 ? .34 + .7 * Math.exp(-(t - 34) / .8) : 0), t, true);

  // ---- 0 to 5: the logo
  // The name resolves right on the impact and holds while the voice says it, then crosses into the fly-through.
  const s0 = $("#s0"), o0 = t < 5.75 ? seg(t, 3.25, 3.85) * (1 - inout(seg(t, 5.25, 5.7))) : 0; s0.style.opacity = o0.toFixed(3);
  $("#s0d").style.opacity = t >= 5 ? .92 : 0;                    /* the name stays on a dark field while the fly-through comes up under it */
  if (o0 > 0) { const wipe = inout(seg(t, 4.0, 4.42)), lg = $("#lg0");
    lg.style.transform = `translateX(${(SYM_SHIFT * (1 - wipe)).toFixed(2)}px) scale(${(1 + .035 * seg(t, 3.3, 5.7) + .08 * inout(seg(t, 5.25, 5.75))).toFixed(4)})`;
    $("#lg0i").style.clipPath = $("#lg0 .shine").style.clipPath = `inset(-10% ${(77.5 * (1 - wipe)).toFixed(2)}% -10% -2%)`; shine($("#lg0 .shine"), seg(t, 3.75, 4.75)); }
  // ---- 5 to 12: captions over the fly-through
  const s1 = $("#s1"), o1 = t >= 5.2 && t < 12 ? 1 : 0; s1.style.opacity = o1;
  if (o1) { $("#scr1").style.opacity = (seg(t, 5.5, 6.0) * (1 - seg(t, 11.5, 11.95))).toFixed(3);
    $$(".capc").forEach((el) => { const a = +el.dataset.a, b = +el.dataset.b, k = ease(seg(t, a, a + .6)) * (1 - ease(seg(t, b - .35, b))); el.style.opacity = k.toFixed(3); el.style.transform = `translateY(${((1 - ease(seg(t, a, a + .6))) * 26).toFixed(2)}px) scale(${(1 + .02 * seg(t, a, b)).toFixed(4)})`; }); }
  // ---- 12 to 32: the dashboard
  const s2 = $("#s2"), o2 = t >= 11.95 && t < 32.02 ? ease(seg(t, 12.0, 12.45)) * (1 - seg(t, 31.6, 32.0)) : 0; s2.style.opacity = o2.toFixed(3);
  if (o2 > 0) {
    cards(t); crosshair(t);
    const cam = camera(t), scat = inout(seg(t, 22.0, 23.3)), openK = back(seg(t, 12.0, 12.9)), dis = easeIn(seg(t, 31.55, 32.0));
    const sc = cam.s * (.86 + .14 * openK) * (1 + .05 * dis);
    const Y0 = t < 22 ? 460 : t < 26 ? lerp(460, 500, seg(t, 22, 23)) : t < 29.2 ? lerp(500, 440, inout(seg(t, 26, 29))) : lerp(440, 452, inout(seg(t, 29.2, 32)));
    const dash = $("#dash"); dash.style.transform = `translate(${(960 - cam.cx * sc).toFixed(2)}px, ${(Y0 - cam.cy * sc).toFixed(2)}px) scale(${sc.toFixed(4)})`;
    const flat = t >= 29.15; dash.classList.toggle("refl", flat); dash.style.transformStyle = flat ? "flat" : "preserve-3d";
    const sway = t < 22 ? 1 : t < 29 ? lerp(1.7, 1, inout(seg(t, 26, 29))) : 1 - inout(seg(t, 29, 30.5));
    const rx = t < 29 ? 2.6 * (t < 22 ? 1 : lerp(1.7, 1, inout(seg(t, 26, 29)))) : lerp(2.6, 7.5, inout(seg(t, 29, 31.2)));
    const world = $("#world"); world.style.transform = `perspective(2600px) rotateY(${((-4.5 + 2.2 * Math.sin(t * .42)) * sway).toFixed(3)}deg) rotateX(${rx.toFixed(3)}deg)`;
    world.style.filter = t > 29 ? `brightness(${(1 + .1 * seg(t, 29, 31.6) + .5 * dis).toFixed(3)})${dis > 0 ? ` blur(${(9 * dis).toFixed(2)}px)` : ""}` : "none";
    const focus = SHOTS[cam.i][3], prevF = cam.i ? SHOTS[cam.i - 1][3] : null, fk = cam.k == null ? 1 : cam.k;
    Object.entries(cardEls).forEach(([id, el], n) => {
      const w1 = !focus || focus.includes(id) ? 1 : 0, w0 = !prevF || prevF.includes(id) ? 1 : 0, w = lerp(w0, w1, fk);
      const [dx, dy, rz, ss, dzz] = SCAT[id], land = back(seg(t, LAND[id], LAND[id] + .62)), fS = t < 22 ? 0 : t < LAND[id] ? scat : 1 - land, drift = scat * (1 - seg(t, LAND[id], LAND[id] + .3));
      el.style.transform = fS || drift ? `translate3d(${(dx * fS + 12 * drift * Math.sin(t * .9 + n)).toFixed(2)}px, ${(dy * fS + 10 * drift * Math.cos(t * .8 + n * 2)).toFixed(2)}px, ${(dzz * Math.max(0, Math.min(1, fS))).toFixed(1)}px) rotate(${(rz * fS + 1.2 * drift * Math.sin(t * .7 + n)).toFixed(3)}deg) scale(${(1 - (1 - ss) * fS).toFixed(4)})` : "none";
      el.style.opacity = lerp(.24, 1, w).toFixed(3);
      const bl = (1 - w) * 5 + Math.max(0, Math.min(1, fS)) * Math.abs(dzz) / 170; el.style.filter = bl > .15 ? `blur(${bl.toFixed(2)}px)${fS > .02 ? ` saturate(${(1 - .35 * Math.min(1, fS)).toFixed(2)})` : ""}` : "none";
      el.querySelector(".ring").style.opacity = t >= LAND[id] + .3 && t < 30 ? (.9 * Math.exp(-(t - LAND[id] - .3) / .35)).toFixed(3) : 0;
      el.style.zIndex = t >= 22 && t < 29.15 ? String(10 + Math.round((t - LAND[id] > 0 ? 20 : 0) + n)) : "auto";
    });
    const sw = $("#sweep"), k1 = seg(t, 29.3, 30.9), k2 = seg(t, 30.9, 31.75), ks = k1 < 1 ? k1 : k2; sw.style.opacity = ks > 0 && ks < 1 ? 1 : 0; sw.style.left = lerp(-420, 1900, inout(ks)) + "px";
    $("#bug").style.opacity = (ease(seg(t, 12.5, 13.1)) * (1 - seg(t, 21.7, 22.1))).toFixed(3); $("#topscrim").style.opacity = (1 - seg(t, 21.7, 22.2)).toFixed(3);
    $("#capscrim").style.opacity = (1 - seg(t, 31.3, 31.8)).toFixed(3);
    $$(".cap").forEach((el) => { const a = +el.dataset.a, b = +el.dataset.b, k = ease(seg(t, a, a + .55)) * (1 - ease(seg(t, b - .3, b))); el.style.opacity = k.toFixed(3); el.style.transform = `translateY(${((1 - ease(seg(t, a, a + .55))) * 26).toFixed(2)}px)`; });
  }
  // ---- 22 to 26: the menu tour
  const tr = $("#tour"), ot = t >= 22.1 && t < 26.05 ? ease(seg(t, 22.1, 22.5)) * (1 - inout(seg(t, 25.5, 26.0))) : 0; tr.style.opacity = ot.toFixed(3);
  if (ot > 0) { $("#twall").style.transform = `scale(${(lerp(.95, 1.015, seg(t, 22.1, 25.5)) - .16 * inout(seg(t, 25.45, 26.0))).toFixed(4)})`;
    $$("#twall .tt").forEach((el, i) => { const inn = ease(seg(t, 22.15 + i * .045, 22.62 + i * .045)), a = 23.0 + i * .2, hl = seg(t, a, a + .07) * (1 - seg(t, a + .2, a + .36));
      el.style.opacity = inn.toFixed(3); el.style.transform = `translateY(${((1 - inn) * 44).toFixed(1)}px) scale(${(1 + .09 * hl).toFixed(4)})`; el.style.zIndex = hl > .15 ? 2 : 1; el.children[1].style.filter = `brightness(${(1.42 + .4 * hl).toFixed(3)}) contrast(1.04) saturate(1.08)`;
      el.lastElementChild.style.opacity = hl.toFixed(3); el.firstElementChild.style.color = hl > .3 ? "var(--z100)" : ""; }); }
  // ---- 34 to 40: the name
  const en = $("#end"), o4 = t >= 33.9 ? 1 : 0; en.style.opacity = o4;
  if (o4) { const lg = $("#lg4"); lg.style.opacity = seg(t, 33.93, 34.06).toFixed(3); lg.style.transform = `scale(${(lerp(1.1, 1, ease(seg(t, 34.0, 34.6))) + .014 * seg(t, 34.6, 40)).toFixed(4)})`;
    shine($("#lg4 .shine"), inout(seg(t, 34.25, 35.6)));
    $$("#end .stm span").forEach((el, i) => { const a = [34.8, 35.85, 37.55][i], k = ease(seg(t, a, a + .4)); el.style.opacity = k.toFixed(3); el.style.transform = `translateY(${((1 - k) * 18).toFixed(2)}px)`; });
    $("#end .rule").style.width = (640 * inout(seg(t, 34.15, 34.7))).toFixed(1) + "px";
    $$("#end .dots i").forEach((el, i) => { const a = [39.0, 39.25, 39.5][i], u = t - a; el.style.opacity = u < 0 ? 0 : (seg(t, a, a + .06) * (.6 + .4 * Math.exp(-u / .3))).toFixed(3); el.style.transform = `scale(${(1 + (u < 0 ? 0 : 1.3 * Math.exp(-u / .16))).toFixed(3)})`; });
    $("#end .fine").style.opacity = ease(seg(t, 36.7, 37.3)).toFixed(3); }
};
window.ready = (async () => {
  await document.fonts.ready; await Promise.all(["600 40px Sora", '600 40px "Geist Mono"', "500 20px Geist"].map((f) => document.fonts.load(f)));
  const img = $("#lg0i"); await img.decode();
  // 0 to 5: the symbol only (left 22% of the lockup), placed where the image will sit before the wordmark resolves
  P0 = sampleLogo(img, 1200, 338, 2.6, 360 + SYM_SHIFT, 371, 262).map((p, i) => { const a = rnd(i + 5) * TAU, dist = 560 + rnd(i + 9) * 980; return { ...p, sx: 960 + Math.cos(a) * dist, sy: 540 + Math.sin(a) * dist * .62, d: rnd(i + 13), sw: (rnd(i + 17) - .3) * 1.9, z: .4 + rnd(i + 21) * .6, h: rnd(i + 25) < .08 ? GOLD : ICE }; });
  // 32 to 34: the whole lockup, starting from where the dashboard was
  P2 = sampleLogo(img, 1000, 282, 3.1, 460, 236).map((p, i) => ({ ...p, sx: 150 + rnd(i + 31) * 1620, sy: 90 + rnd(i + 43) * 860, d: rnd(i + 47), sw: (rnd(i + 53) - .5) * 2.2, z: .3 + rnd(i + 59) * .7, h: rnd(i + 61) < .1 ? GOLD : ICE }));
  // film grain: one tile, moved every frame
  const n = document.createElement("canvas"); n.width = n.height = 512; const nx = n.getContext("2d"), im = nx.createImageData(512, 512); let s = 12345;
  for (let i = 0; i < im.data.length; i += 4) { s = (s * 1664525 + 1013904223) >>> 0; const v = 96 + ((s >>> 24) & 63) + ((s >>> 16) & 63); im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
  nx.putImageData(im, 0, 0); $("#grain").style.backgroundImage = `url(${n.toDataURL()})`;
  window.render(0); return { p0: P0.length, p2: P2.length };
})();
