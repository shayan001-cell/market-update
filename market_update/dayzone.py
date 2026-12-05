"""Day Trader Zone: one read of a US stock, ETF or index future for 30-minute, 1-hour and 4-hour trades.

Everything here is arithmetic on Yahoo 5-minute bars (about 60 days back): no model calls, no orders, no advice.
One download per name gives every part of the page:

  - the session so far: open, high, low, VWAP with its bands, opening range, pre-market range, gap, how much of a
    normal day's range is used, volume against the same time on earlier days
  - four charts of the same name (30 minutes, 1 hour, 4 hours, day) and which way each one leans
  - the levels price has to deal with: this session, the prior session, last week, pivots, the busiest prices
    (volume profile) and, for the index products, the option levels from gamma.py
  - how far the name usually travels in 30 minutes, 1 hour and 4 hours from this time of day, measured on its own
    earlier sessions
  - a plain checklist per trade length that only says what lines up and what does not

Bars are stamped at their start, in New York time. Regular session only (09:30 to 16:00) for every calculation;
pre-market bars are used for the pre-market range alone. Exchange holidays and half days are not modelled.
"""
from __future__ import annotations

import math
import re
import threading
import time
from datetime import date, datetime, timedelta
from statistics import median
from typing import Any

from . import fetch
from .config import ET

OPEN, CLOSE = 570, 960                       # minutes after midnight, New York
HORIZONS = (30, 60, 240)
ALIAS = {"ES": "ES=F", "NQ": "NQ=F"}         # index futures as Yahoo names them
OPTION_KEY = {"SPY": "SPY", "ES": "ES", "NQ": "NQ", "QQQ": "NQ"}   # gamma.py product that carries the option levels
SYMBOL = re.compile(r"[A-Z][A-Z0-9.]{0,9}(?:-[AB])?")
# trade length -> the three charts to read, biggest first
PLAN = {30: {"big": "60", "trade": "30", "time": "5"},
        60: {"big": "240", "trade": "60", "time": "15"},
        240: {"big": "D", "trade": "240", "time": "60"}}
TF_NAME = {"5": "5-minute", "15": "15-minute", "30": "30-minute", "60": "1-hour", "240": "4-hour", "D": "daily"}
H_NAME = {30: "30 minutes", 60: "1 hour", 240: "4 hours"}
SECTORS = [("XLK", "Technology"), ("XLF", "Financials"), ("XLV", "Health care"), ("XLY", "Consumer discretionary"),
           ("XLC", "Communication"), ("XLI", "Industrials"), ("XLP", "Consumer staples"), ("XLE", "Energy"),
           ("XLU", "Utilities"), ("XLRE", "Real estate"), ("XLB", "Materials")]
INDEXES = [("SPY", "S&P 500"), ("QQQ", "Nasdaq 100"), ("IWM", "Small caps"), ("DIA", "Dow 30")]

# bar layout: [t, open, high, low, close, volume, minute_of_day]
T, O, Hi, Lo, C, V, M = range(7)


# ---------------------------------------------------------------------------
# small maths
# ---------------------------------------------------------------------------
def _ema(xs: list[float], n: int) -> list[float]:
    k = 2 / (n + 1)
    out = [xs[0]]
    for x in xs[1:]:
        out.append(out[-1] + k * (x - out[-1]))
    return out


def _rsi(xs: list[float], n: int = 14) -> float | None:
    if len(xs) <= n:
        return None
    gain = loss = 0.0
    for a, b in zip(xs[:n], xs[1:n + 1]):
        d = b - a
        gain += max(d, 0)
        loss += max(-d, 0)
    gain /= n
    loss /= n
    for a, b in zip(xs[n:], xs[n + 1:]):
        d = b - a
        gain = (gain * (n - 1) + max(d, 0)) / n
        loss = (loss * (n - 1) + max(-d, 0)) / n
    return 100.0 if loss == 0 else 100 - 100 / (1 + gain / loss)


def _atr(bars: list[list], n: int = 14) -> float | None:
    if len(bars) <= n:
        return None
    trs = [max(b[Hi] - b[Lo], abs(b[Hi] - a[C]), abs(b[Lo] - a[C])) for a, b in zip(bars, bars[1:])]
    v = sum(trs[:n]) / n
    for x in trs[n:]:
        v = (v * (n - 1) + x) / n
    return v


def _pctl(xs: list[float], q: float) -> float:
    s = sorted(xs)
    i = q * (len(s) - 1)
    lo = int(math.floor(i))
    hi = min(len(s) - 1, lo + 1)
    return s[lo] + (s[hi] - s[lo]) * (i - lo)


