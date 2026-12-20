"""Reads output/report.json and output/gamma.json and writes data.js and assets.js for film.html.
Every figure the film shows comes from here: nothing is typed in by hand.
Run from the repo root:  .venv/bin/python marketing/video/film/build_data.py"""
import json, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[3]
r = json.loads((ROOT / "output" / "report.json").read_text())
try:
    g = json.loads((ROOT / "output" / "gamma.json").read_text())
except Exception:
    g = {}

def clamp01(x): return max(0.0, min(1.0, x))
def score_on(x, lo, hi): return round(clamp01((x - lo) / (hi - lo)) * 100)
def jround(x): return int(x + 0.5)                      # Math.round for the positive numbers used here

idx = {i["symbol"]: i for i in r["indices"]}
macro = {m["symbol"]: m for m in r["macro"]}
spy = idx["SPY"]; t = spy["technicals"]; pa = spy["price_action"]

# the chart: 63 trading days back from the last bar, the last point is the report's latest price
bars = [(b["t"], b["c"]) for b in spy["ohlc"] if b.get("c") is not None]
closes = [c for _, c in bars]
sma = [None if i < 49 else sum(closes[i - 49:i + 1]) / 50 for i in range(len(closes))]
start = max(0, len(bars) - 64)
series = [{"t": bars[i][0], "c": round(bars[i][1], 2), "a": None if sma[i] is None else round(sma[i], 2)} for i in range(start, len(bars))]
if abs(spy["last"] / closes[-1] - 1) > 0.00005:
    series.append({"t": r["session_date"], "c": round(spy["last"], 2), "a": series[-1]["a"], "live": True})

# mood: the same seven-input average the Overview shows (inputs that need a signed-in feed are left out, as on the public page)
gauges = {x["key"]: x for x in r["flows"]["gauges"]}
above = sum(1 for k in ("above_sma20", "above_sma50", "above_sma200") if t.get(k) is True)
vix = macro["^VIX"]["last"]
ap = [gauges[k]["chg_1m"] for k in ("credit", "size", "offense") if gauges.get(k) and gauges[k].get("chg_1m") is not None]
tp = ((r.get("regime") or {}).get("tone") or {}).get("probabilities") or {}
ins = [
    ["Trend", jround(above / 3 * 100), f"{above} of 3"],
    ["Momentum", score_on(t["rsi14"], 30, 70), f"RSI {t['rsi14']:.0f}"],
    ["Fear gauge", score_on(vix, 30, 12), f"VIX {vix:.1f}"],
    ["Breadth", score_on(gauges["breadth"]["chg_1m"], -5, 5), f"{gauges['breadth']['chg_1m']:+.1f}%"],
    ["Risk appetite", score_on(sum(ap) / len(ap), -5, 5), f"{sum(ap) / len(ap):+.1f}%"],
]
if tp:
    ins.append(["Model read", jround(50 + 50 * ((tp.get("risk_on") or 0) - (tp.get("risk_off") or 0))), (r["regime"]["tone"]["choice"] or "").replace("_", " ").capitalize()])
score = jround(sum(x[1] for x in ins) / len(ins))
zones = [[0, 25, "Fear"], [25, 45, "Nervous"], [45, 56, "Neutral"], [56, 76, "Confident"], [76, 101, "FOMO"]]
word = next(z[2] for z in zones if z[0] <= score < z[1])

# swings: the options map and the VIX, combined the way the Overview combines them
prods = g.get("products") or []
zone = lambda p: "calm" if (p.get("above_flip") is True or (p.get("above_flip") is None and p.get("regime") == "positive")) else "jumpy"
calm = sum(1 for p in prods if zone(p) == "calm")
from_map = None if not prods else ("calm" if calm == len(prods) else "jumpy" if calm == 0 else "mixed")
from_vix = "calm" if vix < 20 else "mixed" if vix < 28 else "jumpy"
if "jumpy" in (from_map, from_vix): swing = "mixed" if "calm" in (from_map, from_vix) else "jumpy"
elif "mixed" in (from_map, from_vix): swing = "mixed"
else: swing = from_map or from_vix

# market map: the biggest tracked companies by market value, coloured by the day's move
names = [{"t": k, "v": v["market_cap"], "c": v["chg_pct"], "n": v.get("name") or ""} for k, v in r["lite"].items()
         if v.get("kind") == "Stock" and v.get("market_cap") and v.get("chg_pct") is not None]
names.sort(key=lambda x: -x["v"]); top = names[:28]

