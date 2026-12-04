"""Intraday observations for the OneView Day Trader Zone, not trade signals."""
from __future__ import annotations

from datetime import datetime
from functools import lru_cache
from math import isfinite
import time
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
PERIODS = {"5": 300, "15": 900}

def clock(t):
    d = datetime.fromtimestamp(t, ET)
    return d.date().isoformat(), d.hour * 60 + d.minute

def scenarios(levels, close):
    prices = {row["name"]: row["price"] for row in levels if row["price"] is not None}
    def bracket(names):
        refs = [(name, prices[name]) for name in names if name in prices]
        lows = sorted(((name, v) for name, v in refs if v < close), key=lambda x: -x[1])
        highs = sorted(((name, v) for name, v in refs if v > close), key=lambda x: x[1])
        def scenario(side, candidates):
            if not candidates:
                return {"side": side}
            name, level = candidates[0]
            target = next((price for _, price in candidates[1:] if price != level), None)
            return {"side": side, "name": name, "trigger": level, "target": target}
        return [scenario("up", highs), scenario("down", lows)]
    main = ("Prior session high", "Prior session low", "Opening range high", "Opening range low", "Session open")
    return {"1h": bracket(("Last swing high", "Last swing low") + main), "4h": bracket(main)}

def analyze(bars, tf, now):
    """Accept OHLCV bars stamped at their start. Never read an unfinished bar."""
    step = PERIODS[tf]
    today = clock(now)[0]
    sessions = {}
    for b in sorted({x["t"]: x for x in bars}.values(), key=lambda x: x["t"]):
        day, minute = clock(b["t"])
        if (b["t"] + step <= now and 570 <= minute < 960
                and (minute - 570) * 60 % step == 0 and datetime.fromtimestamp(b["t"], ET).weekday() < 5):
            sessions.setdefault(day, []).append(b)
    dates = sorted(sessions)
    if not dates:
        return {"status": "no_data"}
    day = dates[-1]
    rows = sessions[day]
    prev = sessions[dates[-2]] if len(dates) > 1 else []
    length = 900 // step
    starts_at_open = clock(rows[0]["t"])[1] == 570
    contiguous = starts_at_open and all(b["t"] - a["t"] == step for a, b in zip(rows, rows[1:]))
    opening = rows[:length]
    opening_ok = len(opening) == length and clock(opening[0]["t"])[1] == 570 and opening[-1]["t"] - opening[0]["t"] == 900 - step
    levels = [
        {"name": "Session open", "price": rows[0]["o"] if starts_at_open else None},
        {"name": "Opening range high", "price": max(x["h"] for x in opening) if opening_ok else None},
        {"name": "Opening range low", "price": min(x["l"] for x in opening) if opening_ok else None},
        {"name": "Prior session high", "price": max(x["h"] for x in prev) if prev else None},
        {"name": "Prior session low", "price": min(x["l"] for x in prev) if prev else None},
    ]
    highs, lows, events, vwap = [], [], [], []
    all_volumes = all(b['v'] is not None for b in rows)
    vol = pv = 0.0
    for i, b in enumerate(rows):
        if contiguous and all_volumes:
            vol += b["v"]
            pv += (b["h"] + b["l"] + b["c"]) / 3 * b["v"]
            if vol > 0:
                vwap.append({"time": b["t"], "value": pv / vol})
        if i and b["t"] - rows[i - 1]["t"] == step:
            for swings, is_high in ((highs, True), (lows, False)):
                if not swings:
                    continue
                s = swings[-1]["price"]
                a = rows[i - 1]["c"]
                kind = None
                if is_high and a <= s:
                    if b["c"] > s:
                        kind = "Closed above swing high"
                    elif b["h"] > s:
                        kind = "Wicked above swing high, closed back inside"
                if not is_high and a >= s:
                    if b["c"] < s:
                        kind = "Closed below swing low"
                    elif b["l"] < s:
                        kind = "Wicked below swing low, closed back inside"
                if kind:
                    events.append({"label": kind, "level": s, "t": b["t"] + step})
        if i < 4 or rows[i]["t"] - rows[i - 4]["t"] != 4 * step:
            continue
        p = rows[i - 2]
        others = rows[i - 4:i - 2] + rows[i - 1:i + 1]
        for k, swings, hi in (("h", highs, True), ("l", lows, False)):
            v = p[k]
            if not all(v > x[k] if hi else v < x[k] for x in others):
                continue
            last = swings[-1]["price"] if swings else None
            label = ("H" if hi else "L") if last is None else ("H" if v > last else "L" if v < last else "E") + ("H" if hi else "L")
            swings.append({"t": p["t"], "price": v, "label": label, "high": hi})
    labels = (highs[-1]["label"], lows[-1]["label"]) if highs and lows else ()
    structure = ("Uptrend" if labels == ("HH", "HL") else "Downtrend" if labels == ("LH", "LL")
                 else "Mixed / range" if len(highs) >= 2 and len(lows) >= 2 else "Not enough swings yet")
    levels.extend([
        {"name": "Last swing high", "price": highs[-1]["price"] if highs else None},
        {"name": "Last swing low", "price": lows[-1]["price"] if lows else None},
    ])
    end = rows[-1]["t"] + step
    close = rows[-1]["c"]
    vw = vwap[-1]["value"] if vwap else None
    ref_vol = []
    if contiguous and all_volumes and vol > 0:
        clocks = [clock(b["t"])[1] for b in rows]
        for date in dates[:-1]:
            sample = [b for b in sessions[date] if clock(b["t"])[1] <= clocks[-1]]
            if [clock(b["t"])[1] for b in sample] == clocks and all(b["v"] is not None for b in sample):
                total = sum(b["v"] for b in sample)
                if total > 0:
                    ref_vol.append(total)
    rvol = vol / (sum(ref_vol) / len(ref_vol)) if len(ref_vol) >= 3 else None
    lagging = day == today and clock(now)[1] < 960 and now - end >= 2 * step
    coverage = "Historical" if day != today else "Reduced" if lagging or not contiguous or not all_volumes else "Complete bars"
    bias = ("Up" if structure == "Uptrend" and vw is not None and close > vw else
            "Down" if structure == "Downtrend" and vw is not None and close < vw else "Neutral")
    counter = ("Two matching swing pairs are not yet available." if min(len(highs),len(lows)) < 2 else
               "VWAP unavailable." if vw is None else
               "VWAP contradicts the direction of the swings." if structure in ("Uptrend", "Downtrend") and bias == "Neutral" else
               "A close through a confirmed swing can invalidate the current structure.")
    gap = ("Open or candles missing." if not contiguous else
           "Volume values missing." if not all_volumes else
           "This is an earlier session." if day != today else
           "Bar timestamps stopped advancing." if lagging else
           "No synchronized tape, options, cross-asset or event inputs.")
    return {"status": "ok", "bars": rows, "session": day, "bar_end": end,
            "earlier_session": day != today, "lagging": lagging,
            "structure": structure, "levels": levels, "vwap": vwap,
            "markers": sorted(highs + lows, key=lambda x: x["t"]),
            "events": events[-4:], "scenarios": scenarios(levels, close), "bias": bias, "coverage": coverage,
            "counter": counter, "coverage_gap": gap, "rvol": rvol, "rvol_sessions": len(ref_vol),
            "minutes_remaining": max(0, 960 - clock(now)[1]) if day == today and 570 <= clock(now)[1] < 960 else 0}

@lru_cache(maxsize=128)
def _cached_bars(sym, tf, bucket):
    from . import fetch
    df = fetch.frame_for(fetch.download([sym], period="5d", interval=f"{tf}m", prepost=False, threads=False, timeout=8), sym)
    if df is None or df.index.tz is None:
        return []
    fields = ["Open", "High", "Low", "Close", "Volume"]
    rows = []
    for stamp, row in zip(df.index, df[fields].itertuples(index=False, name=None)):
        o, h, l, c, v = map(float, row)
        if not all(isfinite(x) and x > 0 for x in (o, h, l, c)) or l > min(o, c) or h < max(o, c):
            continue
        rows.append(dict(t=int(stamp.timestamp()), o=o, h=h, l=l, c=c, v=v if isfinite(v) and v >= 0 else None))
    return rows

def read(symbol, tf):
    now = time.time()
    data = analyze(_cached_bars(symbol, tf, int(now // 90)), tf, now)
    return {**data, "symbol": symbol, "tf": tf, "source": "Yahoo Finance"}
