"""Gamma map: where option positions sit, strike by strike, beside the price of any US stock or ETF.

No model calls and no paid data. Everything is arithmetic on Yahoo's delayed option chains:
  - Gamma per contract is Black-Scholes with each option's own implied vol (the same formula as gamma.py).
  - Sign follows the public convention: dealers are taken to be long the calls and short the puts that customers
    trade. That is an assumption, not a measurement: nobody outside the dealers sees their real books.
  - Open interest is as of the previous close, and prices are about 15 minutes behind. There is no trade tape here,
    so this cannot say who bought or sold today.
Each strike's number is the dollars of stock dealers would have to trade for a 1% move in the price.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from typing import Any

import numpy as np
import pandas as pd
import yfinance as yf

from . import fetch
from .gamma import _gex, _last

log = logging.getLogger(__name__)

ALIAS = {"SPX": "^SPX", "NDX": "^NDX", "RUT": "^RUT", "VIX": "^VIX"}
MAX_DAYS = 45            # how far out expiries are read
NEAREST = 6              # the first expiries are always read; after them only the last expiry of each week
MAX_EXPIRIES = 12
WINDOW = 0.20            # strikes within 20% of the price
BUCKETS = (("near", 0), ("week", 7), ("month", 35), ("all", MAX_DAYS))

_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_locks: dict[str, threading.Lock] = {}
_gate = threading.Semaphore(2)          # at most two names are read from Yahoo at once


def _expiries(tk: yf.Ticker, today: date) -> list[tuple[str, int]]:
    out = []
    for e in tk.options or ():
        dte = (date.fromisoformat(e) - today).days
        if 0 <= dte <= MAX_DAYS:
            out.append((e, dte))
    week = lambda x: date.fromisoformat(x[0]).isocalendar()[:2]  # noqa: E731
    last_of_week = {week(x): x for x in out}                    # the weekly or monthly expiry: a Friday, or Thursday before a holiday
    keep = out[:NEAREST] + [x for x in out[NEAREST:] if last_of_week[week(x)] == x]
    return keep[:MAX_EXPIRIES]


def _one(tk: yf.Ticker, exp: str, dte: int, spot: float, hours_left: float) -> pd.DataFrame | None:
    ch = None
    for _ in range(2):                              # Yahoo now and then answers an expiry with nothing: ask once more
        try:
            ch = tk.option_chain(exp)
            if ch is not None and ch.calls is not None and ch.puts is not None:
                break
        except Exception:  # noqa: BLE001
            ch = None
        time.sleep(0.4)
    if ch is None or ch.calls is None or ch.puts is None:
        return None
    days = dte + hours_left / 24
    frames = []
    for side, d in (("C", ch.calls), ("P", ch.puts)):
        d = d[(d.strike > spot * (1 - WINDOW)) & (d.strike < spot * (1 + WINDOW))]
        if d.empty:
            continue
        frames.append(pd.DataFrame({"exp": exp, "dte": dte, "side": side, "K": d.strike.values.astype(float),
                                    "oi": d.openInterest.fillna(0).values.astype(float), "vol": d.volume.fillna(0).values.astype(float),
                                    "T": days / 365, "iv": d.impliedVolatility.fillna(0).values.astype(float)}))
    if not frames:
        return None
    df = pd.concat(frames, ignore_index=True)
    good = df.iv[(df.iv > 0.03) & (df.iv < 4)]
    fallback = float(good.median()) if len(good) else 0.35      # a contract with no usable vol borrows its expiry's typical one
    df["iv"] = np.where((df.iv > 0.03) & (df.iv < 4), df.iv, fallback)
    return df


def _flip(df: pd.DataFrame, spot: float) -> float | None:
    """The price where the net number changes sign, nearest to today's price."""
    if df.empty:
        return None
    lv = np.linspace(spot * 0.88, spot * 1.12, 97)
    vals = [float(_gex(df, x).sum()) for x in lv]
    flips = [(lv[i] + lv[i + 1]) / 2 for i in range(len(lv) - 1) if (vals[i] < 0) != (vals[i + 1] < 0)]
    return round(min(flips, key=lambda x: abs(x - spot)), 2) if flips else None