VITALS = [["^VIX", "Fear gauge", 2], ["^TNX", "10-yr yield", 3], ["DX-Y.NYB", "US dollar", 2], ["CL=F", "Oil", 2], ["GC=F", "Gold", 2], ["BTC-USD", "Bitcoin", 2]]
vitals = []
for sym, label, nd in VITALS:
    m = macro.get(sym)
    if not m: continue
    sp = [x for x in (m.get("spark") or []) if x is not None]
    vitals.append({"label": label, "last": m["last"], "chg": m["change_pct"], "nd": nd, "spark": sp[::2] if len(sp) > 60 else sp})

SECT = ["Semis", "Tech", "Materials", "Energy", "Staples", "Financials", "Comm", "Cons Disc", "Industrials", "Health", "Utilities", "Real Estate"]
sectors = sorted([{"label": s["label"], "v": s["chg_1d"]} for s in r["flows"]["sectors"] if s["label"] in SECT and s.get("chg_1d") is not None], key=lambda x: -x["v"])

# the tape wall in the opening: real tickers and their real day moves, no invented symbols
tape = [{"t": k, "p": v.get("last_price"), "c": v["chg_pct"]} for k, v in r["lite"].items() if v.get("chg_pct") is not None and v.get("last_price")]
tape.sort(key=lambda x: -abs(x["c"])); tape = tape[:90]
lines = [[b["c"] for b in i["ohlc"][-90:]] for i in r["indices"]] + [[x for x in (m.get("spark") or []) if x is not None] for m in r["macro"][4:10]]

b = r["flows"]["breadth"]
data = {
    "asOf": r["generated_at"][:16], "tracked": len(r["lite"]),
    "idx": [{"s": s, "l": l, "last": idx[s]["last"], "chg": idx[s]["chg_pct"]} for s, l in (("SPY", "S&P 500"), ("QQQ", "Nasdaq 100"), ("DIA", "Dow 30"), ("IWM", "Small caps")) if s in idx],
    "spy": {"last": spy["last"], "chg": spy["chg_pct"], "offHi": round(abs(t["pct_from_hi52"]), 1), "above": above, "atr": round(t["atr14"], 2), "atrPct": round(t["atr_pct"], 1),
            "floor": pa.get("nearest_support"), "ceiling": pa.get("nearest_resistance"), "lo52": round(t["lo52"], 2), "hi52": round(t["hi52"], 2), "pos52": round(t["range_pos_52w"], 3),
            "ret": [["1 week", round(t["ret_5d"], 1)], ["1 month", round(t["ret_1m"], 1)], ["3 months", round(t["ret_3m"], 1)], ["6 months", round(t["ret_6m"], 1)], ["1 year", round(t["ret_12m"], 1)]]},
    "series": series, "mood": {"score": score, "word": word, "ins": ins}, "swing": {"k": swing, "vix": vix, "prods": [[p["key"], zone(p)] for p in prods]},
    "vitals": vitals, "map": top, "mapSum": sum(x["v"] for x in top), "mapUps": sum(1 for x in top if x["c"] > 0),
    "breadth": b, "sectors": sectors, "tape": tape, "lines": lines,
    # real daily candles for the fly-through: the last 60 sessions of each index
    "ohlc": {i["symbol"]: [[round(x["o"], 2), round(x["h"], 2), round(x["l"], 2), round(x["c"], 2)] for x in i["ohlc"][-60:]] for i in r["indices"]},
}
out = pathlib.Path(__file__).with_name("data.js")
out.write_text("// built by build_data.py from output/report.json (" + r["generated_at"][:16] + " ET). Do not edit by hand.\nwindow.OV = " + json.dumps(data, separators=(",", ":")) + ";\n")
print("data.js", out.stat().st_size, "bytes | SPY", spy["last"], spy["chg_pct"], "| mood", score, word, "| swings", swing, "| floor", pa.get("nearest_support"), "ceiling", pa.get("nearest_resistance"), "| map", len(top), "| tracked", len(r["lite"]), "| breadth", b["adv"], b["dec"], b["n"])

# the exact logo and symbol as data URIs, so the film can read their pixels (a file:// image would taint the canvas)
import base64
brand = ROOT / "market_update" / "static" / "brand"
uri = lambda n: "data:image/png;base64," + base64.b64encode((brand / n).read_bytes()).decode()
pathlib.Path(__file__).with_name("assets.js").write_text("// built by build_data.py: the brand files, unchanged.\nwindow.OVA = " + json.dumps({"logo": uri("oneview-logo.png"), "symbol": uri("oneview-symbol.png")}) + ";\n")
print("assets.js written")
