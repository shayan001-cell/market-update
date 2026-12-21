// Steps film.html through its timeline in the installed Chrome and writes one JPEG per frame.
//   node capture.mjs <out-dir>               every frame (timeline.json says how long)
//   node capture.mjs <out-dir> 0,8,20.5      stills at those seconds
// The film shows the real crypto page inside the real OneView shell, with live market data:
//   - the crypto page and its live feed come from the local dev runner:  .venv/bin/python -m market_update.flux   (127.0.0.1:8771, no sign-in)
//   - the OneView shell comes from a local signed-out preview of the app, given as APP_PREVIEW (default http://127.0.0.1:8767/dayA/),
//     served here under the same address as the crypto page so the film can scroll and point inside it.
// The crypto page's animation clock is stepped frame by frame so the moving lines run at their real speed. Its data is live, and a
// frame takes longer than 1/30 s to capture, so prices and the order book change faster in the film than they do on screen.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const require = createRequire(path.join(root, "tools/whatsapp/package.json"));
const puppeteer = require("puppeteer-core");

const out = process.argv[2]; if (!out) { console.error("usage: node capture.mjs <out-dir> [stills]"); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
const stills = process.argv[3] ? process.argv[3].split(",").map(Number) : null;
const FPS = 30, ORIGIN = "http://127.0.0.1:8771", PREVIEW = new URL(process.env.APP_PREVIEW || "http://127.0.0.1:8767/dayA/");
const TL = JSON.parse(fs.readFileSync(path.join(here, "timeline.json"), "utf8"));
const film = fs.readFileSync(path.join(here, "film.html"), "utf8").replaceAll("/dayA/", PREVIEW.pathname);

const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true,
  args: ["--force-color-profile=srgb", "--font-render-hinting=none", "--hide-scrollbars", "--window-size=1920,1080"] });
const page = await browser.newPage();
await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
const errs = []; page.on("pageerror", (e) => errs.push(String(e))); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
await page.evaluateOnNewDocument((previewPath) => {
  const css = (t) => addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = t; document.head.appendChild(s); });
  if (location.pathname.startsWith(previewPath)) css("#gate{display:none!important}*{animation-play-state:paused!important}");   // signed-out preview: no landing screen, header ticker held still
  if (location.pathname !== "/crypto-flux") return;
  // the crypto page: animation frames run by themselves until the film takes over, then once per film frame
  let now = 0, id = 0, auto = true, base = null; const cbs = new Map(), real = performance.now.bind(performance);
  const run = () => { const r = [...cbs.values()]; cbs.clear(); for (const cb of r) { try { cb(now); } catch (e) { console.error(String(e)); } } };
  window.requestAnimationFrame = (cb) => { cbs.set(++id, cb); return id; };
  window.cancelAnimationFrame = (i) => cbs.delete(i);
  setInterval(() => { if (auto) { now = real(); run(); } }, 33);
  window.__vt = { step(t) { auto = false; if (base == null) base = now - t * 1000; now = base + t * 1000; run(); } };
}, PREVIEW.pathname);
await page.setRequestInterception(true);
page.on("request", async (req) => {
  const u = new URL(req.url());
  try {
    if (u.origin === ORIGIN && u.pathname === "/__film") return req.respond({ status: 200, contentType: "text/html; charset=utf-8", body: film });
    if (u.origin === ORIGIN && u.pathname.startsWith("/static/brand/")) return req.respond({ status: 200, contentType: "image/png", body: fs.readFileSync(path.join(root, "market_update", u.pathname)) });
    if (u.origin === ORIGIN && u.pathname.startsWith(PREVIEW.pathname)) { const r = await fetch(PREVIEW.origin + u.pathname + u.search); return req.respond({ status: r.status, contentType: r.headers.get("content-type") || "text/plain", body: Buffer.from(await r.arrayBuffer()) }); }
    req.continue();
  } catch (e) { try { req.abort(); } catch (e2) {} }
});
await page.goto(ORIGIN + "/__film", { waitUntil: "domcontentloaded" });
await page.evaluate("window.ready");
await page.waitForFunction("window.demoReady()", { timeout: 60000, polling: 500 });
await new Promise((r) => setTimeout(r, 6000));                       // logos, candles and the first analysis settle
await page.evaluate((tl) => window.setTimeline(tl), TL);
console.log("ready; film length", TL.dur, "s");

const t0 = Date.now();
const shoot = async (t, file) => { await page.evaluate((x) => window.render(x), t); await page.screenshot({ path: file, type: "jpeg", quality: 93 }); };
if (stills) {
  let at = 0;                                                        // walk the timeline so one-off actions have happened
  for (const s of stills) { for (; at < s; at += 1 / FPS) await page.evaluate((x) => window.render(x), at);
    await shoot(s, path.join(out, `still-${s.toFixed(2).padStart(5, "0")}.jpg`)); }
} else {
  const n = Math.round(FPS * TL.dur);
  for (let i = 0; i < n; i++) { await shoot(i / FPS, path.join(out, `f${String(i).padStart(5, "0")}.jpg`)); if (i % 150 === 0) console.log(i, n, ((Date.now() - t0) / 1000).toFixed(1) + "s"); }
}
console.log("done", ((Date.now() - t0) / 1000).toFixed(1) + "s", "errors:", [...new Set(errs)].slice(0, 6));
await browser.close();
