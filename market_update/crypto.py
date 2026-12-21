"""Crypto board: the major coins (price, trend, volume), the US stocks and funds that move with them, and headlines.

Everything comes from Yahoo, the same source the rest of OneView uses. Coins trade around the clock, so the board
has no market hours: "24h" is the last 24 hourly bars, whatever the day."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

import pandas as pd

from . import fetch

log = logging.getLogger(__name__)

COINS = [("BTC-USD", "BTC", "Bitcoin"), ("ETH-USD", "ETH", "Ethereum"), ("XRP-USD", "XRP", "XRP"), ("BNB-USD", "BNB", "BNB"),
         ("SOL-USD", "SOL", "Solana"), ("DOGE-USD", "DOGE", "Dogecoin"), ("ADA-USD", "ADA", "Cardano"), ("TRX-USD", "TRX", "TRON"),
         ("LINK-USD", "LINK", "Chainlink"), ("AVAX-USD", "AVAX", "Avalanche"), ("LTC-USD", "LTC", "Litecoin"), ("DOT-USD", "DOT", "Polkadot")]
STOCKS = [("IBIT", "Bitcoin fund (iShares)"), ("ETHA", "Ether fund (iShares)"), ("COIN", "Coinbase"), ("MSTR", "Strategy"),
          ("HOOD", "Robinhood"), ("MARA", "MARA Holdings"), ("RIOT", "Riot Platforms"), ("CLSK", "CleanSpark")]
# watched only for the "picking up" scan: unusual volume with a rising price
EXTRA = [("BCH-USD", "BCH", "Bitcoin Cash"), ("XLM-USD", "XLM", "Stellar"), ("HBAR-USD", "HBAR", "Hedera"), ("SHIB-USD", "SHIB", "Shiba Inu"),
         ("SUI20947-USD", "SUI", "Sui"), ("UNI7083-USD", "UNI", "Uniswap"), ("PEPE24478-USD", "PEPE", "Pepe"), ("NEAR-USD", "NEAR", "NEAR"),
         ("APT21794-USD", "APT", "Aptos"), ("ICP-USD", "ICP", "Internet Computer"), ("ETC-USD", "ETC", "Ethereum Classic"), ("AAVE-USD", "AAVE", "Aave"),
         ("ATOM-USD", "ATOM", "Cosmos"), ("FIL-USD", "FIL", "Filecoin"), ("ARB11841-USD", "ARB", "Arbitrum"), ("OP-USD", "OP", "Optimism"),
         ("INJ-USD", "INJ", "Injective"), ("XMR-USD", "XMR", "Monero"), ("TON11419-USD", "TON", "Toncoin"), ("HYPE32196-USD", "HYPE", "Hyperliquid"),
         ("ALGO-USD", "ALGO", "Algorand"), ("VET-USD", "VET", "VeChain"), ("RENDER-USD", "RENDER", "Render"), ("TAO22974-USD", "TAO", "Bittensor"),
         ("ONDO-USD", "ONDO", "Ondo"), ("KAS-USD", "KAS", "Kaspa"), ("SEI-USD", "SEI", "Sei"), ("WLD-USD", "WLD", "Worldcoin"),
         ("FET-USD", "FET", "Fetch.ai"), ("BONK-USD", "BONK", "Bonk")]
NEWS_QUERIES = ["Bitcoin", "Ethereum", "crypto"]


def _r(x: Any, nd: int = 2) -> float | None:
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return None if x != x else round(x, nd)


def _pct(a: Any, b: Any) -> float | None:
    a, b = _r(a, 10), _r(b, 10)
    return round((a / b - 1) * 100, 2) if a is not None and b else None


def _at_or_before(s: pd.Series, when: datetime) -> float | None:
    cut = s[s.index <= when]
    return float(cut.iloc[-1]) if len(cut) else None


def _coin(sym: str, tick: str, name: str, daily: pd.DataFrame | None, hourly: pd.DataFrame | None) -> dict[str, Any] | None:
    if daily is None or len(daily) < 5:
        return None
    dc = daily["Close"].dropna()
    hc = hourly["Close"].dropna() if hourly is not None else pd.Series(dtype=float)
    last = float(hc.iloc[-1]) if len(hc) else float(dc.iloc[-1])
    out: dict[str, Any] = {"symbol": sym, "ticker": tick, "name": name, "price": last}
    if len(hc) > 1:
        now = hc.index[-1]
        day = hourly[hourly.index > now - timedelta(hours=24)]
        out["chg_24h"] = _pct(last, _at_or_before(hc, now - timedelta(hours=24)))
        out["chg_7d"] = _pct(last, hc.iloc[0])
        out["hi_24h"], out["lo_24h"] = _r(day["High"].max(), 8), _r(day["Low"].min(), 8)
        out["spark"] = [_r(v, 8) for v in hc.iloc[::3].tolist()][-60:]
    else:
        out["chg_24h"] = _pct(last, dc.iloc[-2])
    d_naive = dc.copy()
    d_naive.index = pd.DatetimeIndex(d_naive.index).tz_localize(None)
    end = d_naive.index[-1]
    out["chg_30d"] = _pct(last, _at_or_before(d_naive, end - timedelta(days=30)))
    hi, lo = float(daily["High"].max()), float(daily["Low"].min())
    out["hi_52w"], out["lo_52w"] = _r(hi, 8), _r(lo, 8)
    out["from_high"] = _pct(last, hi)
    ma50 = float(dc.tail(50).mean()) if len(dc) >= 50 else None
    ma200 = float(dc.tail(200).mean()) if len(dc) >= 200 else None
    out["vs_50d"], out["vs_200d"] = _pct(last, ma50), _pct(last, ma200)
    if ma50 and ma200:
        out["trend"] = "up" if last > ma50 > ma200 else "down" if last < ma50 < ma200 else "mixed"
    else:
        out["trend"] = "mixed"
    vol = daily["Volume"].dropna()
    if len(vol) > 31:                                    # Yahoo's newest crypto bar carries the rolling 24-hour volume
        full, avg = float(vol.iloc[-1]), float(vol.iloc[-31:-1].mean())
        out["volume_usd"] = _r(full, 0)
        out["volume_vs_avg"] = round(full / avg, 2) if avg else None
    return out


def _heat(c: dict[str, Any], hourly: pd.DataFrame | None) -> dict[str, Any] | None:
    """Is activity picking up on this coin? Points for unusual volume and a rising price. A flag, not a forecast."""
    if hourly is None or len(hourly) < 30:
        return None
    hc = hourly["Close"].dropna()
    px = float(hc.iloc[-1])
    ch6 = _pct(px, _at_or_before(hc, hc.index[-1] - timedelta(hours=6)))
    hi7 = float(hourly["High"].max())
    v, ch24, ch7 = c.get("volume_vs_avg"), c.get("chg_24h"), c.get("chg_7d")
    score, why = 0, []
    if v is not None and v >= 1.5:
        score += 3 if v >= 2.5 else 2
        why.append(f"volume {v:.1f}x normal")
    if ch24 is not None and ch24 >= 3:
        score += 2 if ch24 >= 7 else 1
        why.append(f"up {ch24:.1f}% in 24 hours")
    if ch6 is not None and ch6 >= 1.5:
        score += 1
        why.append(f"up {ch6:.1f}% in 6 hours")
    if hi7 and px >= hi7 * 0.97 and (ch7 or 0) > 0:
        score += 1
        why.append("at its 7-day high" if px >= hi7 * 0.995 else "near its 7-day high")
    if ch7 is not None and ch7 >= 10:
        score += 1
        why.append(f"up {ch7:.0f}% in 7 days")
    if score < 2 or (ch24 or 0) <= 0:
        return None
    return {"ticker": c["ticker"], "name": c["name"], "price": px, "chg_24h": ch24, "chg_6h": ch6, "volume_vs_avg": v,
            "score": score, "level": "strong" if score >= 5 else "building" if score >= 3 else "early", "why": why}


def _stock(sym: str, name: str, daily: pd.DataFrame | None) -> dict[str, Any] | None:
    if daily is None or len(daily) < 3:
        return None
    c = daily["Close"].dropna()
    return {"symbol": sym, "name": name, "price": _r(c.iloc[-1]), "chg_day": _pct(c.iloc[-1], c.iloc[-2]),
            "chg_30d": _pct(c.iloc[-1], c.iloc[-22]) if len(c) > 22 else None, "as_of": str(c.index[-1])[:10]}


def _with_nasdaq(btc: pd.DataFrame | None, qqq: pd.DataFrame | None) -> dict[str, Any] | None:
    """How closely Bitcoin has moved with the Nasdaq 100 fund over the last 30 sessions (correlation of daily moves)."""
    if btc is None or qqq is None:
        return None
    b, q = btc["Close"].dropna(), qqq["Close"].dropna()
    b.index = pd.DatetimeIndex(b.index).tz_localize(None).normalize()
    q.index = pd.DatetimeIndex(q.index).tz_localize(None).normalize()
    j = pd.concat([b, q], axis=1, join="inner").dropna().pct_change().dropna().tail(30)
    if len(j) < 15:
        return None
    c = _r(j.iloc[:, 0].corr(j.iloc[:, 1]))
    if c is None:
        return None
    word = "closely with" if c >= 0.6 else "loosely with" if c >= 0.3 else "against" if c <= -0.3 else "on its own, apart from"
    return {"corr": c, "word": word, "sessions": len(j)}


def _news() -> list[dict[str, Any]]:
    seen, out = set(), []
    for q in NEWS_QUERIES:
        for x in fetch._search_news(q, 8):
            c = x.get("content") or {}
            if x["id"] in seen or not c.get("title"):
                continue
            seen.add(x["id"])
            out.append({"title": c["title"], "source": (c.get("provider") or {}).get("displayName") or "",
                        "time": c.get("pubDate"), "url": (c.get("canonicalUrl") or {}).get("url") or ""})
    out.sort(key=lambda n: n["time"] or "", reverse=True)
    return out[:12]


def board() -> dict[str, Any]:
    coin_syms = [c[0] for c in COINS]
    extra_syms = [c[0] for c in EXTRA]
    daily = fetch.download(coin_syms + extra_syms + [s[0] for s in STOCKS] + ["QQQ"], period="1y", interval="1d")
    hourly = fetch.download(coin_syms + extra_syms, period="7d", interval="1h")
    coins = [c for c in (_coin(s, t, n, fetch.frame_for(daily, s), fetch.frame_for(hourly, s)) for s, t, n in COINS) if c]
    if not coins:
        raise RuntimeError("Yahoo returned no crypto prices")
    stocks = [s for s in (_stock(s, n, fetch.frame_for(daily, s)) for s, n in STOCKS) if s]
    heat = []
    for s_, t_, n_ in COINS + EXTRA:
        try:
            h_ = fetch.frame_for(hourly, s_)
            c_ = next((x for x in coins if x["symbol"] == s_), None) or _coin(s_, t_, n_, fetch.frame_for(daily, s_), h_)
            hit = _heat(c_, h_) if c_ else None
        except Exception:  # noqa: BLE001
            log.exception("crypto heat %s", s_)
            hit = None
        if hit:
            heat.append(hit)
    heat.sort(key=lambda x: (-x["score"], -(x["chg_24h"] or 0)))
    moved = [c for c in coins if c.get("chg_24h") is not None]
    up = sum(1 for c in moved if c["chg_24h"] > 0)
    by = sorted(moved, key=lambda c: c["chg_24h"], reverse=True)
    btc = next((c for c in coins if c["ticker"] == "BTC"), None)
    eth = next((c for c in coins if c["ticker"] == "ETH"), None)
    eth_vs_btc = None
    if btc and eth and btc.get("chg_30d") is not None and eth.get("chg_30d") is not None:
        eth_vs_btc = round(((1 + eth["chg_30d"] / 100) / (1 + btc["chg_30d"] / 100) - 1) * 100, 2)
    try:
        news = _news()
    except Exception:  # noqa: BLE001
        log.exception("crypto news")
        news = []
    return {
        "as_of": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "coins": coins, "stocks": stocks, "news": news, "heat": heat[:6], "scanned": len(COINS) + len(EXTRA),
        "mood": {"up": up, "down": len(moved) - up, "total": len(moved),
                 "avg_24h": round(sum(c["chg_24h"] for c in moved) / len(moved), 2) if moved else None,
                 "best": by[0]["ticker"] if by else None, "worst": by[-1]["ticker"] if by else None,
                 "uptrend": sum(1 for c in coins if c.get("trend") == "up"),
                 "downtrend": sum(1 for c in coins if c.get("trend") == "down"),
                 "eth_vs_btc_30d": eth_vs_btc, "with_nasdaq": _with_nasdaq(fetch.frame_for(daily, "BTC-USD"), fetch.frame_for(daily, "QQQ"))},
    }


def _rsi(close: pd.Series, n: int = 14) -> float | None:
    d = close.diff().dropna()
    if len(d) < n + 1:
        return None
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean().iloc[-1]
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean().iloc[-1]
    return 100.0 if dn == 0 else round(100 - 100 / (1 + up / dn), 1)


def _usd(x: float) -> str:
    return "$" + (f"{x:,.0f}" if x >= 1000 else f"{x:,.2f}" if x >= 1 else f"{x:.4f}" if x >= 0.01 else f"{x:.6f}")


def analyse(tick: str) -> dict[str, Any]:
    """A plain-language read of one coin, worked out fresh from Yahoo bars when asked. Rules on the numbers only."""
    row = next((c for c in COINS + EXTRA if c[1] == tick.upper()), None)
    if not row:
        raise KeyError(tick)
    sym, tk, name = row
    daily = fetch.frame_for(fetch.download([sym], period="1y", interval="1d"), sym)
    hourly = fetch.frame_for(fetch.download([sym], period="7d", interval="1h"), sym)
    c = _coin(sym, tk, name, daily, hourly)
    if not c:
        raise RuntimeError("Yahoo returned no prices for " + tk)
    px = c["price"]
    dc = daily["Close"].dropna()
    ma50 = float(dc.tail(50).mean()) if len(dc) >= 50 else None
    ma200 = float(dc.tail(200).mean()) if len(dc) >= 200 else None
    rsi = _rsi(dc)
    full = daily.iloc[:-1].tail(14)
    swing = _r(((full["High"] - full["Low"]) / full["Close"]).mean() * 100, 1) if len(full) >= 5 else None
    pts: list[dict[str, str]] = []

    if c["trend"] == "up":
        pts.append({"k": "Trend", "tone": "up", "t": f"Uptrend. The price is above its 50-day average ({_usd(ma50)}), and that sits above the 200-day average ({_usd(ma200)})."})
    elif c["trend"] == "down":
        pts.append({"k": "Trend", "tone": "down", "t": f"Downtrend. The price is below its 50-day average ({_usd(ma50)}), and that sits below the 200-day average ({_usd(ma200)})."})
    elif ma50 and ma200:
        side = "above" if px > ma50 else "below"
        pts.append({"k": "Trend", "tone": "flat", "t": f"No clear trend. The price is {side} its 50-day average ({_usd(ma50)}) but the two averages disagree (200-day: {_usd(ma200)})."})
    else:
        pts.append({"k": "Trend", "tone": "flat", "t": "Not enough history yet for a trend read."})

    if rsi is not None:
        if rsi >= 70:
            m = ("up", f"Stretched to the upside. The 14-day strength reading is {rsi:.0f} out of 100; above 70 means the run has been fast.")
        elif rsi <= 30:
            m = ("down", f"Stretched to the downside. The 14-day strength reading is {rsi:.0f} out of 100; below 30 means the selling has been heavy.")
        elif rsi >= 55:
            m = ("up", f"Buyers have the edge. The 14-day strength reading is {rsi:.0f} out of 100 (50 is balanced).")
        elif rsi <= 45:
            m = ("down", f"Sellers have the edge. The 14-day strength reading is {rsi:.0f} out of 100 (50 is balanced).")
        else:
            m = ("flat", f"Balanced. The 14-day strength reading is {rsi:.0f} out of 100, close to the middle.")
        pts.append({"k": "Momentum", "tone": m[0], "t": m[1]})

    ch, lo, hi = c.get("chg_24h"), c.get("lo_24h"), c.get("hi_24h")
    if ch is not None and lo and hi and hi > lo:
        pos = (px - lo) / (hi - lo)
        where = "near the top" if pos >= 0.7 else "near the bottom" if pos <= 0.3 else "in the middle"
        pts.append({"k": "Last 24 hours", "tone": "up" if ch > 0.05 else "down" if ch < -0.05 else "flat",
                    "t": f"{'Up' if ch > 0 else 'Down'} {abs(ch):.2f}% and trading {where} of the day's range ({_usd(lo)} to {_usd(hi)})."})

    v = c.get("volume_vs_avg")
    if v is not None:
        word = "Busy" if v >= 1.5 else "Quiet" if v <= 0.6 else "Normal"
        note = " Big moves on busy volume carry more weight." if v >= 1.5 else " Moves on thin volume are easier to reverse." if v <= 0.6 else ""
        pts.append({"k": "Volume", "tone": "up" if v >= 1.5 else "flat", "t": f"{word}. The last 24 hours traded {v:.1f} times the 30-day average.{note}"})

    d30 = daily.tail(30)
    if len(d30) >= 20:
        a, b = d30.iloc[:len(d30) // 2], d30.iloc[len(d30) // 2:]
        hh, hl = float(b["High"].max()) > float(a["High"].max()), float(b["Low"].min()) > float(a["Low"].min())
        if hh and hl:
            shp = ("up", "Higher highs and higher lows over the last 30 days: each push and each dip has ended above the one before.")
        elif not hh and not hl:
            shp = ("down", "Lower highs and lower lows over the last 30 days: each bounce and each dip has ended below the one before.")
        elif hh:
            shp = ("flat", "A widening range over the last 30 days: a higher high but also a lower low. Swings are getting bigger in both directions.")
        else:
            shp = ("flat", "A tightening range over the last 30 days: a lower high and a higher low. The price is coiling into a smaller band.")
        pts.append({"k": "Chart shape", "tone": shp[0], "t": shp[1]})

    if swing:
        pts.append({"k": "Typical swing", "tone": "flat", "t": f"A normal day has covered about {swing:.1f}% from low to high lately, roughly {_usd(px * swing / 100)} at this price."})

    cand: list[tuple[str, float | None]] = [
        ("24-hour high", hi), ("24-hour low", lo),
        ("7-day high", _r(hourly["High"].max(), 8) if hourly is not None else None), ("7-day low", _r(hourly["Low"].min(), 8) if hourly is not None else None),
        ("30-day high", _r(daily["High"].tail(30).max(), 8)), ("30-day low", _r(daily["Low"].tail(30).min(), 8)),
        ("50-day average", ma50), ("200-day average", ma200), ("1-year high", c.get("hi_52w")), ("1-year low", c.get("lo_52w"))]
    uniq: list[tuple[str, float]] = []
    for n, p in cand:                                    # a 7-day high that is also the 24-hour high is one level, not two
        if p and not any(abs(p - q) <= q * 0.0001 for _, q in uniq):
            uniq.append((n, float(p)))
    levels = sorted(({"name": n, "price": p, "dist": _pct(p, px)} for n, p in uniq), key=lambda x: -x["price"])
    above = [l for l in levels if l["price"] > px * 1.0005]
    below = [l for l in levels if l["price"] < px * 0.9995]
    if above or below:
        bits = []
        if above:
            bits.append(f"the nearest level above is the {above[-1]['name']} at {_usd(above[-1]['price'])} ({above[-1]['dist']:+.1f}%)")
        if below:
            bits.append(f"the nearest below is the {below[0]['name']} at {_usd(below[0]['price'])} ({below[0]['dist']:+.1f}%)")
        t = "; ".join(bits)
        pts.append({"k": "Levels", "tone": "flat", "t": t[0].upper() + t[1:] + "."})

    if ma50 and c["trend"] in ("up", "down"):
        pts.append({"k": "What would change it", "tone": "flat",
                    "t": f"A daily close {'below' if c['trend'] == 'up' else 'back above'} the 50-day average ({_usd(ma50)}) would break the {'uptrend' if c['trend'] == 'up' else 'downtrend'} pattern described above."})

    trend_w = {"up": "Uptrend", "down": "Downtrend", "mixed": "No clear trend"}[c["trend"]]
    mom_w = "" if rsi is None else (", stretched higher" if rsi >= 70 else ", heavily sold" if rsi <= 30 else ", buyers have the edge" if rsi >= 55 else ", sellers have the edge" if rsi <= 45 else ", momentum balanced")
    c.pop("spark", None)
    ma = dc.rolling(50).mean()
    d90 = dc.tail(90)
    hc = hourly["Close"].dropna() if hourly is not None else pd.Series(dtype=float)
    chart = {"d90": {"t": [str(i)[:10] for i in d90.index], "c": [_r(v, 8) for v in d90.tolist()], "ma50": [_r(v, 8) for v in ma.tail(90).tolist()]},
             "h7": {"t": [i.isoformat() for i in hc.index], "c": [_r(v, 8) for v in hc.tolist()]}}
    return {"chart": chart, "stocktwits": tk + ".X", "as_of": datetime.now(timezone.utc).isoformat(timespec="seconds"), "coin": c, "headline": trend_w + mom_w,
            "rsi": rsi, "swing_pct": swing, "points": pts, "levels": levels}