def _nice(x: float) -> float:
    """Round a step up to 1, 2 or 5 times a power of ten (never under a cent)."""
    if x <= 0:
        return 0.01
    k = 10 ** math.floor(math.log10(x))
    f = x / k
    return max(0.01, (1 if f <= 1 else 2 if f <= 2 else 5 if f <= 5 else 10) * k)


def _r(x: float | None, nd: int = 2) -> float | None:
    return None if x is None or not math.isfinite(x) else round(x, nd)


def _px(x: float | None) -> float | None:
    return None if x is None or not math.isfinite(x) else round(x, 3 if x < 10 else 2)


def _money(x: float) -> str:
    return f"{x:,.3f}" if x < 10 else f"{x:,.2f}"


# ---------------------------------------------------------------------------
# bars
# ---------------------------------------------------------------------------
def _download(sym: str) -> dict[str, dict[str, list]]:
    """day -> {"rth": [...], "pre": [...]} of 5-minute bars. Raises on a failed download."""
    ysym = ALIAS.get(sym, sym)
    future = ysym.endswith("=F")
    df = fetch.frame_for(fetch.download([ysym], period="60d", interval="5m", prepost=True, threads=False, timeout=12), ysym)
    if df is None or df.index.tz is None:
        return {}
    idx = df.index.tz_convert(ET)
    cols = [df[k].to_numpy(dtype=float) for k in ("Open", "High", "Low", "Close", "Volume")]
    days: dict[str, dict[str, dict[int, list]]] = {}
    for i, stamp in enumerate(idx):
        o, h, l, c, v = (float(col[i]) for col in cols)
        if not all(math.isfinite(x) and x > 0 for x in (o, h, l, c)) or l > min(o, c) + 1e-9 or h < max(o, c) - 1e-9:
            continue
        m = (stamp.hour * 60 + stamp.minute) // 5 * 5
        d = stamp.date()
        if OPEN <= m < CLOSE:
            part = "rth"
        elif future and m >= 1080:               # the evening session belongs to the next trading day
            part, d = "pre", d + timedelta(days=1)
        elif (future and m < OPEN) or (not future and 240 <= m < OPEN):
            part = "pre"
        else:
            continue
        if d.weekday() >= 5:
            continue
        t = int(stamp.timestamp()) // 300 * 300
        slot = days.setdefault(d.isoformat(), {"rth": {}, "pre": {}})[part]
        vol = v if math.isfinite(v) and v >= 0 else 0.0
        key = t
        if key in slot:                          # Yahoo sometimes repeats the forming bar: fold the two together
            b = slot[key]
            b[Hi], b[Lo], b[C], b[V] = max(b[Hi], h), min(b[Lo], l), c, max(b[V], vol)
        else:
            slot[key] = [t, o, h, l, c, vol, m]
    return {d: {part: [slot[k] for k in sorted(slot)] for part, slot in parts.items()} for d, parts in sorted(days.items())}


def _agg(bars: list[list], step: int) -> list[list]:
    """5-minute bars of one session -> bars of `step` minutes, counted from the open."""
    out: list[list] = []
    last = None
    for b in bars:
        slot = (b[M] - OPEN) // step
        if out and last == slot:
            a = out[-1]
            a[Hi], a[Lo], a[C], a[V] = max(a[Hi], b[Hi]), min(a[Lo], b[Lo]), b[C], a[V] + b[V]
        else:
            out.append([b[T], b[O], b[Hi], b[Lo], b[C], b[V], OPEN + slot * step])
            last = slot
    return out


def _series(sessions: dict[str, dict[str, list]], days: list[str], tf: str) -> list[list]:
    out: list[list] = []
    for d in days:
        bars = sessions[d]["rth"]
        if not bars:
            continue
        if tf == "D":
            out.append([bars[0][T], bars[0][O], max(b[Hi] for b in bars), min(b[Lo] for b in bars), bars[-1][C], sum(b[V] for b in bars), OPEN])
        else:
            out.extend(_agg(bars, int(tf)))
    return out


def _price_at(by: dict[int, list], m: int) -> float | None:
    """The price at minute m of a session: the open at 09:30, otherwise the close of the bar that ends there."""
    if m <= OPEN:
        b = by.get(OPEN)
        return b[O] if b else None
    b = by.get(m - 5)
    return b[C] if b else None


