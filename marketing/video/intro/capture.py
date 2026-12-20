"""Steps intro.html through its timeline and writes one JPEG per frame.
  python capture.py <out-dir>                 every frame (40 s x 30 fps = 1200)
  python capture.py <out-dir> 1,4,8.5         stills at those seconds
Needs Playwright with Chromium."""
import sys, pathlib, time
from playwright.sync_api import sync_playwright

here = pathlib.Path(__file__).resolve().parent
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
stills = [float(x) for x in sys.argv[2].split(",")] if len(sys.argv) > 2 else None
FPS, DUR = 30, 40.0
with sync_playwright() as p:
    b = p.chromium.launch(args=["--force-color-profile=srgb", "--font-render-hinting=none"])
    pg = b.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto(here.joinpath("intro.html").as_uri()); pg.wait_for_function("window.ready !== undefined"); pg.evaluate("window.ready"); time.sleep(0.6)
    print("fonts:", pg.evaluate("[...document.fonts].filter(f => f.status === 'loaded').map(f => f.family + ' ' + f.weight).join(', ')")[:300])
    t0 = time.time()
    if stills:
        for t in stills:
            pg.evaluate(f"window.render({t})"); pg.screenshot(path=str(out / f"still-{t:05.2f}.jpg"), type="jpeg", quality=90)
    else:
        n = int(round(FPS * DUR))
        for i in range(n):
            pg.evaluate(f"window.render({i / FPS})"); pg.screenshot(path=str(out / f"f{i:05d}.jpg"), type="jpeg", quality=95)
            if i % 150 == 0: print(i, n, round(time.time() - t0, 1), flush=True)
    print("done", round(time.time() - t0, 1), "s", "errors:", errs[:6]); b.close()