def _regime(net: float, gross: float) -> str:
    r = net / gross if gross else 0.0
    return "strong_pos" if r >= 0.4 else "pos" if r >= 0.12 else "strong_neg" if r <= -0.4 else "neg" if r <= -0.12 else "mixed"


def _bucket(df: pd.DataFrame, spot: float) -> dict[str, Any]:
    g = df.groupby(["K", "side"]).agg(gex=("gex", "sum"), oi=("oi", "sum"), vol=("vol", "sum")).unstack("side").fillna(0.0)
    col = lambda a, s: g[(a, s)] if (a, s) in g.columns else pd.Series(0.0, index=g.index)  # noqa: E731
    t = pd.DataFrame({"c": col("gex", "C"), "p": col("gex", "P"), "coi": col("oi", "C"), "poi": col("oi", "P"),
                      "cv": col("vol", "C"), "pv": col("vol", "P")})
    t["n"] = t.c + t.p
    t["g"] = t.c - t.p                                  # puts are negative: this is the size of both sides together
    net, gross = float(t.n.sum()), float(t.g.sum())
    top = float(t.g.max()) if len(t) else 0.0
    shown = t[t.g >= top * 0.012] if top > 0 else t.iloc[0:0]
    if len(shown) > 70:                                 # a busy index chain: keep the 70 heaviest strikes
        shown = shown.loc[shown.g.nlargest(70).index].sort_index()
    above, below = t[t.index >= spot], t[t.index <= spot]
    ceiling = float(above.c.idxmax()) if len(above) and above.c.max() > 0 else None
    floor = float(below.p.idxmin()) if len(below) and below.p.min() < 0 else None
    near = t[(t.index > spot * 0.97) & (t.index < spot * 1.03)]
    magnet = float(near.g.idxmax()) if len(near) and near.g.max() > 0 else None
    cv, pv = float(t.cv.sum()), float(t.pv.sum())
    return {
        "net": round(net), "gross": round(gross), "calls": round(float(t.c.sum())), "puts": round(float(t.p.sum())),
        "regime": _regime(net, gross), "flip": _flip(df, spot), "ceiling": ceiling, "floor": floor, "magnet": magnet,
        "call_oi": int(t.coi.sum()), "put_oi": int(t.poi.sum()), "call_vol": int(cv), "put_vol": int(pv),
        "pc_oi": round(float(t.poi.sum()) / float(t.coi.sum()), 2) if t.coi.sum() else None,
        "strikes": [[float(k), round(float(r.c)), round(float(r.p)), int(r.coi), int(r.poi)] for k, r in shown.iterrows()],
    }


def _grid(df: pd.DataFrame, spot: float, exps: list[tuple[str, int]]) -> dict[str, Any]:
    """Net number by expiry and strike, for the heaviest strikes near the price."""
    tot = df.assign(a=df.gex.abs()).groupby("K").a.sum()
    tot = tot[(tot.index > spot * 0.9) & (tot.index < spot * 1.1)]
    ks = sorted(tot.nlargest(13).index.tolist())
    piv = df[df.K.isin(ks)].groupby(["exp", "K"]).gex.sum().unstack("K").reindex(columns=ks).fillna(0.0)
    return {"strikes": [float(k) for k in ks], "rows": [[round(float(v)) for v in piv.loc[e].values] if e in piv.index else [0] * len(ks) for e, _ in exps]}


def _candles(tk: yf.Ticker) -> list[list[Any]]:
    try:
        h = tk.history(period="6mo", interval="1d", auto_adjust=False)
    except Exception:  # noqa: BLE001
        return []
    h = h.dropna(subset=["Open", "High", "Low", "Close"])
    return [[ix.strftime("%Y-%m-%d"), round(float(r.Open), 2), round(float(r.High), 2), round(float(r.Low), 2), round(float(r.Close), 2), int(r.Volume or 0)]
            for ix, r in h.iterrows()]