# ---------------------------------------------------------------------------
# the parts of the read
# ---------------------------------------------------------------------------
def _tf_read(bars: list[list], tf: str) -> dict[str, Any]:
    closes = [b[C] for b in bars]
    if len(closes) < 26:
        return {"tf": tf, "name": TF_NAME[tf], "trend": "none"}
    e = _ema(closes, 20)
    atr = _atr(bars, 14)
    slope = e[-1] - e[-4]
    last = closes[-1]
    flat = atr is not None and abs(slope) < 0.1 * atr
    trend = "side" if flat else "up" if last > e[-1] and slope > 0 else "down" if last < e[-1] and slope < 0 else "side"
    return {"tf": tf, "name": TF_NAME[tf], "trend": trend, "avg": _px(e[-1]), "dist_pct": _r((last / e[-1] - 1) * 100),
            "rsi": _r(_rsi(closes), 0), "atr": _px(atr), "stretch": _r((last - e[-1]) / atr, 1) if atr else None}


def _profile(bars: list[list]) -> dict[str, Any] | None:
    """Volume by price for one session. Each bar's volume is spread evenly across its own high-to-low range."""
    lo, hi = min(b[Lo] for b in bars), max(b[Hi] for b in bars)
    total = sum(b[V] for b in bars)
    if hi <= lo or total <= 0:
        return None
    step = _nice((hi - lo) / 36)
    base = math.floor(lo / step) * step
    n = int((hi - base) / step) + 1
    vols = [0.0] * n
    for b in bars:
        if b[V] <= 0:
            continue
        i0 = max(0, min(n - 1, int((b[Lo] - base) / step)))
        i1 = max(0, min(n - 1, int((b[Hi] - base) / step)))
        share = b[V] / (i1 - i0 + 1)
        for i in range(i0, i1 + 1):
            vols[i] += share
    poc = max(range(n), key=lambda i: vols[i])
    a = z = poc
    acc = vols[poc]
    while acc < 0.7 * total and (a > 0 or z < n - 1):   # grow the busiest 70% outward from the busiest price
        up = vols[z + 1] if z < n - 1 else -1.0
        dn = vols[a - 1] if a > 0 else -1.0
        if up >= dn:
            z += 1
            acc += up
        else:
            a -= 1
            acc += dn
    return {"step": step, "bins": [[_px(base + i * step), int(vols[i])] for i in range(n)],
            "poc": _px(base + (poc + 0.5) * step), "vah": _px(base + (z + 1) * step), "val": _px(base + a * step)}


def _vwap(bars: list[list]) -> list[dict[str, Any]]:
    out = []
    sv = spv = spv2 = 0.0
    for b in bars:
        tp = (b[Hi] + b[Lo] + b[C]) / 3
        sv += b[V]
        spv += tp * b[V]
        spv2 += tp * tp * b[V]
        if sv <= 0:
            continue
        w = spv / sv
        sd = math.sqrt(max(0.0, spv2 / sv - w * w))
        out.append({"t": b[T], "v": _px(w), "sd": _px(sd) or 0})
    return out


def _moves(by_day: dict[str, dict[int, list]], days: list[str], m0: int, minutes: int) -> dict[str, Any] | None:
    """What the name did over the next `minutes` from minute m0, on each earlier session."""
    m1 = min(CLOSE, m0 + minutes)
    rets, spans = [], []
    for d in days:
        by = by_day[d]
        p0, p1 = _price_at(by, m0), _price_at(by, m1)
        win = [by[m] for m in range(m0, m1, 5) if m in by]
        if p0 is None or p1 is None or len(win) < (m1 - m0) // 5 * 0.8:
            continue
        rets.append((p1 / p0 - 1) * 100)
        spans.append((max(b[Hi] for b in win) - min(b[Lo] for b in win)) / p0 * 100)
    if len(rets) < 8:
        return None
    mags = [abs(x) for x in rets]
    return {"n": len(rets), "minutes": m1 - m0, "typical_pct": _r(median(mags), 3), "big_pct": _r(_pctl(mags, 0.8), 3),
            "span_pct": _r(median(spans), 3), "up": sum(x > 0.05 for x in rets), "down": sum(x < -0.05 for x in rets),
            "flat": sum(abs(x) <= 0.05 for x in rets)}


