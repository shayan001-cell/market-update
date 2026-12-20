"""Order Blocks board: rank US names by one-directional intraday strength and
mark an order-block zone on each, OneView style.

Everything here is arithmetic on Yahoo 5-minute bars (same pipeline the Day
Trader Zone uses): no model calls, no orders, no advice. A name at the top of
the Bullish or Bearish board has only moved strongly in one direction today by
the published formula — it is not a signal to trade.

  strength = today's one-directional travel from the open / average daily range
  A move counts only when clearly one-sided (dominant side > 2x the other).
  Order block = the last opposite 5-minute candle before a break of structure;
  its range becomes the zone, with an invalidation level and targets.
"""
from __future__ import annotations

import threading
import time
from datetime import datetime
from statistics import mean
from typing import Any
from zoneinfo import ZoneInfo

from . import fetch

ET = ZoneInfo("America/New_York")

# Curated, liquid, optionable universe with sectors. Trim/extend freely.
UNIVERSE: list[tuple[str, str]] = [
    ("AAPL", "Technology"), ("MSFT", "Technology"), ("NVDA", "Technology"), ("AMD", "Technology"),
    ("AVGO", "Technology"), ("ORCL", "Technology"), ("CRM", "Technology"), ("ADBE", "Technology"),
    ("QCOM", "Technology"), ("MU", "Technology"), ("INTC", "Technology"), ("CSCO", "Technology"),
    ("PLTR", "Technology"), ("NOW", "Technology"), ("AMAT", "Technology"), ("ARM", "Technology"),
    ("GOOGL", "Communication"), ("META", "Communication"), ("NFLX", "Communication"), ("DIS", "Communication"),
    ("CMCSA", "Communication"), ("T", "Communication"), ("VZ", "Communication"), ("TMUS", "Communication"),
    ("AMZN", "Consumer Disc"), ("TSLA", "Consumer Disc"), ("HD", "Consumer Disc"), ("NKE", "Consumer Disc"),
    ("MCD", "Consumer Disc"), ("SBUX", "Consumer Disc"), ("LOW", "Consumer Disc"), ("GM", "Consumer Disc"),
    ("JPM", "Financials"), ("BAC", "Financials"), ("GS", "Financials"), ("WFC", "Financials"),
    ("MS", "Financials"), ("C", "Financials"), ("SCHW", "Financials"), ("AXP", "Financials"),
    ("V", "Financials"), ("MA", "Financials"),
    ("XOM", "Energy"), ("CVX", "Energy"), ("COP", "Energy"), ("SLB", "Energy"), ("OXY", "Energy"),
    ("UNH", "Healthcare"), ("LLY", "Healthcare"), ("JNJ", "Healthcare"), ("PFE", "Healthcare"),
    ("ABBV", "Healthcare"), ("MRK", "Healthcare"), ("TMO", "Healthcare"), ("AMGN", "Healthcare"),
    ("CAT", "Industrials"), ("BA", "Industrials"), ("GE", "Industrials"), ("UBER", "Industrials"),
    ("HON", "Industrials"), ("RTX", "Industrials"), ("UPS", "Industrials"), ("DE", "Industrials"),
    ("KO", "Consumer Staples"), ("PG", "Consumer Staples"), ("WMT", "Consumer Staples"),
    ("COST", "Consumer Staples"), ("PEP", "Consumer Staples"),
    ("LIN", "Materials"), ("FCX", "Materials"), ("NEE", "Utilities"), ("AMT", "Real Estate"),
]

SIDEDNESS = 2.0
OPENING_RANGE_BARS = 3      # first 15 minutes on 5-minute candles
EVENT_RISK_ADR = 2.5        # a move beyond this * ADR is treated as event risk


# ---------------------------------------------------------------- engine (pure)

def average_daily_range(daily: list[dict], lookback: int = 50) -> float:
    bars = daily[-lookback:]
    return mean(b["h"] - b["l"] for b in bars) if bars else 0.0


