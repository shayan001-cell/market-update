"""Steps film.html through its timeline and writes one JPEG per frame at 2x (3840x2160).
  python capture.py <out-dir>                 every frame (40 s x 24 fps = 960)
  python capture.py <out-dir> 1,4,8.5         stills at those seconds
  python capture.py <out-dir> all 1           every frame at 1x (1920x1080), for a quick check
  python capture.py <out-dir> all 2 480 960   only frames 480 to 959 (to capture in parts or redo a section)
Needs Playwright with Chromium."""
import sys, pathlib, time
from playwright.sync_api import sync_playwright

here = pathlib.Path(__file__).resolve().parent
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
stills = [float(x) for x in sys.argv[2].split(",")] if len(sys.argv) > 2 and sys.argv[2] != "all" else None
scale = float(sys.argv[3]) if len(sys.argv) > 3 else 2
FPS, DUR = 24, 40.0
lo = int(sys.argv[4]) if len(sys.argv) > 4 else 0; hi = int(sys.argv[5]) if len(sys.argv) > 5 else int(round(FPS * DUR))
with sync_playwright() as p:
    b = p.chromium.launch(args=["--force-color-profile=srgb", "--font-render-hinting=none"])
    pg = b.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=scale)
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto(here.joinpath("film.html").as_uri()); pg.wait_for_function("window.ready !== undefined"); print("ready:", pg.evaluate("window.ready")); time.sleep(0.6)
    print("fonts:", pg.evaluate("[...document.fonts].filter(f => f.status === 'loaded').map(f => f.family + ' ' + f.weight).join(', ')")[:300])
    t0 = time.time()
    if stills:
        for t in stills:
            pg.evaluate(f"window.render({t})"); pg.screenshot(path=str(out / f"still-{t:05.2f}.jpg"), type="jpeg", quality=88)
    else:
        n = hi
        for i in range(lo, hi):
            pg.evaluate(f"window.render({i / FPS})"); pg.screenshot(path=str(out / f"f{i:05d}.jpg"), type="jpeg", quality=92)
            if i % 96 == 0: print(i, n, round(time.time() - t0, 1), flush=True)
    print("done", round(time.time() - t0, 1), "s", "errors:", errs[:6]); b.close()