def _clock_profile(by_day: dict[str, dict[int, list]], days: list[str]) -> list[dict[str, Any]]:
    """Per half hour of the day: the usual move and the usual share of the day's volume."""
    out = []
    totals = {d: sum(b[V] for b in by_day[d].values()) for d in days}
    for m0 in range(OPEN, CLOSE, 30):
        moves, shares = [], []
        for d in days:
            by = by_day[d]
            p0, p1 = _price_at(by, m0), _price_at(by, m0 + 30)
            if p0 is None or p1 is None:
                continue
            moves.append(abs(p1 / p0 - 1) * 100)
            if totals[d] > 0:
                shares.append(sum(by[m][V] for m in range(m0, m0 + 30, 5) if m in by) / totals[d] * 100)
        if len(moves) >= 8:
            out.append({"m": m0, "move": _r(median(moves), 3), "vol": _r(sum(shares) / len(shares), 1) if shares else None})
    return out


def _phase(m: int) -> tuple[str, str]:
    if m < 600:
        return "Opening rush", "The first 30 minutes: the biggest swings and the most false starts of the day."
    if m < 690:
        return "Morning trend", "After the first rush, the morning's direction usually shows itself here."
    if m < 810:
        return "Midday lull", "Volume thins out around lunch and moves often stall or fade."
    if m < 900:
        return "Afternoon build", "Volume returns as the close gets nearer."
    return "Power hour", "The last hour: volume jumps and the day's move is often extended or reversed."


def _weekday(d: str) -> str:
    return date.fromisoformat(d).strftime("%A")


def _levels(sym: str, state: str, last: float, cur: list[list], prev: list[list], pre: list[list], cur_day: str, prev_day: str,
            week: list[list], vwap: float | None, prof_cur: dict | None, prof_prev: dict | None, options: dict | None) -> list[dict[str, Any]]:
    """Every price the name has to deal with, named in plain words."""
    live = state == "live"
    rows: list[tuple[str, str, float | None, str]] = []   # key, name, price, group
    ref, ref_day, ref_prof = (prev, prev_day, prof_prev) if live else (cur, cur_day, prof_cur)
    if live:
        rows += [("day_high", "Today's high", max(b[Hi] for b in cur), "today"), ("day_low", "Today's low", min(b[Lo] for b in cur), "today"),
                 ("open", "Today's open", cur[0][O] if cur[0][M] == OPEN else None, "today"), ("vwap", "Average price today (VWAP)", vwap, "today")]
        first = [b for b in cur if b[M] < OPEN + 30]
        if cur[-1][M] >= OPEN + 30 and len(first) >= 5:
            rows += [("or_high", "First 30 minutes high", max(b[Hi] for b in first), "today"), ("or_low", "First 30 minutes low", min(b[Lo] for b in first), "today")]
        if prof_cur:
            rows.append(("poc", "Busiest price today", prof_cur["poc"], "volume"))
    if pre and state != "closed":
        word = "Overnight" if sym in ALIAS else "Pre-market"
        rows += [("pm_high", f"{word} high", max(b[Hi] for b in pre), "pre"), ("pm_low", f"{word} low", min(b[Lo] for b in pre), "pre")]
    if ref:
        wd = _weekday(ref_day)
        h, l, c = max(b[Hi] for b in ref), min(b[Lo] for b in ref), ref[-1][C]
        p = (h + l + c) / 3
        rows += [("pd_high", f"{wd}'s high", h, "prior"), ("pd_low", f"{wd}'s low", l, "prior"), ("pd_close", f"{wd}'s close", c, "prior"),
                 ("pivot", "Pivot", p, "pivot"), ("r1", "Pivot ceiling 1", 2 * p - l, "pivot"), ("s1", "Pivot floor 1", 2 * p - h, "pivot"),
                 ("r2", "Pivot ceiling 2", p + h - l, "pivot"), ("s2", "Pivot floor 2", p - (h - l), "pivot")]
        if ref_prof:
            rows += [("pd_poc", f"{wd}'s busiest price", ref_prof["poc"], "volume"), ("pd_vah", f"{wd}'s busy zone top", ref_prof["vah"], "volume"),
                     ("pd_val", f"{wd}'s busy zone bottom", ref_prof["val"], "volume")]
    if week:
        rows += [("pw_high", "Last week's high", max(b[Hi] for b in week), "week"), ("pw_low", "Last week's low", min(b[Lo] for b in week), "week")]
    if options:
        rows += [("call_wall", "Options ceiling", options.get("call_wall"), "options"), ("put_wall", "Options floor", options.get("put_wall"), "options"),
                 ("flip", "Calm / jumpy line", options.get("flip"), "options"), ("magnet", "Options magnet", options.get("magnet"), "options")]
    rows = sorted(((k, n, float(p), g) for k, n, p, g in rows if p is not None and math.isfinite(p) and p > 0), key=lambda x: -x[2])
    out: list[dict[str, Any]] = []
    for k, n, p, g in rows:
        if abs(p / last - 1) > 0.12:             # nothing a day trader can reach
            continue
        if out and abs(out[-1]["price"] / p - 1) < 0.0004:   # two names for one price: one row
            out[-1]["name"] += " + " + n
            out[-1]["keys"].append(k)
            continue
        out.append({"k": k, "keys": [k], "name": n, "price": _px(p), "group": g, "dist_pct": _r((p / last - 1) * 100, 2)})
    return out