def strength_score(bars: list[dict], open_: float, adr: float) -> dict:
    if not bars or adr <= 0 or open_ <= 0:
        return {"side": "choppy", "strength": 0.0, "up": 0.0, "down": 0.0}
    hi = max(b["h"] for b in bars)
    lo = min(b["l"] for b in bars)
    up = max(0.0, hi - open_)
    down = max(0.0, open_ - lo)
    if up > SIDEDNESS * down:
        return {"side": "bullish", "strength": up / adr, "up": up, "down": down}
    if down > SIDEDNESS * up:
        return {"side": "bearish", "strength": down / adr, "up": up, "down": down}
    return {"side": "choppy", "strength": 0.0, "up": up, "down": down}


def _swings(cs: list[dict], key: str, hi: bool, width: int = 1) -> list[int]:
    out = []
    for i in range(width, len(cs) - width):
        ok = all((cs[i][key] > cs[i - k][key] and cs[i][key] > cs[i + k][key]) if hi
                 else (cs[i][key] < cs[i - k][key] and cs[i][key] < cs[i + k][key])
                 for k in range(1, width + 1))
        if ok:
            out.append(i)
    return out


def _up(c: dict) -> bool: return c["c"] >= c["o"]
def _down(c: dict) -> bool: return c["c"] < c["o"]


def detect_order_block(cs: list[dict]) -> dict | None:
    """Most recent order block + zone on 5-minute candles."""
    orb = OPENING_RANGE_BARS
    if len(cs) < orb + 2:
        return None
    or_hi = max(c["h"] for c in cs[:orb])
    or_lo = min(c["l"] for c in cs[:orb])
    sh = _swings(cs, "h", True)
    sl = _swings(cs, "l", False)
    for i in range(len(cs) - 1, orb - 1, -1):
        c = cs[i]
        prior_hi = max([or_hi] + [cs[j]["h"] for j in sh if j < i])
        prior_lo = min([or_lo] + [cs[j]["l"] for j in sl if j < i])
        if c["c"] > prior_hi and _up(c):
            b = next((j for j in range(i - 1, -1, -1) if _down(cs[j])), -1)
            if b >= 0:
                blk = cs[b]
                zone = (blk["h"] + blk["l"]) / 2
                targets = sorted([cs[j]["h"] for j in sh if j > b and cs[j]["h"] > blk["h"]]
                                 + [max(x["h"] for x in cs)])
                r1 = targets[0] if targets else blk["h"]
                r2 = targets[1] if len(targets) > 1 else r1
                risk, reward = zone - blk["l"], r2 - zone
                return {"side": "bullish", "zone_hi": blk["h"], "zone_lo": blk["l"], "zone": zone,
                        "invalidation": blk["l"], "r1": r1, "r2": r2, "s1": None, "s2": None,
                        "rr": (reward / risk) if risk > 0 else None}
        if c["c"] < prior_lo and _down(c):
            b = next((j for j in range(i - 1, -1, -1) if _up(cs[j])), -1)
            if b >= 0:
                blk = cs[b]
                zone = (blk["h"] + blk["l"]) / 2
                targets = sorted([cs[j]["l"] for j in sl if j > b and cs[j]["l"] < blk["l"]]
                                 + [min(x["l"] for x in cs)], reverse=True)
                s1 = targets[0] if targets else blk["l"]
                s2 = targets[1] if len(targets) > 1 else s1
                risk, reward = blk["h"] - zone, zone - s2
                return {"side": "bearish", "zone_hi": blk["h"], "zone_lo": blk["l"], "zone": zone,
                        "invalidation": blk["h"], "r1": blk["h"], "r2": None, "s1": s1, "s2": s2,
                        "rr": (reward / risk) if risk > 0 else None}
    return None


def _vwap(bars: list[dict]) -> float | None:
    pv = sum(((b["h"] + b["l"] + b["c"]) / 3) * b["v"] for b in bars)
    vol = sum(b["v"] for b in bars)
    return pv / vol if vol else None


