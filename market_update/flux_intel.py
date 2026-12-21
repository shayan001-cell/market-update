"""Crypto Flux analysis: turns measured trades, resting orders and candles into levels, scenarios and a plain-English
reading. Everything here is a pure function of its inputs (covered by tests), plus a small log of past targets.

Three kinds of evidence are kept apart everywhere:
  executed  = trades that really happened (exchange-reported taker side)
  resting   = orders shown in the book right now; they can be cancelled at any moment
  estimate  = something inferred by a fixed rule from the two above or from candles

Nothing here predicts. A "target" is the nearest measured level in the direction the evidence leans; when the evidence
disagrees or is thin the answer is "no reliable directional setup".
"""
from __future__ import annotations

import json
import statistics
import time
from pathlib import Path
from typing import Any, Iterable

NAMES = {"BTC": "Bitcoin", "ETH": "Ethereum", "SOL": "Solana", "XRP": "XRP", "BNB": "BNB", "DOGE": "Dogecoin", "ADA": "Cardano", "LINK": "Chainlink",
         "AVAX": "Avalanche", "LTC": "Litecoin", "DOT": "Polkadot", "BCH": "Bitcoin Cash", "SUI": "Sui", "TRX": "TRON"}
HORIZONS: dict[str, dict[str, Any]] = {
    "short": {"label": "Short-term", "iv": 5, "bar": "5-minute", "flows": ("300", "900"), "band": 0.0025, "span": "the next hour or two", "expire": 2 * 3600, "walls": True},
    "intraday": {"label": "Intraday", "iv": 60, "bar": "1-hour", "flows": ("3600", "14400"), "band": 0.01, "span": "the rest of the day", "expire": 24 * 3600, "walls": True},
    "swing": {"label": "Swing", "iv": 240, "bar": "4-hour", "flows": ("86400",), "band": 0.01, "span": "the next several days", "expire": 7 * 86400, "walls": False},
}
WIN_NAME = {"60": "minute", "300": "5 minutes", "900": "15 minutes", "3600": "hour", "14400": "4 hours", "86400": "24 hours"}


def fmt_px(x: float | None) -> str:
    if x is None:
        return "n/a"
    a = abs(x)
    d = 0 if a >= 10000 else 1 if a >= 1000 else 2 if a >= 1 else 4 if a >= 0.01 else 6
    return f"${x:,.{d}f}"


def fmt_usd(x: float | None) -> str:
    if x is None:
        return "n/a"
    a, s = abs(x), "-" if x < 0 else ""
    return s + (f"${a / 1e9:.2f}B" if a >= 1e9 else f"${a / 1e6:.2f}M" if a >= 1e6 else f"${a / 1e3:.0f}k" if a >= 1e3 else f"${a:.0f}")


# --------------------------------------------------------------------------- trade parsers: who was the aggressor?
def parse_coinbase(m: dict[str, Any]) -> tuple[str, float, int, float, float] | None:
    """Coinbase Exchange `match`: `side` is the MAKER's side, so the aggressor (taker) is the opposite."""
    if m.get("type") != "match":
        return None
    price, qty = float(m["price"]), float(m["size"])
    return m["product_id"].split("-")[0], _iso(m["time"]), (-1 if m["side"] == "buy" else 1), price, qty


def parse_binance(d: dict[str, Any]) -> tuple[str, float, int, float, float] | None:
    """Binance aggTrade: m = "buyer is the market maker". True means the aggressor sold."""
    if d.get("e") != "aggTrade":
        return None
    return d["s"][:-4], d["T"] / 1000, (-1 if d["m"] else 1), float(d["p"]), float(d["q"])


def parse_okx(x: dict[str, Any]) -> tuple[str, float, int, float, float]:
    """OKX trades: `side` is the taker's side."""
    return x["instId"].split("-")[0], int(x["ts"]) / 1000, (1 if x["side"] == "buy" else -1), float(x["px"]), float(x["sz"])


def parse_bybit_trade(x: dict[str, Any]) -> tuple[str, float, int, float, float]:
    """Bybit publicTrade: S is the taker's side."""
    return x["s"][:-4], int(x["T"]) / 1000, (1 if x["S"] == "Buy" else -1), float(x["p"]), float(x["v"])


def _iso(s: str) -> float:
    import re
    from datetime import datetime
    return datetime.fromisoformat(re.sub(r"(\.\d{6})\d+", r"\1", s).replace("Z", "+00:00")).timestamp()