def _next_level(levels: list[dict], last: float, up: bool) -> dict | None:
    side = [x for x in levels if (x["price"] > last * 1.0004 if up else x["price"] < last * 0.9996) and "vwap" not in x["keys"]]
    return (min(side, key=lambda x: x["price"]) if up else max(side, key=lambda x: x["price"])) if side else None


def _plan(h: int, sym: str, state: str, last: float, reads: dict[str, dict], levels: list[dict], move: dict | None, vwap: float | None,
          rvol: float | None, minute: int, market: dict | None, events: list[dict], when: str) -> dict[str, Any]:
    """What lines up for a trade of this length. Descriptions only: it never says to buy or sell."""
    live = state == "live"
    p = PLAN[h]
    trade, big = reads[p["trade"]], reads[p["big"]]
    lean = trade["trend"] if trade["trend"] in ("up", "down") else "none"
    up = lean == "up"
    word = {"up": "up", "down": "down", "side": "sideways", "none": "not clear yet"}
    typical = move["typical_pct"] if move else None
    nxt_up, nxt_dn = _next_level(levels, last, True), _next_level(levels, last, False)
    checks: list[dict[str, Any]] = []

    def add(k: str, ok: bool | None, text: str) -> None:
        checks.append({"k": k, "ok": ok, "text": text})

    if lean == "none":
        add("trend", False, f"The {trade['name']} chart is {word[trade['trend']]}: no lean to line anything up with.")
    else:
        add("trend", True, f"The {trade['name']} chart leans {lean}: price is {'above' if up else 'below'} its average and the average is {'rising' if up else 'falling'}.")
    agree = lean != "none" and big["trend"] == lean
    add("bigger", agree if lean != "none" else None,
        f"The bigger picture ({big['name']}) is {word[big['trend']]}" + ("" if lean == "none" else ", the same way." if agree else ", not the same way."))
    if live and vwap:
        on_side = (last > vwap) == up
        add("vwap", on_side if lean != "none" else None,
            f"Price is {'above' if last > vwap else 'below'} today's average price ({_money(vwap)})" + ("" if lean == "none" else ": buyers are ahead today." if last > vwap else ": sellers are ahead today."))
    target = nxt_up if up else nxt_dn
    if lean != "none" and typical:
        if target is None:
            add("room", True, f"No level stands in the way {'above' if up else 'below'}.")
        else:
            gap = abs(target["dist_pct"])
            add("room", gap >= typical, f"{target['name']} is {gap:.2f}% away; a usual move in {H_NAME[h]} is {typical:.2f}%." +
                (" There is room." if gap >= typical else " It is in the way."))
    if live and rvol is not None:
        busy = round(rvol, 1) >= 1.0
        add("volume", busy, f"Volume is {rvol:.1f} times normal for this time of day" + (": people are taking part." if busy else ": fewer people than usual are trading it."))
    if live:
        left = CLOSE - minute
        if minute < OPEN + 5:
            add("clock", False, "The first five minutes are the noisiest of the day.")
        elif left < h:
            add("clock", False, f"Only {left} minutes are left before the close: less than {H_NAME[h]}.")
        else:
            add("clock", True, f"{left // 60} h {left % 60} min left in the session: enough for {H_NAME[h]}.")
    if trade.get("stretch") is not None and lean != "none":
        far = abs(trade["stretch"]) > 2
        add("stretch", not far, f"Price is {abs(trade['stretch']):.1f} normal candles from its {trade['name']} average" + (": stretched, moves this far often pause." if far else ": not stretched."))
    if market and lean != "none":
        mt = (market.get(p["trade"]) or {}).get("trend")
        if mt:
            add("market", mt == lean, f"The S&P 500 is {word.get(mt, mt)} on the same chart" + (", the same way." if mt == lean else ", not the same way."))
    if live:
        soon = [e for e in events if e.get("impact") == "High" and 0 <= e["minute"] - minute <= h]
        add("events", not soon, f"{soon[0]['title']} is due at {soon[0]['time']} ET, inside this window." if soon else f"No major US data release in the next {H_NAME[h]}.")
    scored = [c for c in checks if c["ok"] is not None]
    score = sum(1 for c in scored if c["ok"])
    if lean == "none":
        head = "No clear lean"
        say = f"On the {trade['name']} chart {sym} {'is' if live else 'was'} moving sideways{'' if live else f' at {when} close'}, so there is nothing to line up yet."
    else:
        head = f"Leaning {lean}"
        say = (f"{score} of {len(scored)} checks line up for a move {lean} over the next {H_NAME[h]}." if live else
               f"At {when} close, {score} of {len(scored)} checks lined up for a move {lean}. They are read again once the market opens.")
    return {"h": h, "lean": lean, "head": head, "say": say, "score": score, "of": len(scored), "checks": checks, "charts": p,
            "move": move, "next_up": nxt_up, "next_down": nxt_dn}


