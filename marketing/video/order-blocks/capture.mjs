// Steps film.html through its timeline in the installed Chrome and writes one JPEG per frame.
//   node capture.mjs <out-dir>               every frame (53.5 s x 30 fps)
//   node capture.mjs <out-dir> 0,5,20.5      stills at those seconds
// The film embeds the real /order-blocks page from the local OneView server. Its two data calls are answered from
// data.json (a snapshot written by build_data.py), and the page's clock is driven frame by frame so motion is smooth.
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
const FPS = 30, DUR = 53.5, T_OPEN = 32.6, ORIGIN = "http://127.0.0.1:8000";
const data = JSON.parse(fs.readFileSync(path.join(here, "data.json"), "utf8"));
const film = fs.readFileSync(path.join(here, "film.html"), "utf8");

const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true,
  args: ["--force-color-profile=srgb", "--font-render-hinting=none", "--hide-scrollbars", "--window-size=1920,1080"] });
const page = await browser.newPage();
await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
const errs = []; page.on("pageerror", (e) => errs.push(String(e))); page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
// inside the demo page only: a clock the film steps by hand, and no minute-by-minute reload
await page.evaluateOnNewDocument(() => {
  if (location.pathname !== "/order-blocks") return;
  try { localStorage.setItem("ob_mode", "pro"); localStorage.setItem("ob_market", "us"); } catch (e) {}
  let now = 0, id = 0; const cbs = new Map();
  window.requestAnimationFrame = (cb) => { cbs.set(++id, cb); return id; };
  window.cancelAnimationFrame = (i) => cbs.delete(i);
  performance.now = () => now;
  window.setInterval = () => 0;
  window.__vt = { step(t) { now = t * 1000; const run = [...cbs.values()]; cbs.clear(); for (const cb of run) { try { cb(now); } catch (e) { console.error(String(e)); } } } };
});
await page.setRequestInterception(true);
page.on("request", (req) => {
  const u = new URL(req.url());
  const json = (o) => req.respond({ status: 200, contentType: "application/json", body: JSON.stringify(o) });
  if (u.origin === ORIGIN && u.pathname === "/__film") return req.respond({ status: 200, contentType: "text/html; charset=utf-8", body: film });
  if (u.origin === ORIGIN && u.pathname === "/api/order-blocks") return json(data.board);
  if (u.origin === ORIGIN && u.pathname.startsWith("/api/order-blocks/")) return json(data.detail);
  req.continue();
});
await page.goto(ORIGIN + "/__film", { waitUntil: "networkidle2" });
await page.evaluate("window.ready");
await page.evaluate((s) => window.setSymbol(s), data.detailSymbol);
await page.waitForFunction('(()=>{try{return document.getElementById("demo").contentWindow.eval("STRANDS.length")>0}catch(e){return false}})()', { timeout: 30000 });
await page.evaluate('document.getElementById("demo").contentWindow.eval("document.fonts.ready")');
await page.evaluate('(async()=>{const W=document.getElementById("demo").contentWindow;for(let i=0;i<40;i++){const im=[...W.document.querySelectorAll(".mlogo img")];if(im.length&&im.every(x=>x.complete))break;await new Promise(r=>setTimeout(r,250));}})()');
console.log("demo ready: strands", await page.evaluate('document.getElementById("demo").contentWindow.eval("STRANDS.length")'), "symbol", data.detailSymbol);

const t0 = Date.now();
const shoot = async (t, file) => { await page.evaluate((x) => window.render(x), t); await page.screenshot({ path: file, type: "jpeg", quality: 93 }); };
if (stills) {
  // walk the whole timeline up to each still so one-off actions (count-up, open, close) have happened
  let at = 0;
  for (const s of stills) { for (; at < s; at += 1 / FPS) { await page.evaluate((x) => window.render(x), at); if (Math.abs(at - T_OPEN) < 0.02) await new Promise((r) => setTimeout(r, 500)); }
    await shoot(s, path.join(out, `still-${s.toFixed(2).padStart(5, "0")}.jpg`)); }
} else {
  const n = Math.round(FPS * DUR);
  for (let i = 0; i < n; i++) {
    const t = i / FPS;
    await shoot(t, path.join(out, `f${String(i).padStart(5, "0")}.jpg`));
    if (Math.abs(t - T_OPEN) < 0.02) await new Promise((r) => setTimeout(r, 500));   // let the detail sheet's data arrive
    if (i % 150 === 0) console.log(i, n, ((Date.now() - t0) / 1000).toFixed(1) + "s");
  }
}
console.log("done", ((Date.now() - t0) / 1000).toFixed(1) + "s", "errors:", errs.slice(0, 6));
await browser.close();