# --------------------------------------------------------------------------- flow
def flow_minutes(minutes: dict[int, list[float]], now: float, seconds: int, covered_from: float | None) -> dict[str, Any]:
    """Like flow_window but from one-minute buckets {minute: [buy usd, sell usd]}, for long windows. Accurate to the
    minute. Minutes from before coverage began are missing, never zero."""
    first = int((now - seconds) // 60) + 1
    lo = first if covered_from is None else max(first, int(covered_from // 60))
    buy = sell = 0.0
    for m in range(lo, int(now // 60) + 1):
        v = minutes.get(m)
        if v:
            buy += v[0]
            sell += v[1]
    tot = buy + sell
    cov = 0.0 if covered_from is None else max(0.0, min(float(seconds), now - covered_from))
    return {"buy": round(buy, 2), "sell": round(sell, 2), "delta": round(buy - sell, 2), "pressure": round((sell - buy) / tot, 6) if tot > 0 else None,
            "sell_excess": round(max(0.0, sell - buy), 2), "n": None, "coverage_s": round(cov, 1), "complete": cov >= seconds - 0.5}


def usable(f: dict[str, Any] | None, window_s: int, min_cover: float = 0.5) -> bool:
    """A flow window counts as evidence only when it holds trades and at least half of it is covered."""
    return bool(f) and f.get("pressure") is not None and f["coverage_s"] >= window_s * min_cover and (f["buy"] + f["sell"]) > 0


def buy_share(f: dict[str, Any]) -> float:
    return f["buy"] / (f["buy"] + f["sell"])


# --------------------------------------------------------------------------- candles
def atr(c: list[dict[str, Any]], n: int = 14) -> float | None:
    if len(c) < n + 1:
        return None
    trs = [max(c[k]["h"] - c[k]["l"], abs(c[k]["h"] - c[k - 1]["c"]), abs(c[k]["l"] - c[k - 1]["c"])) for k in range(len(c) - n, len(c))]
    return sum(trs) / n


def ema(vals: list[float], n: int) -> float | None:
    if len(vals) < n:
        return None
    k, e = 2 / (n + 1), vals[0]
    for v in vals[1:]:
        e = v * k + e * (1 - k)
    return e


def swing_points(c: list[dict[str, Any]], k: int = 2) -> tuple[list[tuple[int, float]], list[tuple[int, float]]]:
    """Confirmed turning points: a high above (a low below) the k bars on each side. The last k bars cannot qualify."""
    hi, lo = [], []
    for j in range(k, len(c) - k):
        if all(c[j]["h"] > c[m]["h"] for m in range(j - k, j + k + 1) if m != j):
            hi.append((j, c[j]["h"]))
        if all(c[j]["l"] < c[m]["l"] for m in range(j - k, j + k + 1) if m != j):
            lo.append((j, c[j]["l"]))
    return hi, lo


def unbroken_swings(c: list[dict[str, Any]], k: int = 2) -> tuple[list[tuple[int, float]], list[tuple[int, float]]]:
    """Turning points no later candle has CLOSED beyond. These are where price turned before and has not yet beaten."""
    hi, lo = swing_points(c, k)
    n = len(c)
    sufmax, sufmin = [0.0] * (n + 1), [0.0] * (n + 1)
    sufmax[n], sufmin[n] = float("-inf"), float("inf")
    for i in range(n - 1, -1, -1):
        sufmax[i], sufmin[i] = max(sufmax[i + 1], c[i]["c"]), min(sufmin[i + 1], c[i]["c"])
    return [(j, p) for j, p in hi if sufmax[j + 1] <= p], [(j, p) for j, p in lo if sufmin[j + 1] >= p]


def sweeps(c: list[dict[str, Any]], k: int = 2, recent: int = 30) -> list[dict[str, Any]]:
    """Liquidity sweep (estimate): a bar trades beyond an unbroken turning point, where stop orders commonly sit, and
    closes back inside. Only the first such bar per level, within the last `recent` bars."""
    hi, lo = swing_points(c, k)
    out = []
    for side, pts in (("high", hi), ("low", lo)):
        for j, level in pts:
            for m in range(j + k + 1, len(c)):
                b = c[m]
                if (b["c"] > level) if side == "high" else (b["c"] < level):
                    break
                if (b["h"] > level) if side == "high" else (b["l"] < level):
                    if m >= len(c) - recent:
                        out.append({"side": side, "level": level, "t": b["t"], "extreme": b["h"] if side == "high" else b["l"]})
                    break
    return sorted(out, key=lambda x: x["t"])


def session_vwap(c: list[dict[str, Any]], now: float) -> float | None:
    """Volume-weighted average price since 00:00 UTC, from typical price x volume of each bar."""
    day = int(now // 86400) * 86400
    pv = v = 0.0
    n = 0
    for b in c:
        if b["t"] >= day:
            pv += (b["h"] + b["l"] + b["c"]) / 3 * b["v"]
            v += b["v"]
            n += 1
    return pv / v if v > 0 and n >= 6 else None


def volume_profile(c: list[dict[str, Any]], bins: int = 24) -> dict[str, Any] | None:
    """Where the volume traded. Each bar's volume is spread evenly over its range; the busiest price bin is the
    point of control."""
    if len(c) < 20:
        return None
    lo, hi = min(b["l"] for b in c), max(b["h"] for b in c)
    if hi <= lo:
        return None
    w = (hi - lo) / bins
    vol = [0.0] * bins
    for b in c:
        a, z = int(min(bins - 1, (b["l"] - lo) / w)), int(min(bins - 1, (b["h"] - lo) / w))
        for i in range(a, z + 1):
            vol[i] += b["v"] / (z - a + 1)
    i = max(range(bins), key=vol.__getitem__)
    return {"poc": lo + (i + 0.5) * w, "low": lo, "high": hi, "bin": w, "bins": [round(v, 6) for v in vol]}


def exhaustion(c: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Possible exhaustion (estimate): after three bars the same way, a bar with at least twice the 20-bar average
    volume that gives back half or more of its range. Heavy effort, little result."""
    if len(c) < 25:
        return None
    b = c[-1]
    vavg = sum(x["v"] for x in c[-21:-1]) / 20
    rng = b["h"] - b["l"]
    if vavg <= 0 or rng <= 0 or b["v"] < 2 * vavg:
        return None
    prev = c[-4:-1]
    if all(x["c"] > x["o"] for x in prev) and (b["h"] - b["c"]) / rng >= 0.5:
        return {"side": "buyers", "t": b["t"], "price": b["h"], "volume_multiple": round(b["v"] / vavg, 1)}
    if all(x["c"] < x["o"] for x in prev) and (b["c"] - b["l"]) / rng >= 0.5:
        return {"side": "sellers", "t": b["t"], "price": b["l"], "volume_multiple": round(b["v"] / vavg, 1)}
    return None


# --------------------------------------------------------------------------- the book (resting orders)
def book_metrics(bids: list[list[float]], asks: list[list[float]], bands: tuple[float, ...] = (0.001, 0.0025, 0.005, 0.01)) -> dict[str, Any] | None:
    """Displayed USD resting within x% of the mid on each side and the imbalance (bid - ask) / (bid + ask).
    `full` is False when the book we hold does not reach that far, so the figure is a partial view."""
    if not bids or not asks:
        return None
    mid = (bids[0][0] + asks[0][0]) / 2
    out: dict[str, Any] = {"mid": mid, "spread_bps": round((asks[0][0] - bids[0][0]) / mid * 1e4, 2), "bands": {}}
    for b in bands:
        bu = sum(p * q for p, q, *_ in bids if p >= mid * (1 - b))
        au = sum(p * q for p, q, *_ in asks if p <= mid * (1 + b))
        out["bands"][str(b)] = {"bid_usd": round(bu), "ask_usd": round(au), "imbalance": round((bu - au) / (bu + au), 4) if bu + au > 0 else None,
                                "full": bids[-1][0] <= mid * (1 - b) and asks[-1][0] >= mid * (1 + b)}
    return out


def walls(levels: list[list[float]], mult: float = 4.0, min_age: float = 10.0, top: int = 5) -> list[dict[str, Any]]:
    """Unusually large resting levels: at least `mult` x the median size on the same side, shown for `min_age` s."""
    if len(levels) < 10:
        return []
    med = statistics.median(q for _, q, *_ in levels)
    if med <= 0:
        return []
    out = [{"price": p, "qty": q, "usd": round(p * q), "x_median": round(q / med, 1), "age_s": (rest[0] if rest else None)}
           for p, q, *rest in levels if q >= mult * med and (not rest or rest[0] >= min_age)]
    return sorted(out, key=lambda w: -w["usd"])[:top]


def xtimes(x: float) -> str:
    return "over 100 times" if x > 100 else f"{x:.0f} times" if x >= 10 else f"{x:.1f} times"


def _spread(vals: list[float], tol: float, n: int = 3) -> list[float]:
    out: list[float] = []
    for v in vals:
        if all(abs(v - o) > tol for o in out):
            out.append(v)
    return out[:n]


def icebergs(trades: Iterable[tuple[float, int, float, float, float]], bids: list[list[float]], asks: list[list[float]], now: float,
             window: float = 180.0, mult: float = 3.0, min_trades: int = 5) -> list[dict[str, Any]]:
    """Possible hidden size (estimate): a price that is still displayed after at least `mult` x its displayed size
    traded there in the last `window` seconds. trades: (ts, side, usd, price, qty). Sells hit bids, buys lift asks."""
    hit: dict[tuple[int, float], list[float]] = {}
    for ts, side, usd, price, qty in trades:
        if ts >= now - window:
            a = hit.setdefault((side, price), [0.0, 0.0, 0])
            a[0] += qty
            a[1] += usd
            a[2] += 1
    out = []
    for side, levels, name in ((-1, bids, "bid"), (1, asks, "ask")):
        shown = {p: q for p, q, *_ in levels[:25]}
        for (s, price), (qty, usd, n) in hit.items():
            q = shown.get(price)
            if s == side and q and n >= min_trades and qty >= mult * q:
                out.append({"side": name, "price": price, "traded_usd": round(usd), "shown_usd": round(price * q), "trades": n, "x_shown": round(qty / q, 1)})
    return sorted(out, key=lambda x: -x["traded_usd"])[:4]


def absorption(f: dict[str, Any] | None, window_s: int, price_then: float | None, price_now: float | None, lo: float | None, hi: float | None) -> dict[str, Any] | None:
    """Possible absorption (estimate): one side was clearly the aggressor (60% or more of the volume) yet price did
    not move its way. Someone on the other side took it all with resting orders."""
    if not usable(f, window_s, 0.8) or not price_then or not price_now:
        return None
    share = buy_share(f)
    move = (price_now / price_then - 1) * 100
    if share <= 0.40 and move >= -0.02:
        return {"side": "buyers absorbed selling", "who": "buyers", "share": round(1 - share, 3), "move_pct": round(move, 3), "price": lo, "window": str(window_s), "usd": f["sell"]}
    if share >= 0.60 and move <= 0.02:
        return {"side": "sellers absorbed buying", "who": "sellers", "share": round(share, 3), "move_pct": round(move, 3), "price": hi, "window": str(window_s), "usd": f["buy"]}
    return None


# --------------------------------------------------------------------------- levels
def cluster_levels(cands: list[dict[str, Any]], tol: float) -> list[dict[str, Any]]:
    """Merge candidate levels closer than `tol` into one. The merged price is the weight-averaged price; the score is
    the summed weight, so a level several independent methods agree on ranks higher."""
    out: list[dict[str, Any]] = []
    for cnd in sorted(cands, key=lambda x: x["price"]):
        if out and cnd["price"] - out[-1]["_hi"] <= tol:
            g = out[-1]
            g["_pw"] += cnd["price"] * cnd["w"]
            g["score"] += cnd["w"]
            g["_hi"] = cnd["price"]
            g["price"] = g["_pw"] / g["score"]
            if cnd["src"] not in g["src"]:
                g["src"].append(cnd["src"])
            if cnd["basis"] not in g["basis"]:
                g["basis"].append(cnd["basis"])
        else:
            out.append({"price": cnd["price"], "score": cnd["w"], "src": [cnd["src"]], "basis": [cnd["basis"]], "_pw": cnd["price"] * cnd["w"], "_hi": cnd["price"]})
    for g in out:
        g.pop("_pw")
        g.pop("_hi")
    return out


def split_levels(levels: list[dict[str, Any]], price: float, gap: float) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Supports below, resistances above (nearest first), and levels within `gap` of price ("price is sitting on it")."""
    sup = sorted((l for l in levels if l["price"] < price - gap), key=lambda l: -l["price"])
    res = sorted((l for l in levels if l["price"] > price + gap), key=lambda l: l["price"])
    return sup, res, [l for l in levels if abs(l["price"] - price) <= gap]


def _lvl(price: float, src: str, basis: str = "estimate") -> dict[str, Any]:
    return {"price": price, "src": [src], "basis": [basis], "score": 0, "projected": True}


def assess(signals: list[dict[str, Any]]) -> dict[str, Any]:
    """Count the signals. No percentages of confidence: just how many measured signals lean each way.
    Fewer than three available signals = not enough data. A net lean under a third of them = no reliable setup."""
    avail = [s for s in signals if s.get("vote") is not None]
    up, down = sum(1 for s in avail if s["vote"] > 0), sum(1 for s in avail if s["vote"] < 0)
    n = len(avail)
    base = {"up": up, "down": down, "flat": n - up - down, "n": n, "missing": len(signals) - n}
    if n < 3:
        return {**base, "sign": 0, "label": "Not enough data", "tone": "wait", "strength": "None", "setup": False}
    net = (up - down) / n
    sign = 1 if net >= 0.34 else -1 if net <= -0.34 else 0
    if sign == 0:
        return {**base, "sign": 0, "label": "Mixed", "tone": "wait", "strength": "None", "setup": False}
    agree = (up if sign > 0 else down) / n
    strength = "Strong" if agree >= 0.75 and n >= 5 else "Moderate" if agree >= 0.5 and n >= 4 else "Weak"
    word = "Bullish" if sign > 0 else "Bearish"
    return {**base, "sign": sign, "label": word if abs(net) >= 0.6 else f"Moderately {word.lower()}", "tone": "buy" if sign > 0 else "sell", "strength": strength, "setup": True}


def _sig(k: str, name: str, basis: str, how: str, vote: int | None = None, value: str = "not available yet", plain: str = "") -> dict[str, Any]:
    return {"k": k, "name": name, "basis": basis, "how": how, "vote": vote, "value": value, "plain": plain}


def horizon_view(key: str, ctx: dict[str, Any]) -> dict[str, Any]:
    """One time horizon: signals, direction, levels, the table of targets, three scenarios and the story."""
    H = HORIZONS[key]
    iv, price, now = H["iv"], ctx["price"], ctx["now"]
    name = NAMES.get(ctx["base"], ctx["base"])
    c = ctx["candles"].get(iv) or []
    a = atr(c)
    flows, book = ctx["flows"], ctx.get("book")
    sigs: list[dict[str, Any]] = []

    # 1. executed trades: who is crossing the spread
    main_flow = None
    for w in H["flows"]:
        f = flows.get(w)
        s = _sig(f"flow{w}", f"Aggressive trades, last {WIN_NAME[w]}", "executed",
                 "Kraken spot trades by the side that crossed the spread. Buy share = buy USD / (buy USD + sell USD). Leans up at 55% or more, down at 45% or less. Needs half the window covered.")
        if usable(f, int(w)):
            sh = buy_share(f)
            s.update(vote=1 if sh >= 0.55 else -1 if sh <= 0.45 else 0, value=f"{sh * 100:.0f}% buying / {(1 - sh) * 100:.0f}% selling of {fmt_usd(f['buy'] + f['sell'])}",
                     plain="Buyers were the more urgent side." if sh >= 0.55 else "Sellers were the more urgent side." if sh <= 0.45 else "Buying and selling were about even.")
            main_flow = main_flow or (w, f, sh)
        elif f and f.get("coverage_s", 0) < int(w) * 0.5:
            s["value"] = f"warming up: {f['coverage_s'] / 60:.0f} of {int(w) // 60} min recorded"
        sigs.append(s)

    # 2. resting orders near price
    bm = book_metrics(book["bids"], book["asks"]) if book else None
    s = _sig("book", f"Resting orders within {H['band'] * 100:g}% of price", "resting",
             "Displayed bid USD minus ask USD, over their sum, inside the band on Kraken. Leans at 15% or more either way. Resting orders can be cancelled.")
    band = bm["bands"].get(str(H["band"])) if bm else None
    if band and band["imbalance"] is not None:
        im = band["imbalance"]
        s.update(vote=1 if im >= 0.15 else -1 if im <= -0.15 else 0, value=f"{fmt_usd(band['bid_usd'])} bids vs {fmt_usd(band['ask_usd'])} asks" + ("" if band["full"] else " (book does not reach the full band)"),
                 plain="More money is waiting to buy than to sell near price." if im >= 0.15 else "More money is waiting to sell than to buy near price." if im <= -0.15 else "Waiting buy and sell orders are balanced.")
    sigs.append(s)

    # 3. trend and 4. structure, from closed candles
    closes = [b["c"] for b in c[-200:]]
    e20, e50 = ema(closes, 20), ema(closes, 50)
    s = _sig("trend", f"Trend on {H['bar']} candles", "estimate", "Price against its 20- and 50-bar exponential averages. Up when price > EMA20 > EMA50, down when the reverse.")
    if e20 and e50:
        v = 1 if price > e20 > e50 else -1 if price < e20 < e50 else 0
        s.update(vote=v, value=f"price {fmt_px(price)}, 20-bar avg {fmt_px(e20)}, 50-bar avg {fmt_px(e50)}", plain="Price is above its recent averages and they are rising." if v > 0 else "Price is below its recent averages and they are falling." if v < 0 else "Price is tangled in its recent averages: no clear trend.")
    sigs.append(s)
    hi_all, lo_all = swing_points(c[-200:])
    s = _sig("structure", "Highs and lows", "estimate", "The last two confirmed turning points each way. Higher highs with higher lows leans up; lower with lower leans down.")
    if len(hi_all) >= 2 and len(lo_all) >= 2:
        hh, hl = hi_all[-1][1] > hi_all[-2][1], lo_all[-1][1] > lo_all[-2][1]
        v = 1 if hh and hl else -1 if (not hh and not hl) else 0
        s.update(vote=v, value=f"{'higher' if hh else 'lower'} high, {'higher' if hl else 'lower'} low", plain="Each push up and each dip has been higher than the last." if v > 0 else "Each bounce and each dip has been lower than the last." if v < 0 else "Highs and lows disagree: the market is ranging.")
    sigs.append(s)

    # 5. price against today's average price
    vw = ctx.get("vwap")
    if key != "swing":
        s = _sig("vwap", "Price vs today's average price (VWAP)", "executed", "VWAP is the average price paid today, weighted by volume, since 00:00 UTC. Above it, the average buyer today is in profit; below it, in loss.")
        if vw:
            d = (price / vw - 1) * 100
            s.update(vote=1 if d > 0.05 else -1 if d < -0.05 else 0, value=f"{d:+.2f}% from {fmt_px(vw)}", plain="Price is above the average price paid today." if d > 0.05 else "Price is below the average price paid today." if d < -0.05 else "Price is at the average price paid today.")
        sigs.append(s)

    # 6. do other exchanges agree?
    venues = [v for v in ctx.get("venues", []) if v["market"] == "spot"]
    w0 = H["flows"][0]
    s = _sig("venues", "Other exchanges", "executed", "Net aggressive buying or selling on each spot venue we can hear (Kraken, Coinbase, Binance, OKX) over the same window. Leans when two thirds or more agree.")
    live = [(v["venue"], buy_share(v["flow"][w0])) for v in venues if usable(v["flow"].get(w0), int(w0))]
    if len(live) >= 2:
        ups, dns = [n for n, sh in live if sh >= 0.52], [n for n, sh in live if sh <= 0.48]
        v = 1 if len(ups) >= len(live) * 2 / 3 else -1 if len(dns) >= len(live) * 2 / 3 else 0
        s.update(vote=v, value=f"net buying on {len(ups)} of {len(live)}, net selling on {len(dns)}", plain="Most exchanges show net buying." if v > 0 else "Most exchanges show net selling." if v < 0 else "Exchanges disagree with each other.")
    sigs.append(s)

    # 7. futures positioning
    dv = ctx.get("deriv") or {}
    if key == "intraday":
        s = _sig("oi", "Futures positions (open interest)", "executed", "Bybit USDT perpetual: change in open interest (the value of all open futures positions) over the last hour against the price change. New positions opening into a rise leans up; into a fall, down. It cannot tell which side opened them.")
        oc, pc = dv.get("oi_chg_1h"), dv.get("price_chg_1h")
        if oc and pc is not None:
            v = 1 if pc > 0 and oc["pct"] > 0.1 else -1 if pc < 0 and oc["pct"] > 0.1 else 0
            s.update(vote=v, value=f"open interest {oc['pct']:+.2f}%, price {pc:+.2f}% in the last hour", plain="New futures positions are opening as price rises." if v > 0 else "New futures positions are opening as price falls." if v < 0 else "Futures positions are being closed or are flat, which does not confirm the move.")
        sigs.append(s)

    verdict = assess(sigs)

    # ---- levels
    cands: list[dict[str, Any]] = []
    look = c[-300:]
    uh, ul = unbroken_swings(look)
    for _, p in uh[-8:]:
        cands.append({"price": p, "w": 2, "src": f"{H['bar']} high price has not closed above", "basis": "estimate"})
    for _, p in ul[-8:]:
        cands.append({"price": p, "w": 2, "src": f"{H['bar']} low price has not closed below", "basis": "estimate"})
    up_iv = {5: 60, 60: 240}.get(iv)
    if up_iv:
        c2 = (ctx["candles"].get(up_iv) or [])[-200:]
        h2, l2 = unbroken_swings(c2)
        nm = HORIZONS["intraday" if up_iv == 60 else "swing"]["bar"]
        for _, p in h2[-5:]:
            cands.append({"price": p, "w": 3, "src": f"{nm} high price has not closed above", "basis": "estimate"})
        for _, p in l2[-5:]:
            cands.append({"price": p, "w": 3, "src": f"{nm} low price has not closed below", "basis": "estimate"})
    for z in ctx.get("zones", {}).get(iv, []):
        if z["status"] != "invalidated":
            edge = z["high"] if z["side"] == "bullish" else z["low"]
            cands.append({"price": edge, "w": 2, "src": f"estimated {z['side']} order block ({z['status']})", "basis": "estimate"})
    if H["walls"] and book:
        for side, lv, nm in (("bid", book["bids"], "buy"), ("ask", book["asks"], "sell")):
            for wl in walls(lv[:150])[:3]:
                cands.append({"price": wl["price"], "w": 2, "src": f"resting {nm} wall {fmt_usd(wl['usd'])} ({xtimes(wl['x_median'])} the typical size)", "basis": "resting"})
    if vw and key != "swing":
        cands.append({"price": vw, "w": 1, "src": "today's average price (VWAP)", "basis": "executed"})
    vp = volume_profile(look)
    if vp:
        cands.append({"price": vp["poc"], "w": 1, "src": "price with the most volume traded", "basis": "executed"})
    tk = ctx.get("ticker") or {}
    if key != "swing":
        for k2, nm in (("high", "24-hour high"), ("low", "24-hour low")):
            if tk.get(k2):
                cands.append({"price": tk[k2], "w": 1, "src": nm, "basis": "executed"})
    a_eff = a or price * 0.004
    levels = cluster_levels(cands, max(0.15 * a_eff, price * 0.0004))
    sup, res, at = split_levels(levels, price, 0.25 * a_eff)
    s1 = sup[0] if sup else _lvl(price - a_eff, "one average bar range below price (no measured level nearby)")
    s2 = sup[1] if len(sup) > 1 else _lvl(s1["price"] - a_eff, "one average bar range below support (no measured level nearby)")
    r1 = res[0] if res else _lvl(price + a_eff, "one average bar range above price (no measured level nearby)")
    r2 = res[1] if len(res) > 1 else _lvl(r1["price"] + a_eff, "one average bar range above resistance (no measured level nearby)")
    buf = 0.25 * a_eff
    sign = verdict["sign"]
    if sign > 0:
        tgt, sec, opp, opp_name, inv = r1, r2, s2, "Downside target", s1["price"] - buf
        approach = f"Wait for a {H['bar']} candle to close above {fmt_px(r1['price'])} on rising volume before treating the move as confirmed."
    elif sign < 0:
        tgt, sec, opp, opp_name, inv = s1, s2, r2, "Upside target", r1["price"] + buf
        approach = f"Wait for a {H['bar']} candle to close below {fmt_px(s1['price'])} on rising volume before treating the move as confirmed."
    else:
        tgt = sec = None
        opp, opp_name, inv = s1, "Downside target", None
        approach = (f"Signals disagree. Waiting for price to leave the {fmt_px(s1['price'])} to {fmt_px(r1['price'])} range is the cautious reading."
                    if verdict["n"] >= 3 else "Too little has been recorded yet to say anything useful. Wait for more data.")
    fl = main_flow
    table = {"price": price, "direction": verdict["label"], "tone": verdict["tone"], "buy_pct": round(fl[2] * 100) if fl else None, "sell_pct": round((1 - fl[2]) * 100) if fl else None,
             "flow_window": WIN_NAME[fl[0]] if fl else None, "support": s1, "resistance": r1, "target": tgt, "secondary": sec, "opposite": opp, "opposite_name": opp_name,
             "invalidation": inv, "strength": verdict["strength"], "approach": approach, "counts": {k: verdict[k] for k in ("up", "down", "flat", "n", "missing")}}

    # ---- scenarios
    scen = {
        "bull": {"confirm": f"A {H['bar']} close above {fmt_px(r1['price'])} with volume above its 20-bar average.", "targets": [r1["price"], r2["price"]],
                 "fails": f"A close back below {fmt_px(s1['price'] - buf)}.", "active": sign > 0},
        "bear": {"confirm": f"A {H['bar']} close below {fmt_px(s1['price'])} with volume above its 20-bar average.", "targets": [s1["price"], s2["price"]],
                 "fails": f"A close back above {fmt_px(r1['price'] + buf)}.", "active": sign < 0},
        "neutral": {"range": [s1["price"], r1["price"]], "watch": f"Price stays between {fmt_px(s1['price'])} and {fmt_px(r1['price'])} while buying and selling stay roughly even and volume stays ordinary.", "active": sign == 0},
    }

    # ---- story
    now_p: list[str] = []
    if fl:
        w, f, sh = fl
        if sh >= 0.55:
            now_p.append(f"{name} is seeing stronger buying than selling. Over the last {WIN_NAME[w]}, {sh * 100:.0f}% of the {fmt_usd(f['buy'] + f['sell'])} traded on Kraken was buyers paying the asking price rather than waiting.")
        elif sh <= 0.45:
            now_p.append(f"{name} is seeing stronger selling than buying. Over the last {WIN_NAME[w]}, {(1 - sh) * 100:.0f}% of the {fmt_usd(f['buy'] + f['sell'])} traded on Kraken was sellers accepting the bid price rather than waiting.")
        else:
            now_p.append(f"Buying and selling in {name} are close to even: {sh * 100:.0f}% buying against {(1 - sh) * 100:.0f}% selling over the last {WIN_NAME[w]} on Kraken.")
    else:
        now_p.append(f"There is not enough recorded trading in {name} yet to say who is in control on this time frame.")
    ab = ctx.get("absorption")
    if ab:
        now_p[-1] += (f" Even so, price held near {fmt_px(ab['price'])}: {ab['who']} soaked up about {fmt_usd(ab['usd'])} of pressure without giving ground, which can mark short-term {'support' if ab['who'] == 'buyers' else 'resistance'}.")
    if sign > 0:
        now_p.append(f"The next area where sellers have shown up is around {fmt_px(r1['price'])} ({r1['src'][0]}). If buyers push through it with rising volume, the next measured level above is {fmt_px(r2['price'])}.")
        now_p.append(f"If buying fades and price falls below {fmt_px(inv)}, this reading no longer holds; the next measured level below is {fmt_px(s2['price'])}.")
        watch = f"Watch whether buyers keep their edge as price approaches {fmt_px(r1['price'])}. A candle that closes above it on higher volume would strengthen the case; a sharp rejection there would weaken it."
    elif sign < 0:
        now_p.append(f"The next area where buyers have shown up is around {fmt_px(s1['price'])} ({s1['src'][0]}). If sellers push through it with rising volume, the next measured level below is {fmt_px(s2['price'])}.")
        now_p.append(f"If selling fades and price climbs above {fmt_px(inv)}, this reading no longer holds; the next measured level above is {fmt_px(r2['price'])}.")
        watch = f"Watch whether sellers keep their edge as price approaches {fmt_px(s1['price'])}. A candle that closes below it on higher volume would strengthen the case; a quick bounce there would weaken it."
    else:
        now_p.append(f"The signals do not agree ({verdict['up']} lean up, {verdict['down']} lean down, {verdict['flat']} neutral), so there is no reliable direction right now. Price is between support near {fmt_px(s1['price'])} and resistance near {fmt_px(r1['price'])}.")
        watch = f"Watch which side of the {fmt_px(s1['price'])} to {fmt_px(r1['price'])} range gives way first, and whether volume rises when it does. Until then, waiting is a reasonable choice."
    return {"key": key, "label": H["label"], "bar": H["bar"], "span": H["span"], "atr": a, "signals": sigs, "verdict": verdict, "table": table, "scenarios": scen,
            "story": {"now": now_p, "watch": watch}, "supports": sup[:5], "resistances": res[:5], "at_price": at[:2], "profile": vp, "ema": [e20, e50]}


def analyse(ctx: dict[str, Any]) -> dict[str, Any]:
    """Everything the page needs for one pair. ctx: pair, base, price, now, candles {5,60,240}, flows, book, trades
    (recent (ts, side, usd, price, qty)), venues, deriv, zones {iv: [...]}, ticker."""
    price, now = ctx["price"], ctx["now"]
    c5 = ctx["candles"].get(5) or []
    ctx["vwap"] = session_vwap(c5, now)
    book = ctx.get("book")
    flows = ctx["flows"]
    # detections
    ab = None
    for w, bars in (("300", 1), ("900", 3)):
        seg = c5[-bars:] if len(c5) >= bars else []
        then = seg[0]["o"] if seg else None
        ab = ab or absorption(flows.get(w), int(w), then, price, min((b["l"] for b in seg), default=None), max((b["h"] for b in seg), default=None))
    ctx["absorption"] = ab
    ex = exhaustion(c5)
    ice = icebergs(ctx.get("trades") or [], book["bids"], book["asks"], now) if book else []
    sw = sweeps(c5[-200:]) + [{**s, "bar": "1-hour"} for s in sweeps((ctx["candles"].get(60) or [])[-200:], recent=12)]
    uh, ul = unbroken_swings(c5[-300:])
    stops = {"above": _spread(sorted(p for _, p in uh if p > price), price * 0.0005), "below": _spread(sorted((p for _, p in ul if p < price), reverse=True), price * 0.0005)}
    bm = book_metrics(book["bids"], book["asks"]) if book else None
    wl = {"bids": walls(book["bids"][:150]), "asks": walls(book["asks"][:150])} if book else {"bids": [], "asks": []}
    hz = {k: horizon_view(k, ctx) for k in HORIZONS}
    # is the move backed by volume?
    vol_note = None
    if len(c5) >= 40:
        recent, before = c5[-12:], c5[-36:-12]
        rv, bv = sum(b["v"] for b in recent) / 12, sum(b["v"] for b in before) / 24
        mv = (recent[-1]["c"] / recent[0]["o"] - 1) * 100
        vol_note = {"move_pct": round(mv, 2), "ratio": round(rv / bv, 2) if bv > 0 else None}
    hz_s = hz["short"]
    t = hz_s["table"]
    name = NAMES.get(ctx["base"], ctx["base"])
    f15, f1h = flows.get("900"), flows.get("3600")
    qa: list[dict[str, str]] = []

    def add(q: str, a_: str) -> None:
        qa.append({"q": q, "a": a_})
    if t["buy_pct"] is not None:
        add("Who is in control right now?", ("Buyers" if t["buy_pct"] >= 55 else "Sellers" if t["buy_pct"] <= 45 else "Neither side") + f": {t['buy_pct']}% of recent trading was aggressive buying and {t['sell_pct']}% aggressive selling (last {t['flow_window']}, Kraken).")
    else:
        add("Who is in control right now?", "Not enough trading has been recorded yet to say.")
    big_b, big_a = (wl["bids"][0] if wl["bids"] else None), (wl["asks"][0] if wl["asks"] else None)
    add("Where is buying pressure building?", (f"The largest resting buy order is {fmt_usd(big_b['usd'])} at {fmt_px(big_b['price'])}, {xtimes(big_b['x_median'])} the typical size. " if big_b else "No unusually large buy orders are resting near price. ")
        + f"Nearest support from past turning points is {fmt_px(t['support']['price'])}.")
    add("Where is selling pressure building?", (f"The largest resting sell order is {fmt_usd(big_a['usd'])} at {fmt_px(big_a['price'])}, {xtimes(big_a['x_median'])} the typical size. " if big_a else "No unusually large sell orders are resting near price. ")
        + f"Nearest resistance from past turning points is {fmt_px(t['resistance']['price'])}.")
    acc = None
    if usable(f1h, 3600) and len(c5) >= 12:
        sh, mv = buy_share(f1h), (price / c5[-12]["o"] - 1) * 100
        if sh >= 0.55 and mv <= 0.1:
            acc = f"Possibly accumulating: buyers were {sh * 100:.0f}% of the last hour's aggressive volume while price moved only {mv:+.2f}%. That pattern can mean patient buying, but it cannot show who the buyers are."
        elif sh <= 0.45 and mv >= -0.1:
            acc = f"Possibly distributing: sellers were {(1 - sh) * 100:.0f}% of the last hour's aggressive volume while price moved only {mv:+.2f}%. That pattern can mean patient selling, but it cannot show who the sellers are."
        else:
            acc = f"No sign of either. Over the last hour buying was {sh * 100:.0f}% of aggressive volume and price moved {mv:+.2f}%, which is ordinary two-way trading."
    add("Are large traders accumulating or distributing?", acc or "An hour of recorded trades is needed before this can be judged.")
    if vol_note and vol_note["ratio"]:
        r = vol_note["ratio"]
        add("Is the move backed by real volume?", f"Price moved {vol_note['move_pct']:+.2f}% in the last hour on volume {r:.1f} times the two hours before. " + ("That is clearly heavier than usual, so the move has real trading behind it." if r >= 1.3 else "That is lighter than usual, so the move has little trading behind it and is easier to reverse." if r <= 0.7 else "That is ordinary volume: the move is neither confirmed nor contradicted."))
    else:
        add("Is the move backed by real volume?", "Not enough candles yet to compare volume.")
    if bm:
        b1 = bm["bands"]["0.005"]
        add("Where is the most liquidity?", f"Within half a percent of price, {fmt_usd(b1['bid_usd'])} is waiting to buy and {fmt_usd(b1['ask_usd'])} to sell on Kraken." + (f" The single largest level is the {'buy' if (big_b and (not big_a or big_b['usd'] >= big_a['usd'])) else 'sell'} wall at {fmt_px((big_b if (big_b and (not big_a or big_b['usd'] >= big_a['usd'])) else big_a)['price'])}." if (big_b or big_a) else "") + " These orders can be withdrawn at any time.")
    else:
        add("Where is the most liquidity?", "Waiting for the order book.")
    v = hz_s["verdict"]
    brk = "No. " if not v["setup"] else ""
    add("Is a breakout or reversal showing?", brk + (f"Price is within reach of resistance at {fmt_px(t['resistance']['price'])} with buyers in front; a close above it would be a breakout." if v["sign"] > 0 else f"Price is within reach of support at {fmt_px(t['support']['price'])} with sellers in front; a close below it would be a breakdown." if v["sign"] < 0 else f"Price is inside the {fmt_px(t['support']['price'])} to {fmt_px(t['resistance']['price'])} range and the signals disagree.")
        + (f" Possible exhaustion of {ex['side']} was flagged near {fmt_px(ex['price'])} ({ex['volume_multiple']}x normal volume with little progress)." if ex else ""))
    add("What is the next potential price level?", f"{fmt_px(t['target']['price'])}, then {fmt_px(t['secondary']['price'])}. These are the nearest measured levels in the direction the evidence leans, not forecasts." if t["target"] else "None. With no reliable direction there is no target; the range edges are the levels to watch.")
    add("What would invalidate this reading?", f"A move through {fmt_px(t['invalidation'])}." if t["invalidation"] else "There is no directional reading to invalidate yet.")
    add("Is it better to wait?", ("Waiting for confirmation is reasonable: " if v["strength"] in ("None", "Weak") else "The signals mostly agree, but confirmation still lowers the risk of a false move: ") + t["approach"])
    return {"pair": ctx["pair"], "name": name, "t": now, "price": price, "horizons": hz, "qa": qa, "vwap": ctx["vwap"], "book": bm, "walls": wl,
            "detections": {"absorption": ab, "exhaustion": ex, "icebergs": ice, "sweeps": sw[-4:], "stops": stops}, "volume": vol_note}


def summary(an: dict[str, Any]) -> dict[str, Any]:
    """The few fields the top strip needs for a pair."""
    h = an["horizons"]["short"]
    t = h["table"]
    b = (an.get("book") or {}).get("bands", {}).get("0.0025") or {}
    return {"label": t["direction"], "tone": t["tone"], "buy_pct": t["buy_pct"], "imbalance": b.get("imbalance"), "atr_pct": round(h["atr"] / an["price"] * 100, 3) if h["atr"] and an["price"] else None,
            "strength": t["strength"], "target": t["target"]["price"] if t["target"] else None}


# --------------------------------------------------------------------------- backtest of the candle-only part
def backtest_structure(c: list[dict[str, Any]], horizon_bars: int = 24, step: int = 6, window: int = 150) -> dict[str, Any]:
    """Walk history forward and replay the part of the method that can be replayed from candles alone: direction from
    trend (price vs EMA20/EMA50), target = nearest unbroken turning point ahead, invalidation = nearest one behind
    less a quarter of ATR. Then see which was touched first within `horizon_bars`. If one bar touches both, it counts
    against the target. Order-flow and book signals are not replayed: free history for them does not exist."""
    out = {"reached": 0, "invalidated": 0, "neither": 0, "n": 0, "bars": len(c), "horizon_bars": horizon_bars}
    for i in range(max(60, window // 2), len(c) - 1, step):
        hist = c[max(0, i - window):i + 1]
        price, a = hist[-1]["c"], atr(hist)
        closes = [b["c"] for b in hist]
        e20, e50 = ema(closes, 20), ema(closes, 50)
        if not a or not e20 or not e50:
            continue
        sign = 1 if price > e20 > e50 else -1 if price < e20 < e50 else 0
        if not sign:
            continue
        uh, ul = unbroken_swings(hist)
        res = min((p for _, p in uh if p > price + 0.25 * a), default=None)
        sup = max((p for _, p in ul if p < price - 0.25 * a), default=None)
        if res is None or sup is None:
            continue
        tgt, inv = (res, sup - 0.25 * a) if sign > 0 else (sup, res + 0.25 * a)
        res_ = "neither"
        for b in c[i + 1:i + 1 + horizon_bars]:
            hit_t = b["h"] >= tgt if sign > 0 else b["l"] <= tgt
            hit_i = b["l"] <= inv if sign > 0 else b["h"] >= inv
            if hit_i:
                res_ = "invalidated"
                break
            if hit_t:
                res_ = "reached"
                break
        out[res_] += 1
        out["n"] += 1
    return out


# --------------------------------------------------------------------------- history of targets
class TargetLog:
    """Every time the reading for a pair and horizon materially changes, the old one stays on record and is later
    marked reached, invalidated or expired from real prices. That is the only accuracy figure shown."""

    def __init__(self, path: Path | None = None, cap: int = 600) -> None:
        self.path, self.cap = path, cap
        self.rows: list[dict[str, Any]] = []
        self._dirty, self._saved = False, 0.0
        if path and path.exists():
            try:
                self.rows = json.loads(path.read_text())[-cap:]
            except Exception:  # noqa: BLE001
                self.rows = []

    def update(self, pair: str, h: dict[str, Any], price: float, now: float, min_gap: float = 300.0) -> dict[str, Any] | None:
        key = h["key"]
        t, v = h["table"], h["verdict"]
        if v["label"] == "Not enough data":
            return None
        last = next((r for r in reversed(self.rows) if r["pair"] == pair and r["horizon"] == key), None)
        sign = v["sign"]
        tgt = t["target"]["price"] if t["target"] else None
        a = h["atr"] or price * 0.004
        votes = {s["k"]: s["vote"] for s in h["signals"] if s["vote"] is not None}
        if last:
            moved = sign != 0 and last["target"] is not None and tgt is not None and abs(tgt - last["target"]) > 0.5 * a
            if (last["sign"] == sign and not moved) or now - last["t"] < min_gap:
                return None
            if last["sign"] != sign:
                names = {s["k"]: s["name"] for s in h["signals"]}
                flipped = [names[k] for k, vt in votes.items() if k in last.get("votes", {}) and last["votes"][k] != vt]
                reason = f"Direction changed from {last['label']} to {v['label']}" + (f" because these changed: {', '.join(flipped[:3])}." if flipped else ".")
            else:
                reason = f"Same direction, but the nearest level moved from {fmt_px(last['target'])} to {fmt_px(tgt)} ({t['target']['src'][0]})."
        else:
            reason = "First reading since tracking began."
        row = {"id": f"{pair}-{key}-{int(now)}", "pair": pair, "horizon": key, "t": now, "price": price, "sign": sign, "label": v["label"], "strength": v["strength"],
               "target": tgt, "invalidation": t["invalidation"], "reason": reason, "votes": votes, "status": "open" if sign else "no setup", "closed_t": None,
               "expire": HORIZONS[key]["expire"]}
        self.rows.append(row)
        del self.rows[:-self.cap]
        self._dirty = True
        return row

    def evaluate(self, pair: str, price: float, now: float) -> None:
        for r in self.rows:
            if r["pair"] != pair or r["status"] != "open":
                continue
            up = r["sign"] > 0
            if (price <= r["invalidation"]) if up else (price >= r["invalidation"]):
                r["status"] = "invalidated"
            elif (price >= r["target"]) if up else (price <= r["target"]):
                r["status"] = "reached"
            elif now - r["t"] > r["expire"]:
                r["status"] = "expired"
            else:
                continue
            r["closed_t"], r["closed_price"] = now, price
            self._dirty = True

    def view(self, pair: str, limit: int = 12) -> dict[str, Any]:
        mine = [r for r in self.rows if r["pair"] == pair]
        stats: dict[str, dict[str, int]] = {}
        for r in self.rows:
            s = stats.setdefault(r["horizon"], {"reached": 0, "invalidated": 0, "expired": 0, "open": 0})
            if r["status"] in s:
                s[r["status"]] += 1
        return {"rows": [{k: v for k, v in r.items() if k != "votes"} for r in mine[-limit:]][::-1], "stats": stats, "since": self.rows[0]["t"] if self.rows else None}

    def save(self, now: float | None = None) -> None:
        now = now or time.time()
        if self.path and self._dirty and now - self._saved > 30:
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                self.path.write_text(json.dumps(self.rows))
                self._dirty, self._saved = False, now
            except Exception:  # noqa: BLE001
                pass


# --------------------------------------------------------------------------- news impact (keyword rule)
import re as _re  # noqa: E402

_HIGH = _re.compile(r"\b(fomc|federal funds|rate (cut|hike|decision)|cuts? (interest )?rates|raises? (interest )?rates|monetary policy|cpi|inflation (report|data)|payrolls|jobs report|"
                    r"hack(ed)?|exploit(ed)?|drain(ed)?|stolen|de-?peg(ged)?|etf (approv|reject|deni)\w*|approves? .*etf|bans?|halts? withdrawals|bankrupt(cy)?|insolven\w*)\b", _re.I)


def news_impact(title: str, topics: list[str], source: str) -> dict[str, str]:
    """Potential impact from the headline's subject alone: High for the events that have historically moved the whole
    market (rate decisions, inflation and jobs data, hacks, ETF rulings, bans), Medium for any other tracked topic,
    Low otherwise. It is a label for the kind of news, not a measured effect."""
    if _HIGH.search(title):
        return {"impact": "High", "impact_why": "Rate decisions, inflation and jobs data, hacks, ETF rulings and bans are the kinds of news that have moved the whole market before."}
    if topics:
        return {"impact": "Medium", "impact_why": "Touches a topic traders follow, but is not one of the event types that usually move the whole market."}
    return {"impact": "Low", "impact_why": "General coverage with no tracked market-moving topic in the headline."}