# ---------------------------------------------------------------------------
# the read
# ---------------------------------------------------------------------------
def analyze(sym: str, sessions: dict[str, dict[str, list]], now: datetime, options: dict | None = None,
            market: dict | None = None, events: list[dict] | None = None) -> dict[str, Any]:
    days = [d for d in sorted(sessions) if sessions[d]["rth"]]
    if len(days) < 12:
        return {"status": "no_data", "symbol": sym}
    today = now.date().isoformat()
    nm = now.hour * 60 + now.minute
    cur_day, prev_day = days[-1], days[-2]
    cur, prev = sessions[cur_day]["rth"], sessions[prev_day]["rth"]
    state = "live" if cur_day == today and OPEN <= nm < CLOSE else "pre" if now.weekday() < 5 and nm < OPEN and cur_day != today else "closed"
    live = state == "live"
    pre = sessions.get(today, {}).get("pre", []) if state != "closed" else []
    by_day = {d: {b[M]: b for b in sessions[d]["rth"]} for d in days}
    history = days[:-1] if live else days            # sessions that are finished

    last = pre[-1][C] if state == "pre" and pre else cur[-1][C]
    ref_close = prev[-1][C] if live else cur[-1][C]  # the close "the change" is measured from
    day_close_prev = prev[-1][C]
    minute = min(CLOSE, cur[-1][M] + 5) if live else CLOSE
    vw = _vwap(cur)
    vwap = vw[-1]["v"] if vw else None
    prof_cur, prof_prev = _profile(cur), _profile(prev)

    # how big a normal day is, and how much of it is used
    spans = [(max(b[Hi] for b in sessions[d]["rth"]) - min(b[Lo] for b in sessions[d]["rth"])) / sessions[d]["rth"][0][O] * 100 for d in history[-20:]]
    adr_pct = sum(spans) / len(spans)
    hi, lo = max(b[Hi] for b in cur), min(b[Lo] for b in cur)
    used = (hi - lo) / cur[0][O] * 100 / adr_pct if adr_pct else None

    # volume against the same time of day
    vol_now = sum(b[V] for b in cur)
    last_m = cur[-1][M]
    ref_vols = [sum(b[V] for b in sessions[d]["rth"] if b[M] <= last_m) for d in (days[:-1])[-20:]]
    ref_vols = [x for x in ref_vols if x > 0]
    rvol = vol_now / (sum(ref_vols) / len(ref_vols)) if vol_now > 0 and len(ref_vols) >= 5 else None

    # last week, for whoever trades next
    nxt = now.date() if now.weekday() < 5 else now.date() + timedelta(days=7 - now.weekday())
    monday = nxt - timedelta(days=nxt.weekday())
    week = [b for d in days if monday - timedelta(days=7) <= date.fromisoformat(d) < monday for b in sessions[d]["rth"]]

    reads = {tf: _tf_read(_series(sessions, days, tf), tf) for tf in ("5", "15", "30", "60", "240", "D")}
    levels = _levels(sym, state, last, cur, prev, pre, cur_day, prev_day, week, vwap, prof_cur, prof_prev, options)
    m0 = max(OPEN, min(CLOSE - 5, minute)) if live else OPEN
    moves = {h: _moves(by_day, history[-40:], m0, h) for h in HORIZONS}
    ev = events or []
    plans = {str(h): _plan(h, sym, state, last, reads, levels, moves[h], vwap, rvol, minute, market, ev, _weekday(cur_day) + "'s") for h in HORIZONS}
    noise = {tf: _px(median([b[Hi] - b[Lo] for b in _series(sessions, days[-2:], tf)[-12:]])) for tf in ("5", "15", "60")}
    phase = _phase(minute) if live else None

    def candles(tf: str, n_days: int) -> list[list]:
        return [[b[T], _px(b[O]), _px(b[Hi]), _px(b[Lo]), _px(b[C]), int(b[V])] for b in _series(sessions, days[-n_days:], tf)]

    out = {
        "status": "ok", "symbol": sym, "state": state, "session": cur_day, "session_name": _weekday(cur_day), "prev_session": prev_day,
        "as_of": datetime.fromtimestamp(cur[-1][T] + 300, ET).strftime("%H:%M"), "bar_minute": minute,
        "last": _px(last), "chg_pct": _r((last / ref_close - 1) * 100) if state != "closed" else _r((cur[-1][C] / day_close_prev - 1) * 100),
        "open": _px(cur[0][O]), "high": _px(hi), "low": _px(lo), "prev_close": _px(day_close_prev),
        "gap_pct": _r((cur[0][O] / day_close_prev - 1) * 100) if state != "pre" else _r((last / cur[-1][C] - 1) * 100),
        "vwap": vwap, "vwap_sd": vw[-1]["sd"] if vw else None, "vwap_line": vw,
        "adr_pct": _r(adr_pct), "range_pct": _r((hi - lo) / cur[0][O] * 100), "range_used": _r(used, 2),
        "rvol": _r(rvol, 2), "volume": int(vol_now),
        "minute": minute, "minutes_left": CLOSE - minute if live else 0, "phase": phase[0] if phase else None, "phase_note": phase[1] if phase else None,
        "reads": reads, "levels": levels, "plans": plans, "noise": noise,
        "profile": prof_cur, "profile_prev": {k: prof_prev[k] for k in ("poc", "vah", "val")} if prof_prev else None,
        "clock": _clock_profile(by_day, history[-40:]), "sessions_used": len(history[-40:]),
        "candles": {"5": candles("5", 2), "15": candles("15", 5), "60": candles("60", 20)},
        "options": options, "source": "Yahoo Finance", "future": sym in ALIAS,
    }
    if market and isinstance(market.get("chg_pct"), (int, float)) and out["chg_pct"] is not None:
        out["vs_market"] = _r(out["chg_pct"] - market["chg_pct"])
    return out