def _conviction(bars: list[dict], daily: list[dict], side: str, vwap: float | None) -> dict:
    """How well volume, VWAP and follow-through back the move — the 'is this real, or a fake?' read.
    Pure arithmetic on the session: no model calls. Score 0-1 with a label and plain-English reasons."""
    if not bars or side not in ("bullish", "bearish"):
        return {"score": 0.0, "label": "n/a", "reasons": [], "signals": {}}
    bull = side == "bullish"
    last = bars[-1]["c"]
    hi = max(b["h"] for b in bars); lo = min(b["l"] for b in bars); rng = (hi - lo) or 1e-9
    up_vol = sum(b["v"] for b in bars if b["c"] >= b["o"])
    dn_vol = sum(b["v"] for b in bars if b["c"] < b["o"])
    tot = (up_vol + dn_vol) or 1e-9
    side_vol = (up_vol / tot) if bull else (dn_vol / tot)           # share of volume on the move's side
    sess_vol = sum(b["v"] for b in bars)
    advol = mean([d["v"] for d in daily[-20:]]) if daily else 0.0
    rvol = (sess_vol / advol) if advol > 0 else 1.0                 # today's volume vs a normal day
    half = bars[len(bars) // 2:] or bars
    vwap_hold = 0.5 if vwap is None else sum(1 for b in half if (b["c"] >= vwap) == bull) / len(half)
    follow = ((last - lo) / rng) if bull else ((hi - last) / rng)   # closed near the extreme in the move's direction?
    c = lambda x: max(0.0, min(1.0, x))
    score = c(0.32 * c((side_vol - 0.5) * 2) + 0.20 * c(rvol / 1.5) + 0.24 * vwap_hold + 0.24 * follow)
    label = "backed" if score >= 0.66 else ("mixed" if score >= 0.42 else "thin")
    verb = "buying" if bull else "selling"
    reasons = [
        f"{side_vol * 100:.0f}% of volume on the {verb} side" if side_vol >= 0.6 else f"volume only {side_vol * 100:.0f}% {verb}-side — two-way, not one-sided",
        f"{rvol:.1f}\u00d7 a normal day's volume" if rvol >= 1.1 else f"{rvol:.1f}\u00d7 volume — below a normal day",
        ("held " + ("above" if bull else "below") + " VWAP most of the day") if vwap_hold >= 0.6 else "kept crossing VWAP — no clear control",
        ("closed near the session " + ("high" if bull else "low")) if follow >= 0.66 else ("faded off the " + ("highs" if bull else "lows") + " into the close"),
    ]
    return {"score": round(score, 2), "label": label,
            "signals": {"sideVolPct": round(side_vol * 100), "rvol": round(rvol, 2),
                        "vwapHold": round(vwap_hold, 2), "followThrough": round(follow, 2)},
            "reasons": reasons}


def score_symbol(symbol: str, sector: str, bars: list[dict], daily: list[dict]) -> dict:
    adr = average_daily_range(daily)
    open_ = bars[0]["o"] if bars else 0.0
    last = bars[-1]["c"] if bars else 0.0
    prev_close = daily[-1]["c"] if daily else open_
    s = strength_score(bars, open_, adr)
    change_pct = ((last - prev_close) / prev_close * 100) if prev_close else 0.0
    event_risk = adr > 0 and abs(last - open_) > EVENT_RISK_ADR * adr
    block = None if event_risk else detect_order_block(bars)
    vwap = _vwap(bars)
    vols = [b["v"] for b in bars]
    spark: list[float] = []
    if vols:
        step = max(1, len(vols) // 24)
        buckets = [sum(vols[i:i + step]) for i in range(0, len(vols), step)][:24]
        mx = max(buckets) or 1.0
        spark = [round(v / mx, 2) for v in buckets]
    return {"symbol": symbol, "sector": sector, "side": s["side"], "strength": s["strength"],
            "changePct": change_pct, "last": last, "adr": adr, "eventRisk": event_risk,
            "vwap": vwap, "block": block, "spark": spark,
            "conviction": _conviction(bars, daily, s["side"], vwap)}


def _strength_path(bars: list[dict], adr: float, n: int = 44) -> list[float]:
    """Signed intraday travel from the open, in ADR units, sampled to n points — the line each name draws across the day."""
    if not bars or adr <= 0:
        return []
    open_ = bars[0]["o"]
    raw = [(b["c"] - open_) / adr for b in bars]
    if len(raw) <= n:
        return [round(v, 3) for v in raw]
    return [round(raw[int(i * (len(raw) - 1) / (n - 1))], 3) for i in range(n)]


def build_boards(scored: list[dict], top_n: int = 20, picks: int = 3, sector_cap: int = 2) -> dict:
    def ranked(side: str) -> list[dict]:
        lst = sorted((s for s in scored if s["side"] == side and s["strength"] > 0),
                     key=lambda s: -s["strength"])
        n = len(lst)
        for i, s in enumerate(lst):
            s = dict(s)
            s["rank"] = i + 1
            s["percentile"] = round(100 * (n - 1 - i) / (n - 1), 1) if n > 1 else 100.0
            lst[i] = s
        return lst

    def choose(lst: list[dict]) -> set[str]:
        chosen, per = [], {}
        for s in lst:
            if len(chosen) >= picks:
                break
            if s["eventRisk"] or not s["block"]:
                continue
            if per.get(s["sector"], 0) >= sector_cap:
                continue
            per[s["sector"]] = per.get(s["sector"], 0) + 1
            chosen.append(s["symbol"])
        return set(chosen)

    bull, bear = ranked("bullish"), ranked("bearish")
    bp, rp = choose(bull), choose(bear)

    def mark(lst, pset):
        out = []
        for s in lst[:top_n]:
            s = dict(s)
            s["isPick"] = s["symbol"] in pset
            out.append(s)
        return out

    breadth = {
        "bullish": sum(1 for s in scored if s["side"] == "bullish" and s["strength"] > 0),
        "bearish": sum(1 for s in scored if s["side"] == "bearish" and s["strength"] > 0),
        "choppy": sum(1 for s in scored if s["side"] == "choppy" or s["strength"] == 0),
    }
    def _mini(s: dict) -> dict:
        cv = s.get("conviction") or {}
        return {"symbol": s["symbol"], "changePct": s.get("changePct"), "strength": round(s["strength"], 3),
                "last": s.get("last"), "side": s["side"], "sector": s["sector"],
                "conv": cv.get("score", 0), "convLabel": cv.get("label", "")}

    agg: dict[str, list[float]] = {}
    buys: dict[str, list[dict]] = {}
    sells: dict[str, list[dict]] = {}
    for s in scored:
        if s["strength"] <= 0:
            continue
        agg.setdefault(s["sector"], []).append(-s["strength"] if s["side"] == "bearish" else s["strength"])
        if s["side"] == "bullish":
            buys.setdefault(s["sector"], []).append(s)
        elif s["side"] == "bearish":
            sells.setdefault(s["sector"], []).append(s)
    sectors = []
    for k, v in agg.items():
        top = lambda d: [_mini(x) for x in sorted(d.get(k, []), key=lambda s: -s["strength"])[:5]]
        sectors.append({"sector": k, "flow": round(mean(v), 3), "buy": top(buys), "sell": top(sells)})
    sectors.sort(key=lambda x: -x["flow"])
    return {"bull": mark(bull, bp), "bear": mark(bear, rp), "breadth": breadth, "sectors": sectors}


# ---------------------------------------------------------------- data (Yahoo)

def _session_bars(sub) -> list[dict]:
    """Latest regular session (09:30-16:00 ET) as 5-minute bar dicts."""
    idx = sub.index
    try:
        idx = idx.tz_convert(ET)
    except (TypeError, AttributeError):
        idx = idx.tz_localize("UTC").tz_convert(ET)
    rows = []
    for ts, o, h, l, c, v in zip(idx, sub["Open"], sub["High"], sub["Low"], sub["Close"], sub["Volume"]):
        if any(x != x for x in (o, h, l, c)):   # skip NaN bars
            continue
        rows.append((ts, float(o), float(h), float(l), float(c), float(v or 0)))
    if not rows:
        return []
    last_day = rows[-1][0].date()
    out = []
    for ts, o, h, l, c, v in rows:
        if ts.date() != last_day:
            continue
        m = ts.hour * 60 + ts.minute
        if 570 <= m < 960:
            out.append({"t": int(ts.timestamp()), "o": o, "h": h, "l": l, "c": c, "v": v})
    return out


def _daily_bars(sub) -> list[dict]:
    out = []
    for o, h, l, c, v in zip(sub["Open"], sub["High"], sub["Low"], sub["Close"], sub["Volume"]):
        if any(x != x for x in (o, h, l, c)):
            continue
        out.append({"o": float(o), "h": float(h), "l": float(l), "c": float(c), "v": float(v or 0)})
    return out


_lock = threading.Lock()
_cache: tuple[float, dict] | None = None


def board(ttl_s: int = 60) -> dict:
    """Compute (or return cached) Bullish/Bearish boards for the universe."""
    global _cache
    with _lock:
        if _cache and time.time() - _cache[0] < ttl_s:
            return _cache[1]
    symbols = [s for s, _ in UNIVERSE]
    intraday = fetch.download(symbols, period="5d", interval="5m", prepost=False, threads=True, timeout=20)
    daily = fetch.fetch_history(symbols, period="4mo")
    scored = []
    paths = []
    for sym, sector in UNIVERSE:
        isub = fetch.frame_for(intraday, sym)
        dsub = fetch.frame_for(daily, sym)
        if isub is None or dsub is None:
            continue
        bars = _session_bars(isub)
        dbars = _daily_bars(dsub)
        if not bars or len(dbars) < 2:
            continue
        sc = score_symbol(sym, sector, bars, dbars[:-1])
        scored.append(sc)
        if sc["adr"] and sc["side"] != "choppy":
            paths.append({"symbol": sym, "sector": sector, "side": sc["side"],
                          "final": round((bars[-1]["c"] - bars[0]["o"]) / sc["adr"], 3),
                          "pts": _strength_path(bars, sc["adr"])})
    boards = build_boards(scored)
    now = datetime.now(ET)
    out = {
        "asOf": now.strftime("%H:%M"),
        "date": now.date().isoformat(),
        "universeSize": len(scored),
        "state": fetch.market_state(),
        "paths": paths,
        **boards,
    }
    with _lock:
        _cache = (time.time(), out)
    return out


def symbol_detail(symbol: str) -> dict | None:
    """5-minute candles + levels for one name (the popup chart)."""
    symbol = symbol.upper()
    sector = next((sec for s, sec in UNIVERSE if s == symbol), "Other")
    intraday = fetch.download([symbol], period="5d", interval="5m", prepost=False, threads=False, timeout=15)
    daily = fetch.fetch_history([symbol], period="4mo")
    isub, dsub = fetch.frame_for(intraday, symbol), fetch.frame_for(daily, symbol)
    if isub is None or dsub is None:
        return None
    bars = _session_bars(isub)
    dbars = _daily_bars(dsub)
    if not bars or len(dbars) < 2:
        return None
    sc = score_symbol(symbol, sector, bars, dbars[:-1])
    sc["candles5m"] = bars
    try:                                                  # catalyst: recent headlines behind the move (on-demand, one name)
        news = fetch.fetch_news([symbol], per_symbol=4, lookback_hours=72)
        sc["news"] = [{"headline": n.get("headline", ""), "source": n.get("source", ""),
                       "published": n.get("published", ""), "url": n.get("url", "")} for n in news[:3]]
    except Exception:                                     # noqa: BLE001 — news is best-effort; the chart still loads
        sc["news"] = []
    return sc