def build(sym: str) -> dict[str, Any]:
    ysym = ALIAS.get(sym, sym)
    spot, prev = _last(ysym)
    if not spot:
        return {"status": "none", "symbol": sym, "why": "quote"}
    tk = yf.Ticker(ysym)
    now = fetch.now_et()
    state = fetch.market_state()
    hours_left = max(0.5, 16 - (now.hour + now.minute / 60)) if state == "open" else 6.5
    try:
        exps = _expiries(tk, now.date())
    except Exception:  # noqa: BLE001
        exps = []
    if not exps:
        return {"status": "none", "symbol": sym, "why": "options", "price": round(spot, 2)}
    with ThreadPoolExecutor(max_workers=4) as pool:
        parts = list(pool.map(lambda x: _one(tk, x[0], x[1], spot, hours_left), exps))
    got = [(e, p) for e, p in zip(exps, parts) if p is not None and len(p)]
    if not got:
        return {"status": "none", "symbol": sym, "why": "options", "price": round(spot, 2)}
    exps = [e for e, _ in got]
    df = pd.concat([p for _, p in got], ignore_index=True)
    df["gex"] = _gex(df, spot)
    if float(df.oi.sum()) < 2000 or df[df.oi > 0].exp.nunique() < max(1, len(exps) // 3):
        # Yahoo sometimes publishes a chain with the contract counts blank (the S&P 500 index is one): no honest map from that
        return {"status": "none", "symbol": sym, "why": "oi", "price": round(spot, 2)}
    first = exps[0][1]
    buckets = {}
    for key, days in BUCKETS:
        part = df[df.dte == first] if key == "near" else df[df.dte <= days]
        if len(part) and float(part.oi.sum()) > 0:
            buckets[key] = {**_bucket(part, spot), "expiries": int(part.exp.nunique())}
    total_gross = float(df.gex.abs().sum()) or 1.0
    by_exp = []
    for e, dte in exps:
        part = df[df.exp == e]
        c, p = part[part.side == "C"], part[part.side == "P"]
        by_exp.append({"exp": e, "dte": dte, "net": round(float(part.gex.sum())), "calls": round(float(c.gex.sum())), "puts": round(float(p.gex.sum())),
                       "call_oi": int(c.oi.sum()), "put_oi": int(p.oi.sum()), "share": round(float(part.gex.abs().sum()) / total_gross * 100, 1)})
    return {
        "status": "ok", "symbol": sym, "price": round(spot, 2), "chg_pct": round((spot / prev - 1) * 100, 2) if prev else None,
        "state": state, "as_of": now.strftime("%Y-%m-%d %H:%M"), "first_expiry": exps[0][0], "first_dte": first,
        "last_expiry": exps[-1][0], "buckets": buckets, "by_exp": by_exp, "grid": _grid(df, spot, exps), "candles": _candles(tk),
    }


def read(sym: str) -> dict[str, Any]:
    sym = re.sub(r"[^A-Z0-9.\-]", "", str(sym).upper())[:12]
    if not sym:
        return {"status": "none", "symbol": sym, "why": "quote"}
    ttl = 600 if fetch.market_state() == "open" else 3600
    hit = _cache.get(sym)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    lock = _locks.setdefault(sym, threading.Lock())
    with lock:                                          # two people asking for the same name share one read
        hit = _cache.get(sym)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        with _gate:
            out = build(sym)
        if out.get("status") == "ok" or not hit:
            if len(_cache) >= 60:
                _cache.pop(min(_cache, key=lambda k: _cache[k][0]))
            _cache[sym] = (time.time() if out.get("status") == "ok" else time.time() - ttl + 120, out)   # a miss is retried after two minutes
        else:
            out = hit[1]                                # keep the last good read when Yahoo stumbles
        return out