# ---------------------------------------------------------------------------
# cache and entry points
# ---------------------------------------------------------------------------
_lock = threading.Lock()
_locks: dict[str, threading.Lock] = {}
_bars: dict[str, tuple[float, dict]] = {}
_market: tuple[float, dict] | None = None


def _ttl() -> int:
    s = fetch.market_state()
    return 60 if s == "open" else 240 if s == "pre" else 900


def _sessions(sym: str) -> dict[str, dict[str, list]]:
    with _lock:
        lk = _locks.setdefault(sym, threading.Lock())
    with lk:
        hit = _bars.get(sym)
        if hit and time.monotonic() - hit[0] < _ttl():
            return hit[1]
        try:
            data = _download(sym)
        except Exception:  # noqa: BLE001
            if hit:
                return hit[1]
            raise
        if not data and hit:                     # an empty answer from Yahoo: keep the last good bars
            return hit[1]
        with _lock:
            _bars[sym] = (time.monotonic(), data)
            if len(_bars) > 80:
                for k in sorted(_bars, key=lambda k: _bars[k][0])[:20]:
                    _bars.pop(k, None)
        return data


def _events(day: date, now: datetime) -> list[dict[str, Any]]:
    try:
        rows = fetch.fetch_calendar(day)
    except Exception:  # noqa: BLE001
        return []
    out = []
    for r in rows:
        try:
            hh, mm = (int(x) for x in r["time_et"].split(":"))
        except Exception:  # noqa: BLE001
            continue
        out.append({"title": r["title"], "time": r["time_et"], "minute": hh * 60 + mm, "impact": r.get("ff_impact") or "",
                    "forecast": r.get("forecast") or "", "previous": r.get("previous") or "", "country": r.get("country") or ""})
    return out


def _option_levels(sym: str, gamma: dict | None) -> dict | None:
    key = OPTION_KEY.get(sym)
    if not key or not gamma:
        return None
    p = next((x for x in gamma.get("products") or [] if x.get("key") == key), None)
    if not p:
        return None
    src = p.get("chain_levels") or {} if sym == "QQQ" else p      # QQQ's own strikes sit in the chain's terms
    return {"call_wall": src.get("call_wall"), "put_wall": src.get("put_wall"), "flip": src.get("flip"), "magnet": src.get("magnet"),
            "regime": p.get("regime"), "pc": p.get("pc_volume"), "pc_mood": p.get("pc_mood"), "from": p.get("from"), "at": gamma.get("at")}


def _session_day(now: datetime) -> date:
    """The session the calendar should describe: today on a weekday before the close, otherwise the next weekday."""
    d = now.date()
    if now.weekday() < 5 and now.hour * 60 + now.minute < CLOSE:
        return d
    d += timedelta(days=1)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


def read(sym: str, gamma: dict | None = None) -> dict[str, Any]:
    sym = sym.upper()
    if not SYMBOL.fullmatch(sym):
        return {"status": "unsupported", "symbol": sym}
    now = fetch.now_et()
    sessions = _sessions(sym)
    market = None
    if sym not in ("SPY", "ES"):
        try:
            spy = analyze("SPY", _sessions("SPY"), now)
            if spy.get("status") == "ok":
                market = {**spy["reads"], "chg_pct": spy["chg_pct"]}
        except Exception:  # noqa: BLE001
            market = None
    events = _events(_session_day(now), now)
    out = analyze(sym, sessions, now, _option_levels(sym, gamma), market, events)
    out["events_day"], out["events"] = _session_day(now).isoformat(), events
    fear = ((gamma or {}).get("vix") or {}).get({"SPY": "VIX", "ES": "VIX", "QQQ": "VXN", "NQ": "VXN"}.get(sym, ""), {}).get("last")
    if fear and out.get("status") == "ok":       # an index's fear gauge is its expected yearly move: scale it down to the window
        day = fear / math.sqrt(252)
        out["implied"] = {"gauge": "VIX" if sym in ("SPY", "ES") else "VXN", "level": fear, "day_pct": _r(day),
                          **{str(h): _r(day * math.sqrt(h / 390), 3) for h in HORIZONS}}
    return out


def market(gamma: dict | None = None) -> dict[str, Any]:
    """The backdrop every name trades against: the four index funds, the eleven sectors, the VIX and the day's data releases."""
    global _market
    if _market and time.monotonic() - _market[0] < max(120, _ttl()):
        return _market[1]
    now = fetch.now_et()
    idx = []
    for s, name in INDEXES:
        try:
            a = analyze(s, _sessions(s), now)
        except Exception:  # noqa: BLE001
            continue
        if a.get("status") != "ok":
            continue
        idx.append({"symbol": s, "name": name, "last": a["last"], "chg_pct": a["chg_pct"], "vwap": a["vwap"], "above_vwap": a["vwap"] is not None and a["last"] > a["vwap"],
                    "rvol": a["rvol"], "range_used": a["range_used"], "trend": {tf: a["reads"][tf]["trend"] for tf in ("30", "60", "240", "D")}})
    sectors = []
    try:
        df = fetch.download([s for s, _ in SECTORS], period="5d", interval="5m", prepost=False, threads=True, timeout=12)
        for s, name in SECTORS:
            sub = fetch.frame_for(df, s)
            if sub is None or sub.index.tz is None:
                continue
            sub = sub.tz_convert(ET)
            dates = sorted({x.date() for x in sub.index})
            if len(dates) < 2:
                continue
            day = sub[[x.date() == dates[-1] for x in sub.index]]
            before = sub[[x.date() == dates[-2] for x in sub.index]]
            last, prev = float(day["Close"].iloc[-1]), float(before["Close"].iloc[-1])
            tp = (day["High"] + day["Low"] + day["Close"]) / 3
            vol = day["Volume"].fillna(0)
            vwap = float((tp * vol).sum() / vol.sum()) if vol.sum() > 0 else None
            sectors.append({"symbol": s, "name": name, "chg_pct": _r((last / prev - 1) * 100), "above_vwap": vwap is not None and last > vwap})
    except Exception:  # noqa: BLE001
        sectors = []
    sectors.sort(key=lambda x: -(x["chg_pct"] or 0))
    day = _session_day(now)
    out = {"status": "ok" if idx else "error", "state": fetch.market_state(now), "indexes": idx, "sectors": sectors,
           "sectors_up": sum(1 for x in sectors if (x["chg_pct"] or 0) > 0), "sectors_above_vwap": sum(1 for x in sectors if x["above_vwap"]),
           "vix": (gamma or {}).get("vix"), "events": _events(day, now), "events_day": day.isoformat(),
           "at": now.strftime("%H:%M")}
    if idx:
        _market = (time.monotonic(), out)
    return out
