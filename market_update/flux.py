"""Crypto Flux: a live crypto research terminal.

One shared hub holds the upstream connections (Kraken spot WebSocket v2, optional Bybit linear derivatives, RSS news)
and fans the result out to every browser over one WebSocket. Nothing here needs a key, an account or a wallet.

What each number is:
  * trade flow  = Kraken spot trades, executed notional (price x base quantity) by the exchange-reported taker side.
                  It measures aggressor imbalance on this one venue. It says nothing about who traded or why.
  * book        = Kraken's displayed resting orders, checked against Kraken's CRC32 checksum on every update.
  * order blocks= zones inferred from closed candles by a fixed rule (see detect_order_blocks). Estimates, not orders.
  * derivatives = Bybit USDT perpetuals, kept apart from the USD spot figures.

Run it alone for development (no sign-in, this machine only):  python -m market_update.flux
"""
from __future__ import annotations

import asyncio
import hashlib
import heapq
import html
import json
import logging
import os
import re
import statistics
import time
import zlib
from collections import deque
from datetime import datetime, timezone
from decimal import Decimal
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Callable, Iterable
from xml.etree import ElementTree as ET

from fastapi import WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse

from . import flux_intel as fi

log = logging.getLogger("flux")

PAIRS = ["BTC/USD", "ETH/USD", "SOL/USD", "XRP/USD", "DOGE/USD", "ADA/USD", "LINK/USD", "AVAX/USD", "LTC/USD", "DOT/USD", "BCH/USD", "SUI/USD", "BNB/USD", "TRX/USD"]
INTERVALS = {"1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240, "1D": 1440}
WINDOWS = (60, 300, 900, 3600, 14400, 86400)
KRAKEN_WS = "wss://ws.kraken.com/v2"
KRAKEN_OHLC = "https://api.kraken.com/0/public/OHLC"
BYBIT_WS = "wss://stream.bybit.com/v5/public/linear"
BOOK_DEPTH = 500
LARGE_FLOOR_USD = 5_000          # the server keeps trades at or above this; the page applies the viewer's own threshold
FEEDS = [("Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml"), ("SEC", "https://www.sec.gov/news/pressreleases.rss"),
         ("CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/"), ("Cointelegraph", "https://cointelegraph.com/rss")]
NEWS_EVERY_S = 180
UA = "CryptoFlux/1.0 (RSS reader)"
WHALE_USD = 100_000              # one trade this large, on any venue, is listed as a large transaction
TOP_DEFAULT = ["BTC/USD", "ETH/USD", "BNB/USD", "XRP/USD", "SOL/USD"]
STABLES = {"usdt", "usdc", "dai", "usde", "usds", "fdusd", "pyusd", "usd1", "tusd", "busd", "usdd", "frax", "susde", "bsc-usd", "usdtb", "rlusd", "usdf", "usdg"}
VENUES = [("Kraken", "spot"), ("Coinbase", "spot"), ("Binance", "spot"), ("OKX", "spot"), ("Bybit", "perp")]
COINGECKO = "https://api.coingecko.com/api/v3"
LLAMA_STABLES = "https://stablecoins.llama.fi/stablecoincharts/all"
HEAT_EVERY_S = 15


# --------------------------------------------------------------------------- pure calculations (covered by tests)
def flow_window(trades: Iterable[tuple[float, int, float]], now: float, seconds: int, covered_from: float | None) -> dict[str, Any]:
    """Aggressive buy and sell notional over the last `seconds`. trades: (unix time, +1 buy / -1 sell, USD notional).
    pressure = (sell - buy) / (sell + buy); None when nothing traded. coverage_s is how much of the window we really
    hold: history we never received is reported as missing, never as zero."""
    start = now - seconds
    buy = sell = 0.0
    n = 0
    for ts, side, usd in trades:
        if ts < start or ts > now:
            continue
        n += 1
        if side > 0:
            buy += usd
        else:
            sell += usd
    tot = buy + sell
    cov = 0.0 if covered_from is None else max(0.0, min(float(seconds), now - covered_from))
    return {"buy": round(buy, 2), "sell": round(sell, 2), "delta": round(buy - sell, 2),
            "pressure": round((sell - buy) / tot, 6) if tot > 0 else None, "sell_excess": round(max(0.0, sell - buy), 2),
            "n": n, "coverage_s": round(cov, 1), "complete": cov >= seconds - 0.5}


def closed_candles(candles: list[dict[str, Any]], now: float, interval_min: int) -> list[dict[str, Any]]:
    """Only candles whose interval has fully elapsed. The forming candle is provisional and never feeds a signal."""
    return [c for c in candles if c["t"] + interval_min * 60 <= now]


def detect_order_blocks(candles: list[dict[str, Any]], interval_min: int, swing: int = 2, atr_n: int = 14, body_mult: float = 1.5,
                        vol_mult: float = 1.5, vol_n: int = 20, lookback: int = 10) -> list[dict[str, Any]]:
    """Estimated order blocks from CLOSED candles (dicts with t, o, h, l, c, v), walked forward one bar at a time so
    nothing uses data from its own future.

    A swing high is a bar whose high is above the `swing` bars on each side; it only exists once the right-hand bars
    have closed. A bullish break is a close above the latest confirmed, unbroken swing high with a real body of at
    least body_mult x the prior ATR and volume of at least vol_mult x the prior vol_n-bar average. The zone is the
    full range of the last bearish candle in the `lookback` bars before the break, drawn from the break's close.
    Bearish is the mirror image. Afterwards: a close through the far side invalidates (this wins), the first bar that
    overlaps the zone marks a retest."""
    zones: list[dict[str, Any]] = []
    hi_sw: tuple[float, int] | None = None
    lo_sw: tuple[float, int] | None = None
    step = interval_min * 60
    n = len(candles)
    for i in range(n):
        b = candles[i]
        for z in zones:                                    # 1. bars after the break update the zone's state
            if z["status"] == "invalidated":
                continue
            through = b["c"] < z["low"] if z["side"] == "bullish" else b["c"] > z["high"]
            if through:
                z["status"], z["invalidated_at"] = "invalidated", b["t"] + step
            elif z["status"] == "fresh" and b["l"] <= z["high"] and b["h"] >= z["low"]:
                z["status"], z["retested_at"] = "retested", b["t"] + step
        if i >= max(atr_n + 1, vol_n):                     # 2. does this close break a swing confirmed before it?
            trs = [max(candles[k]["h"] - candles[k]["l"], abs(candles[k]["h"] - candles[k - 1]["c"]), abs(candles[k]["l"] - candles[k - 1]["c"])) for k in range(i - atr_n, i)]
            atr = sum(trs) / atr_n
            vavg = sum(candles[k]["v"] for k in range(i - vol_n, i)) / vol_n
            body = abs(b["c"] - b["o"])
            strong = atr > 0 and vavg > 0 and body >= body_mult * atr and b["v"] >= vol_mult * vavg
            for side, sw in (("bullish", hi_sw), ("bearish", lo_sw)):
                if not sw:
                    continue
                broke = b["c"] > sw[0] if side == "bullish" else b["c"] < sw[0]
                if not broke:
                    continue
                if strong:
                    src = next((k for k in range(i - 1, max(-1, i - 1 - lookback), -1)
                                if (candles[k]["c"] < candles[k]["o"] if side == "bullish" else candles[k]["c"] > candles[k]["o"])), None)
                    if src is not None:
                        s = candles[src]
                        zones.append({"id": f"{side[:4]}-{interval_min}-{s['t']}", "side": side, "low": s["l"], "high": s["h"], "origin_t": s["t"],
                                      "confirmed_at": b["t"] + step, "break_t": b["t"], "swing_level": sw[0], "swing_t": candles[sw[1]]["t"],
                                      "body_atr": round(body / atr, 2), "volume_multiple": round(b["v"] / vavg, 2), "interval": interval_min,
                                      "status": "fresh", "retested_at": None, "invalidated_at": None,
                                      "rule": f"Close {'above' if side == 'bullish' else 'below'} the last confirmed swing {'high' if side == 'bullish' else 'low'} "
                                              f"with a body {body / atr:.1f}x ATR({atr_n}) and volume {b['v'] / vavg:.1f}x the {vol_n}-bar average; zone is the last "
                                              f"{'bearish' if side == 'bullish' else 'bullish'} candle in the {lookback} bars before it."})
                if side == "bullish":                      # broken either way: it is no longer an unbroken swing
                    hi_sw = None
                else:
                    lo_sw = None
        j = i - swing                                      # 3. the bar `swing` back is now confirmed as a swing, or not
        if j >= swing:
            c = candles[j]
            if all(c["h"] > candles[k]["h"] for k in range(j - swing, j + swing + 1) if k != j):
                hi_sw = (c["h"], j)
            if all(c["l"] < candles[k]["l"] for k in range(j - swing, j + swing + 1) if k != j):
                lo_sw = (c["l"], j)
    return zones


def book_checksum(asks: list[tuple[Decimal, Decimal]], bids: list[tuple[Decimal, Decimal]], price_prec: int, qty_prec: int) -> int:
    """Kraken v2 book checksum: top ten asks (lowest first) then top ten bids (highest first); each price and
    quantity written at the pair's precision with the decimal point and leading zeros removed; CRC32 of the lot."""
    def fmt(x: Decimal, prec: int) -> str:
        return f"{x:.{prec}f}".replace(".", "").lstrip("0")
    s = "".join(fmt(p, price_prec) + fmt(q, qty_prec) for p, q in asks[:10]) + "".join(fmt(p, price_prec) + fmt(q, qty_prec) for p, q in bids[:10])
    return zlib.crc32(s.encode())


TOPICS = [  # (key, label, category, pattern)
    ("rates", "Interest rates", "Macro", r"\b(fomc|federal reserve|fed\b|rate (cut|hike|decision)|interest rates?|inflation|cpi|pce|powell|treasury yields?|jobs report|payrolls)\b"),
    ("etf", "ETFs", "Market", r"\b(etfs?|exchange[- ]traded (fund|product)s?)\b"),
    ("outage", "Exchange outage", "Security", r"\b(outage|halts? (trading|withdrawals)|withdrawals? (paused|suspended|halted)|downtime)\b"),
    ("exploit", "Exploit or hack", "Security", r"\b(hack(ed|ers?)?|exploit(ed)?|drain(ed)?|stolen|breach|phishing|rug ?pull|attack(er)?s?)\b"),
    ("depeg", "Stablecoin depeg", "Security", r"\b(de-?peg(ged|s)?|loses? (its )?peg)\b"),
    ("regulation", "Regulation", "Regulation", r"\b(sec\b|cftc|regulat(or|ors|ion|ory)|lawsuit|sues?|charged|enforcement|settle(s|ment)|legislation|\bbill\b|congress|senate|mica|sanction(s|ed)?|ban(s|ned)?)\b"),
    ("unlock", "Token unlock", "Market", r"\b(token unlocks?|unlock(s|ing)? \d|vesting)\b"),
    ("jobs", "Jobs and inflation data", "Macro", r"\b(unemployment|jobless claims|nonfarm|consumer prices|producer prices|gdp)\b"),
    ("exchange", "Exchange news", "Market", r"\b(binance|coinbase|kraken|okx|bybit|bitfinex|delist(s|ed|ing)?|listing)\b"),
    ("institution", "Institutional money", "Market", r"\b(institutional|blackrock|fidelity|microstrategy|treasury (company|firm|strategy)|corporate treasur\w+|hedge funds?|pension|sovereign wealth|buys? \$?\d[\d.,]* ?(million|billion|btc|bitcoin))\b"),
    ("geopolitics", "Geopolitics", "Macro", r"\b(war|tariffs?|ceasefire|invasion|missiles?|geopolitic\w*|trade deal|embargo)\b"),
]
ASSETS = [("BTC", r"\b(bitcoin|btc)\b"), ("ETH", r"\b(ethereum|ether|eth)\b"), ("SOL", r"\b(solana|sol)\b"), ("XRP", r"\b(xrp|ripple)\b"),
          ("DOGE", r"\b(dogecoin|doge)\b"), ("ADA", r"\b(cardano|ada)\b"), ("LINK", r"\b(chainlink)\b"), ("AVAX", r"\b(avalanche|avax)\b"),
          ("LTC", r"\b(litecoin|ltc)\b"), ("DOT", r"\b(polkadot)\b"), ("BCH", r"\b(bitcoin cash|bch)\b"), ("SUI", r"\b(sui)\b"), ("BNB", r"\b(bnb|binance coin)\b"), ("TRX", r"\b(tron|trx)\b")]
_TOPIC_RX = [(k, l, c, re.compile(p, re.I)) for k, l, c, p in TOPICS]
_ASSET_RX = [(a, re.compile(p, re.I)) for a, p in ASSETS]
_CRYPTO_RX = re.compile(r"\b(crypto(currency|currencies)?|digital assets?|stablecoins?|blockchain|bitcoin|token(s|ized)?|defi)\b", re.I)


def tag_news(title: str, summary: str, source: str) -> dict[str, Any]:
    """Keyword rules, all inspectable: which topics and assets a headline names, and one line on why it may matter.
    'May matter' is about subject matter only; it is not a claim that the market reacted."""
    text = f"{title}. {summary}"
    topics = [(k, l, c) for k, l, c, rx in _TOPIC_RX if rx.search(title)]      # the headline decides the topic; summaries wander
    assets = [a for a, rx in _ASSET_RX if rx.search(text)]
    official = source in ("Federal Reserve", "SEC")
    if official and not topics:
        topics = [("rates", "Interest rates", "Macro")] if source == "Federal Reserve" else [("regulation", "Regulation", "Regulation")]
    order = ["Security", "Regulation", "Macro", "Market"]
    cat = min((c for _, _, c in topics), key=order.index) if topics else "Market"
    names = [l for _, l, _ in topics]
    if names:
        why = f"Mentions {', '.join(n.lower() for n in names[:2])}" + (f" and names {', '.join(assets[:3])}" if assets else "") + "."
    elif assets:
        why = f"Names {', '.join(assets[:3])}."
    else:
        why = "General market news; no tracked topic or asset named."
    if official and not _CRYPTO_RX.search(text) and not assets:
        why = why[:-1] + "; an official release that does not mention crypto directly."
    return {"category": cat, "topics": names, "assets": assets, "why": why, **fi.news_impact(title, names, source)}


def _title_key(title: str) -> frozenset[str]:
    return frozenset(w for w in re.findall(r"[a-z0-9]+", title.lower()) if len(w) > 2 and w not in {"the", "and", "for", "with", "from", "that", "this", "are", "was", "has", "its"})


def dedupe_news(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Same link, or titles sharing at least 80% of their words, count as one story. The earliest stays and lists
    the other outlets that carried it."""
    out: list[dict[str, Any]] = []
    for it in sorted(items, key=lambda x: x.get("ts") or 0):
        key = _title_key(it["title"])
        hit = None
        for o in out:
            ok = o["_key"]
            if it["url"] == o["url"] or (key and ok and len(key & ok) / len(key | ok) >= 0.8):
                hit = o
                break
        if hit:
            if it["source"] != hit["source"] and it["source"] not in hit["also"]:
                hit["also"].append(it["source"])
            continue
        out.append({**it, "_key": key, "also": []})
    for o in out:
        o.pop("_key", None)
    return sorted(out, key=lambda x: x.get("ts") or 0, reverse=True)


def parse_feed(xml_text: str | bytes, source: str) -> list[dict[str, Any]]:
    """RSS 2.0 or Atom into plain records. Markup is stripped; only http(s) links are kept; documents that declare
    entities are refused."""
    raw = xml_text.encode("utf-8") if isinstance(xml_text, str) else xml_text
    raw = raw.lstrip(b"\xef\xbb\xbf \t\r\n")
    if b"<!ENTITY" in raw:
        raise ValueError("feed declares entities")
    root = ET.fromstring(raw)
    out = []
    strip = lambda s: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", " ", s or ""))).strip()  # noqa: E731
    local = lambda t: t.rsplit("}", 1)[-1]  # noqa: E731
    for node in root.iter():
        if local(node.tag) not in ("item", "entry"):
            continue
        f: dict[str, str] = {}
        for ch in node:
            k = local(ch.tag)
            if k == "link":
                f.setdefault("link", (ch.text or "").strip() or ch.attrib.get("href", ""))
            elif k in ("title", "description", "summary", "pubDate", "published", "updated", "date", "guid", "id"):
                f.setdefault(k, ch.text or "")
        title, url = strip(f.get("title", "")), f.get("link", "").strip()
        if not title or not re.match(r"^https?://", url):
            continue
        when = f.get("pubDate") or f.get("published") or f.get("updated") or f.get("date") or ""
        ts = None
        try:
            ts = parsedate_to_datetime(when).timestamp() if when and not when[:4].isdigit() else datetime.fromisoformat(when.replace("Z", "+00:00")).timestamp()
        except Exception:  # noqa: BLE001
            ts = None
        summary = strip(f.get("description") or f.get("summary") or "")[:400]
        out.append({"id": hashlib.sha1(url.encode()).hexdigest()[:16], "title": title[:240], "url": url, "source": source, "ts": ts, **tag_news(title, summary, source)})
    return out


def reaction(candles: list[dict[str, Any]], interval_min: int, ts: float, now: float) -> dict[str, Any]:
    """Price change 5, 15 and 60 minutes after a headline, from closed candles only. 'pending' until the interval has
    elapsed, None where the candles do not cover it. Timing alone does not show the headline caused the move."""
    step = interval_min * 60
    by_t = {c["t"]: c for c in candles}
    base = by_t.get(int(ts // step) * step)
    out: dict[str, Any] = {}
    for label, mins in (("5m", 5), ("15m", 15), ("1h", 60)):
        t1 = ts + mins * 60
        bar = by_t.get(int(t1 // step) * step)
        if now < int(t1 // step) * step + step:
            out[label] = "pending"
        elif not base or not bar or not base["c"]:
            out[label] = None
        else:
            out[label] = round((bar["c"] / base["c"] - 1) * 100, 2)
    return out


# --------------------------------------------------------------------------- the hub
class PairState:
    def __init__(self) -> None:
        self.trades: deque[tuple[float, int, float, float, float, int]] = deque()      # ts, side, usd, price, qty, id  (last 65 minutes)
        self.last_id = 0
        self.covered_from: float | None = None
        self.gaps = 0
        self.minutes: dict[int, list[float]] = {}                                      # minute -> [buy usd, sell usd], 24 hours
        self.large: deque[dict[str, Any]] = deque(maxlen=300)
        self.big_1h: deque[tuple[float, int, float]] = deque(maxlen=2000)             # ts, side, usd for trades of WHALE_USD or more
        self.ticker: dict[str, Any] = {}
        self.spark: list[float] = []
        self.prec = (1, 8)


class Hub:
    def __init__(self) -> None:
        self.pairs: dict[str, PairState] = {p: PairState() for p in PAIRS}
        self.candles: dict[tuple[str, int], list[dict[str, Any]]] = {}
        self.zones: dict[tuple[str, int], tuple[int, list[dict[str, Any]]]] = {}
        self.books: dict[str, dict[str, Any]] = {}
        self.want_book: dict[str, float] = {}
        self.want_ohlc: dict[tuple[str, int], float] = {}
        self.sub_book: set[str] = set()
        self.seeded: dict[tuple[str, int], float] = {}
        self.resync_rev = 0
        self.ws: Any = None
        self.health: dict[str, dict[str, Any]] = {k: {"ok": None, "last": None, "delay_ms": None, "note": "starting"} for k in
                                                  ("Kraken trades", "Kraken book", "Kraken candles", "Bybit derivatives", *(f"News: {n}" for n, _ in FEEDS))}
        self.news: list[dict[str, Any]] = []
        self.news_rev = 0
        self._feed_cache: dict[str, dict[str, Any]] = {}
        self.deriv: dict[str, dict[str, Any]] = {}
        self.liqs: dict[str, deque[dict[str, Any]]] = {}
        self.oi_hist: dict[str, deque[tuple[float, float]]] = {}
        self.started = False
        self.started_at = time.time()
        self._rest_lock = asyncio.Lock()
        self._rest_last = 0.0
        self.bybit_on = os.environ.get("MU_FLUX_BYBIT", "1") != "0"
        self.venues_on = os.environ.get("MU_FLUX_VENUES", "1") != "0"
        self.top: list[str] = list(TOP_DEFAULT)
        self.viewed: dict[str, float] = {}
        self.venue: dict[tuple[str, str], dict[str, Any]] = {}                        # (venue, base) -> {"minutes": {}, "from": ts}
        self.whales: deque[dict[str, Any]] = deque(maxlen=400)
        self.whale_rev = 0
        self.heat: dict[str, deque[dict[str, Any]]] = {}
        self.heat_step: dict[str, float] = {}
        self.market: dict[str, Any] = {"ranks": [], "sectors": [], "stables": None}
        self._intel: dict[str, tuple[float, dict[str, Any]]] = {}
        self._bt: dict[tuple[str, int], tuple[int, dict[str, Any]]] = {}
        self._scan: tuple[float, list[dict[str, Any]]] = (0.0, [])
        self.targets = fi.TargetLog(Path(__file__).resolve().parent.parent / "data" / "flux_targets.json")
        for k, note in (("Coinbase trades", "starting"), ("Binance trades", "starting"), ("OKX trades", "starting"), ("Rankings: CoinGecko", "starting"), ("Stablecoin supply: DefiLlama", "starting")):
            self.health[k] = {"ok": None, "last": None, "delay_ms": None, "note": note}

    def start(self) -> None:
        if self.started:
            return
        self.started = True
        self.started_at = time.time()
        loop = asyncio.get_running_loop()
        for coro in (self._kraken_loop(), self._news_loop(), self._bybit_loop(), self._janitor(), self._seed_sparks(), self._keep_loop(), self._heat_loop(),
                     self._intel_loop(), self._market_loop(), self._binance_loop(), self._coinbase_loop(), self._okx_loop()):
            loop.create_task(coro)

    def _ok(self, key: str, delay_ms: float | None = None, note: str = "") -> None:
        self.health[key] = {"ok": True, "last": time.time(), "delay_ms": None if delay_ms is None else round(delay_ms), "note": note}

    def _bad(self, key: str, note: str) -> None:
        h = self.health[key]
        self.health[key] = {"ok": False, "last": h.get("last"), "delay_ms": h.get("delay_ms"), "note": note[:160]}

    # ---- Kraken REST: historical candles
    async def _rest_ohlc(self, pair: str, interval: int) -> list[dict[str, Any]]:
        import requests
        base, quote = pair.split("/")
        rest = {"BTC": "XBT", "DOGE": "XDG"}.get(base, base) + quote
        async with self._rest_lock:                       # one public REST call a second, shared by everyone
            wait = 1.0 - (time.time() - self._rest_last)
            if wait > 0:
                await asyncio.sleep(wait)
            self._rest_last = time.time()

            def get() -> Any:
                return requests.get(KRAKEN_OHLC, params={"pair": rest, "interval": interval}, headers={"User-Agent": UA}, timeout=12).json()
            for attempt in range(3):
                try:
                    j = await asyncio.to_thread(get)
                except Exception as e:  # noqa: BLE001
                    log.warning("kraken ohlc %s %s: %s", pair, interval, e)
                    await asyncio.sleep(2 + attempt * 3)
                    continue
                if j.get("error"):
                    if any("Rate limit" in e or "Too many" in e for e in j["error"]):
                        await asyncio.sleep(5 + attempt * 10)
                        continue
                    raise RuntimeError(str(j["error"]))
                rows = next(v for k, v in j["result"].items() if k != "last")
                return [{"t": int(r[0]), "o": float(r[1]), "h": float(r[2]), "l": float(r[3]), "c": float(r[4]), "v": float(r[6])} for r in rows]
        raise RuntimeError("Kraken OHLC did not answer")

    async def series(self, pair: str, interval: int) -> list[dict[str, Any]]:
        key = (pair, interval)
        self.want_ohlc[key] = time.time()
        if key not in self.candles:
            try:
                rows = await self._rest_ohlc(pair, interval)
                self.seeded[key] = time.time() - 0.3          # trades after this moment are added to the forming candle
                self.candles[key] = rows
                self._ok("Kraken candles", note=f"{pair} {interval}m history loaded; live bars built from trades")
            except Exception as e:  # noqa: BLE001
                self._bad("Kraken candles", f"history for {pair} failed: {e}")
                self.candles[key] = []
        await self._sync_subs()
        return self.candles[key]

    async def _seed_sparks(self) -> None:
        for p in PAIRS:
            try:
                rows = await self._rest_ohlc(p, 60)
                self.pairs[p].spark = [r["c"] for r in rows[-24:]]
            except Exception as e:  # noqa: BLE001
                log.info("spark %s: %s", p, e)

    # ---- Kraken WebSocket
    async def _send(self, obj: dict[str, Any]) -> None:
        if self.ws is not None:
            try:
                await self.ws.send(json.dumps(obj))
            except Exception:  # noqa: BLE001
                pass

    async def _sync_subs(self) -> None:
        """Bring the upstream book and candle subscriptions in line with what viewers are looking at."""
        if self.ws is None:
            return
        for p in list(self.want_book):
            if p not in self.sub_book:
                self.sub_book.add(p)
                await self._send({"method": "subscribe", "params": {"channel": "book", "symbol": [p], "depth": BOOK_DEPTH}})

    async def _janitor(self) -> None:
        while True:
            await asyncio.sleep(30)
            now = time.time()
            for p, at in list(self.want_book.items()):
                if now - at > 90:                              # nobody has looked at this book for a while
                    self.want_book.pop(p, None)
                    self.sub_book.discard(p)
                    self.books.pop(p, None)
                    await self._send({"method": "unsubscribe", "params": {"channel": "book", "symbol": [p], "depth": BOOK_DEPTH}})
            for key, at in list(self.want_ohlc.items()):
                if now - at > 900:
                    self.want_ohlc.pop(key, None)
                    self.candles.pop(key, None)
                    self.seeded.pop(key, None)
                    self.zones.pop(key, None)
            for st in self.pairs.values():
                cut = int(now // 60) - 1440
                for m in [m for m in st.minutes if m < cut]:
                    del st.minutes[m]
            for v in self.venue.values():
                cut = int(now // 60) - 1440
                for m in [m for m in v["minutes"] if m < cut]:
                    del v["minutes"][m]

    async def _kraken_loop(self) -> None:
        import websockets
        backoff = 1.0
        while True:
            try:
                async with websockets.connect(KRAKEN_WS, ping_interval=20, ping_timeout=20, max_size=8 * 2 ** 20) as ws:
                    self.ws = ws
                    self.sub_book.clear()
                    self.books.clear()
                    await self._send({"method": "subscribe", "params": {"channel": "instrument", "snapshot": True}})
                    await self._send({"method": "subscribe", "params": {"channel": "ticker", "symbol": PAIRS, "event_trigger": "trades"}})
                    await self._send({"method": "subscribe", "params": {"channel": "trade", "symbol": PAIRS, "snapshot": True}})
                    await self._sync_subs()
                    backoff = 1.0
                    while True:
                        raw = await asyncio.wait_for(ws.recv(), timeout=15)        # Kraken heartbeats every second: 15 s of silence is a dead link
                        self._on_kraken(json.loads(raw, parse_float=Decimal))
            except Exception as e:  # noqa: BLE001
                note = f"reconnecting after: {type(e).__name__} {e}"[:140]
                for k in ("Kraken trades", "Kraken book", "Kraken candles"):
                    self._bad(k, note)
                log.warning("kraken ws: %s", note)
            finally:
                self.ws = None
            await asyncio.sleep(backoff)
            backoff = min(30.0, backoff * 2)

    @staticmethod
    def _ts(s: str) -> float:
        return datetime.fromisoformat(re.sub(r"(\.\d{6})\d+", r"\1", s).replace("Z", "+00:00")).timestamp()

    def _on_kraken(self, m: dict[str, Any]) -> None:
        ch = m.get("channel")
        if ch == "heartbeat" or ch == "status":
            return
        if m.get("method") in ("subscribe", "unsubscribe"):
            if m.get("success") is False:
                err = str(m.get("error"))
                log.warning("kraken %s refused: %s", m.get("method"), err)
                if "limit" in err.lower():
                    self._bad("Kraken trades", "rate limited by Kraken: " + err)
            return
        data = m.get("data")
        if ch == "instrument":
            for p in (data or {}).get("pairs", []):
                if p["symbol"] in self.pairs:
                    self.pairs[p["symbol"]].prec = (int(p["price_precision"]), int(p["qty_precision"]))
        elif ch == "ticker":
            for d in data:
                st = self.pairs.get(d["symbol"])
                if st:
                    st.ticker = {k: float(d[k]) for k in ("bid", "ask", "last", "volume", "vwap", "low", "high", "change_pct") if d.get(k) is not None}
        elif ch == "trade":
            self._on_trades(data, m.get("type") == "snapshot")
        elif ch == "book":
            for d in data:
                self._on_book(d, m.get("type") == "snapshot")

    def _on_trades(self, data: list[dict[str, Any]], snapshot: bool) -> None:
        now = time.time()
        by_pair: dict[str, list[dict[str, Any]]] = {}
        for d in data:
            by_pair.setdefault(d["symbol"], []).append(d)
        for sym, rows in by_pair.items():
            st = self.pairs.get(sym)
            if not st:
                continue
            rows.sort(key=lambda r: int(r["trade_id"]))
            if snapshot:
                first_id, first_ts = int(rows[0]["trade_id"]), self._ts(rows[0]["timestamp"])
                if st.covered_from is None:
                    st.covered_from = first_ts
                elif first_id > st.last_id + 1:               # trades were missed while disconnected: coverage starts again
                    st.gaps += 1
                    st.covered_from = first_ts
                    st.trades.clear()
                    for key in [k for k in self.candles if k[0] == sym]:      # candles built from trades have a hole too: reload them
                        self.candles.pop(key, None)
                        self.seeded.pop(key, None)
                    self.resync_rev += 1
            for r in rows:
                tid = int(r["trade_id"])
                if tid <= st.last_id:                         # already counted (a snapshot overlaps what we hold)
                    continue
                st.last_id = tid
                ts, price, qty = self._ts(r["timestamp"]), float(r["price"]), float(r["qty"])
                side = 1 if r["side"] == "buy" else -1
                usd = price * qty
                st.trades.append((ts, side, usd, price, qty, tid))
                b = st.minutes.setdefault(int(ts // 60), [0.0, 0.0])
                b[0 if side > 0 else 1] += usd
                for key, rows in self.candles.items():
                    if key[0] == sym and ts > self.seeded.get(key, 0):
                        self._candle_trade(rows, key[1], ts, price, qty)
                if usd >= WHALE_USD:
                    st.big_1h.append((ts, side, usd))
                    if not snapshot:
                        self._whale("Kraken", "spot", sym.split("/")[0], ts, side, price, usd)
                if usd >= LARGE_FLOOR_USD:
                    st.large.append({"id": tid, "t": ts, "side": "buy" if side > 0 else "sell", "price": price, "qty": qty, "usd": round(usd, 2)})
                if not snapshot:
                    self._ok("Kraken trades", (now - ts) * 1000, "live")
            while st.trades and st.trades[0][0] < now - 3900:
                st.trades.popleft()
            if snapshot and self.health["Kraken trades"]["ok"] is not True:
                self._ok("Kraken trades", None, "connected; waiting for the next trade")

    def _on_book(self, d: dict[str, Any], snapshot: bool) -> None:
        sym = d["symbol"]
        if sym not in self.sub_book:
            return
        now = time.time()
        bk = self.books.get(sym)
        if snapshot or bk is None:
            bk = self.books[sym] = {"bids": {}, "asks": {}, "seen": {}, "ok": True, "bad": 0, "gone": deque(maxlen=40), "ts": now}
        for side in ("bids", "asks"):
            book = bk[side]
            for lv in d.get(side) or []:
                p, q = lv["price"], lv["qty"]
                if not isinstance(p, Decimal):
                    p, q = Decimal(str(p)), Decimal(str(q))
                if q == 0:
                    old = book.pop(p, None)
                    first = bk["seen"].pop((side, p), None)
                    if old is not None and first is not None:
                        self._maybe_wall_gone(sym, bk, side, p, old, now - first)
                else:
                    if p not in book:
                        bk["seen"][(side, p)] = now
                    book[p] = q
            if len(book) > BOOK_DEPTH:                         # Kraken: drop levels that fall out of the subscribed depth
                keep = sorted(book, reverse=(side == "bids"))[:BOOK_DEPTH]
                for p in set(book) - set(keep):
                    book.pop(p, None)
                    bk["seen"].pop((side, p), None)
        bk["ts"] = now
        want = d.get("checksum")
        if want is not None:
            st = self.pairs[sym]
            asks = heapq.nsmallest(10, bk["asks"].items())
            bids = heapq.nlargest(10, bk["bids"].items())
            if book_checksum(asks, bids, *st.prec) != int(want):
                bk["bad"] += 1
                bk["ok"] = False
                self._bad("Kraken book", f"{sym} checksum mismatch; taking a fresh snapshot")
                self.sub_book.discard(sym)                    # recover: drop the book and ask for a new snapshot
                self.books.pop(sym, None)
                asyncio.get_running_loop().create_task(self._resub_book(sym))
                return
            bk["ok"] = True
        stamp = d.get("timestamp")
        self._ok("Kraken book", (now - self._ts(stamp)) * 1000 if stamp else None, f"{sym} checksum verified")

    async def _resub_book(self, sym: str) -> None:
        await self._send({"method": "unsubscribe", "params": {"channel": "book", "symbol": [sym], "depth": BOOK_DEPTH}})
        await asyncio.sleep(0.5)
        await self._sync_subs()

    def _maybe_wall_gone(self, sym: str, bk: dict[str, Any], side: str, price: Decimal, qty: Decimal, age: float) -> None:
        sizes = [float(q) for q in bk[side].values()]
        if len(sizes) < 10 or age < 5:
            return
        med = statistics.median(sizes)
        if med <= 0 or float(qty) < 4 * med:
            return
        last = self.pairs[sym].ticker.get("last")
        p = float(price)
        traded = last is not None and (last <= p if side == "bids" else last >= p)
        bk["gone"].append({"t": time.time(), "side": "bid" if side == "bids" else "ask", "price": p, "qty": float(qty), "x_median": round(float(qty) / med, 1),
                           "age_s": round(age), "how": "traded through" if traded else "cancelled or moved"})

    def _candle_trade(self, rows: list[dict[str, Any]], interval: int, ts: float, price: float, qty: float) -> None:
        """Fold one trade into the forming candle, opening a new candle when the trade belongs to a later interval."""
        t = int(ts // (interval * 60)) * interval * 60
        if rows and rows[-1]["t"] == t:
            b = rows[-1]
            b["h"], b["l"], b["c"], b["v"] = max(b["h"], price), min(b["l"], price), price, b["v"] + qty
        elif not rows or t > rows[-1]["t"]:
            rows.append({"t": t, "o": price, "h": price, "l": price, "c": price, "v": qty})
            del rows[:-1500]
        self.health["Kraken candles"].update(ok=True, last=time.time(), delay_ms=round((time.time() - ts) * 1000), note="live bars built from Kraken trades")

    # ---- derived views
    def flow(self, pair: str, now: float | None = None) -> dict[str, Any]:
        st = self.pairs[pair]
        now = now or time.time()
        rows = [(t[0], t[1], t[2]) for t in st.trades]
        out = {str(w): flow_window(rows, now, w, st.covered_from) for w in WINDOWS if w <= 3600}
        for w in WINDOWS:
            if w > 3600:                                       # trades are kept for an hour; longer windows come from minute totals
                out[str(w)] = fi.flow_minutes(st.minutes, now, w, st.covered_from)
        return out

    def scan(self) -> list[dict[str, Any]]:
        now = time.time()
        if now - self._scan[0] < 0.9:                          # one computation a second, shared by every viewer
            return self._scan[1]
        out = []
        for p, st in self.pairs.items():
            tk = st.ticker
            base = p.split("/")[0]
            d = self.deriv.get(base + "USDT") or {}
            hist = self.oi_hist.get(base + "USDT") or []
            oi = float(d["openInterestValue"]) if d.get("openInterestValue") else None
            old = next((v for t, v in hist if t >= now - 300), None) if hist and now - hist[0][0] >= 270 else None
            lq = [x for x in (self.liqs.get(base + "USDT") or []) if x["t"] >= now - 3600]
            big = [x for x in st.big_1h if x[0] >= now - 3600]
            heat = self.heat.get(p)
            dchg = None
            if heat and len(heat) > 2 and heat[-1]["t"] - heat[0]["t"] >= 600:
                then = next(h for h in heat if h["t"] >= heat[-1]["t"] - 900)
                if then["depth"]:
                    dchg = round((heat[-1]["depth"] / then["depth"] - 1) * 100, 1)
            sm = self._intel.get(p)
            out.append({"pair": p, "last": tk.get("last"), "chg": tk.get("change_pct"), "quote_vol": round(tk["volume"] * tk["vwap"]) if tk.get("volume") and tk.get("vwap") else None,
                        "high": tk.get("high"), "low": tk.get("low"),
                        "spark": st.spark[-23:] + ([tk["last"]] if tk.get("last") else []), "flow": self.flow(p, now), "covered_from": st.covered_from, "gaps": st.gaps,
                        "big": {"n": len(big), "buy": round(sum(x[2] for x in big if x[1] > 0)), "sell": round(sum(x[2] for x in big if x[1] < 0))},
                        "oi_usd": oi, "oi_chg_5m": round((oi / old - 1) * 100, 3) if oi and old else None, "funding": float(d["fundingRate"]) * 100 if d.get("fundingRate") else None,
                        "liq_1h": {"long": round(sum(x["usd_est"] for x in lq if x["liquidated"] == "long")), "short": round(sum(x["usd_est"] for x in lq if x["liquidated"] == "short")), "n": len(lq)},
                        "depth_chg_15m": dchg, "intel": fi.summary(sm[1]) if sm else None})
        self._scan = (now, out)
        return out

    # ---- other venues: executed trades only, bucketed by the minute
    def _whale(self, venue: str, market: str, base: str, ts: float, side: int, price: float, usd: float) -> None:
        self.whales.append({"t": ts, "venue": venue, "market": market, "base": base, "side": "buy" if side > 0 else "sell", "price": price, "usd": round(usd)})
        self.whale_rev += 1

    def _venue_trade(self, venue: str, market: str, row: tuple[str, float, int, float, float] | None) -> None:
        if not row:
            return
        base, ts, side, price, qty = row
        if base + "/USD" not in self.pairs:
            return
        v = self.venue.setdefault((venue, base), {"minutes": {}, "from": ts})
        b = v["minutes"].setdefault(int(ts // 60), [0.0, 0.0])
        usd = price * qty
        b[0 if side > 0 else 1] += usd
        if usd >= WHALE_USD:
            self._whale(venue, market, base, ts, side, price, usd)

    def _venue_reset(self, venue: str) -> None:
        """After a reconnect the trades in between are unknown, so that venue's coverage starts again."""
        for (vn, _), v in self.venue.items():
            if vn == venue:
                v["from"] = time.time()

    def venue_view(self, base: str, now: float | None = None) -> list[dict[str, Any]]:
        now = now or time.time()
        st = self.pairs[base + "/USD"]
        out = []
        for venue, market in VENUES:
            if venue == "Kraken":
                mins, frm = st.minutes, st.covered_from
            else:
                v = self.venue.get((venue, base))
                if not v:
                    continue
                mins, frm = v["minutes"], v["from"]
            out.append({"venue": venue, "market": market, "quote": "USD" if venue in ("Kraken", "Coinbase") else "USDT",
                        "flow": {str(w): fi.flow_minutes(mins, now, w, frm) for w in WINDOWS}})
        return out

    async def _venue_loop(self, key: str, venue: str, url: str, on_open: Callable[[Any], Any], on_msg: Callable[[Any], None], ping: str | None = None) -> None:
        if not self.venues_on:
            self.health[key] = {"ok": None, "last": None, "delay_ms": None, "note": "switched off (MU_FLUX_VENUES=0)"}
            return
        import websockets
        backoff = 2.0
        while True:
            try:
                async with websockets.connect(url, ping_interval=20, ping_timeout=20, max_size=4 * 2 ** 20, open_timeout=15) as ws:
                    await on_open(ws)
                    self._venue_reset(venue)
                    backoff, last_ping = 2.0, time.time()
                    while True:
                        if ping and time.time() - last_ping > 20:
                            await ws.send(ping)
                            last_ping = time.time()
                        try:
                            raw = await asyncio.wait_for(ws.recv(), timeout=25)
                        except asyncio.TimeoutError:
                            if ping:
                                continue
                            raise
                        if raw == "pong":
                            continue
                        on_msg(json.loads(raw))
            except Exception as e:  # noqa: BLE001
                self._bad(key, f"not reachable from this server ({type(e).__name__}: {e}); Kraken figures are unaffected")
            await asyncio.sleep(backoff)
            backoff = min(60.0, backoff * 2)

    async def _binance_loop(self) -> None:
        streams = "/".join(p.split("/")[0].lower() + "usdt@aggTrade" for p in PAIRS)

        async def opened(ws: Any) -> None:
            return None

        def msg(m: dict[str, Any]) -> None:
            row = fi.parse_binance(m.get("data") or {})
            if row:
                self._venue_trade("Binance", "spot", row)
                self._ok("Binance trades", (time.time() - row[1]) * 1000, "live; spot, quoted in USDT")
        await self._venue_loop("Binance trades", "Binance", f"wss://stream.binance.com:9443/stream?streams={streams}", opened, msg)

    async def _coinbase_loop(self) -> None:
        async def opened(ws: Any) -> None:
            for p in PAIRS:                                    # one request per product, so a pair Coinbase lacks does not block the rest
                await ws.send(json.dumps({"type": "subscribe", "product_ids": [p.replace("/", "-")], "channels": ["matches"]}))

        def msg(m: dict[str, Any]) -> None:
            row = fi.parse_coinbase(m)
            if row:
                self._venue_trade("Coinbase", "spot", row)
                self._ok("Coinbase trades", (time.time() - row[1]) * 1000, "live; spot, quoted in USD")
        await self._venue_loop("Coinbase trades", "Coinbase", "wss://ws-feed.exchange.coinbase.com", opened, msg)

    async def _okx_loop(self) -> None:
        async def opened(ws: Any) -> None:
            await ws.send(json.dumps({"op": "subscribe", "args": [{"channel": "trades", "instId": p.split("/")[0] + "-USDT"} for p in PAIRS]}))

        def msg(m: dict[str, Any]) -> None:
            for x in m.get("data") or []:
                if "px" in x:
                    row = fi.parse_okx(x)
                    self._venue_trade("OKX", "spot", row)
                    self._ok("OKX trades", (time.time() - row[1]) * 1000, "live; spot, quoted in USDT")
        await self._venue_loop("OKX trades", "OKX", "wss://ws.okx.com:443/ws/v5/public", opened, msg, ping="ping")

    # ---- keep the leading pairs warm: books for the heatmap, candles for the analysis
    async def ensure(self, pair: str) -> None:
        now = time.time()
        self.viewed[pair] = now
        self.want_book[pair] = now
        for iv in (5, 60, 240):
            self.want_ohlc[(pair, iv)] = now
            if (pair, iv) not in self.candles:
                await self.series(pair, iv)
        await self._sync_subs()

    def tracked(self) -> list[str]:
        now = time.time()
        return list(dict.fromkeys(self.top + [p for p, at in self.viewed.items() if now - at < 120]))

    async def _keep_loop(self) -> None:
        while True:
            for p in self.tracked():
                try:
                    await self.ensure(p) if p in self.top else None
                    now = time.time()
                    self.want_book[p] = now
                    for iv in (5, 60, 240):
                        self.want_ohlc[(p, iv)] = now
                except Exception as e:  # noqa: BLE001
                    log.info("keep %s: %s", p, e)
            await asyncio.sleep(20)

    async def _heat_loop(self) -> None:
        """Store what the book looked like, so the liquidity heatmap shows real history and nothing older than the
        first stored snapshot. Prices are grouped into fixed steps of about 0.05%."""
        while True:
            await asyncio.sleep(HEAT_EVERY_S)
            now = time.time()
            for p, bk in list(self.books.items()):
                if not bk["bids"] or not bk["asks"]:
                    continue
                best_b, best_a = max(bk["bids"]), min(bk["asks"])
                mid = float(best_b + best_a) / 2
                step = self.heat_step.get(p)
                if not step:
                    import math
                    raw = mid * 0.0005
                    mag = 10 ** math.floor(math.log10(raw))
                    step = self.heat_step[p] = max(1, round(raw / mag)) * mag
                cells: dict[float, float] = {}
                depth = 0.0
                for side in ("bids", "asks"):
                    for price, qty in bk[side].items():
                        fp = float(price)
                        usd = fp * float(qty)
                        k = round(round(fp / step) * step, 10)
                        cells[k] = cells.get(k, 0.0) + usd
                        if abs(fp / mid - 1) <= 0.01:
                            depth += usd
                top = heapq.nlargest(60, cells.items(), key=lambda kv: kv[1])
                self.heat.setdefault(p, deque(maxlen=480)).append({"t": round(now), "mid": mid, "depth": round(depth), "cells": [[k, round(v / 1000)] for k, v in sorted(top)]})

    def heat_view(self, pair: str, since: float = 0.0) -> dict[str, Any]:
        rows = [h for h in (self.heat.get(pair) or []) if h["t"] > since]
        return {"step": self.heat_step.get(pair), "rows": [[h["t"], h["cells"]] for h in rows], "every_s": HEAT_EVERY_S}

    # ---- analysis
    def intel(self, pair: str, max_age: float = 2.0) -> dict[str, Any] | None:
        now = time.time()
        hit = self._intel.get(pair)
        if hit and now - hit[0] < max_age:
            return hit[1]
        st = self.pairs[pair]
        price = st.ticker.get("last")
        if not price:
            return None
        base = pair.split("/")[0]
        candles = {iv: closed_candles(self.candles.get((pair, iv)) or [], now, iv) for iv in (5, 60, 240)}
        zones = {iv: self.zones_for(pair, iv) for iv in (5, 60, 240) if (pair, iv) in self.candles}
        ctx = {"pair": pair, "base": base, "price": price, "now": now, "candles": candles, "flows": self.flow(pair, now), "book": self.book_view(pair, BOOK_DEPTH),
               "trades": [(t[0], t[1], t[2], t[3], t[4]) for t in st.trades if t[0] >= now - 180], "venues": self.venue_view(base, now),
               "deriv": self.deriv_view(pair), "zones": zones, "ticker": st.ticker}
        try:
            an = fi.analyse(ctx)
        except Exception:  # noqa: BLE001
            log.exception("intel %s", pair)
            return hit[1] if hit else None
        an["venues"] = ctx["venues"]
        an["backtest"] = {k: self._bt[(pair, H["iv"])][1] for k, H in fi.HORIZONS.items() if (pair, H["iv"]) in self._bt}
        an["history"] = self.targets.view(pair)
        self._intel[pair] = (now, an)
        return an

    async def _intel_loop(self) -> None:
        """Every few seconds: refresh the reading for the pairs being watched, log readings that changed, and mark
        earlier ones reached, invalidated or expired from the live price."""
        while True:
            await asyncio.sleep(5)
            now = time.time()
            for p in self.tracked():
                try:
                    an = self.intel(p, max_age=4.0)
                    if not an:
                        continue
                    self.targets.evaluate(p, an["price"], now)
                    for h in an["horizons"].values():
                        self.targets.update(p, h, an["price"], now)
                    for H in fi.HORIZONS.values():
                        rows = closed_candles(self.candles.get((p, H["iv"])) or [], now, H["iv"])
                        last = rows[-1]["t"] if rows else 0
                        got = self._bt.get((p, H["iv"]))
                        if rows and (not got or got[0] != last) and (not got or last - got[0] >= H["iv"] * 60 * 6):
                            self._bt[(p, H["iv"])] = (last, await asyncio.to_thread(fi.backtest_structure, rows[-720:]))
                except Exception:  # noqa: BLE001
                    log.exception("intel loop %s", p)
            self.targets.save(now)

    # ---- rankings, sectors and stablecoin supply (slow, free, keyless)
    async def _market_loop(self) -> None:
        import requests

        def get(url: str) -> Any:
            r = requests.get(url, headers={"User-Agent": "CryptoFlux/1.0", "Accept": "application/json"}, timeout=15)
            r.raise_for_status()
            return r.json()
        n = 0
        while True:
            key = "Rankings: CoinGecko"
            try:
                rows = await asyncio.to_thread(get, f"{COINGECKO}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=40&page=1")
                ranks = [{"sym": r["symbol"].upper(), "name": r["name"], "rank": r["market_cap_rank"], "mcap": r["market_cap"], "chg_24h": r.get("price_change_percentage_24h"), "vol_24h": r.get("total_volume")}
                         for r in rows if r["symbol"].lower() not in STABLES and not (abs((r.get("current_price") or 0) - 1) < 0.02 and "usd" in r["symbol"].lower())]
                self.market["ranks"] = ranks
                top = [r["sym"] + "/USD" for r in ranks if r["sym"] + "/USD" in self.pairs][:5]
                if len(top) == 5:
                    self.top = top
                await asyncio.sleep(3)
                cats = await asyncio.to_thread(get, f"{COINGECKO}/coins/categories?order=market_cap_desc")
                skip = re.compile(r"stablecoin|portfolio|ecosystem|proof of|alleged|made in|index|fiat", re.I)
                self.market["sectors"] = [{"name": c["name"], "mcap": c.get("market_cap"), "chg_24h": c.get("market_cap_change_24h"), "vol_24h": c.get("volume_24h")}
                                          for c in cats[:60] if c.get("market_cap_change_24h") is not None and not skip.search(c["name"])][:24]
                self.market["ranks_at"] = time.time()
                self._ok(key, note=f"top {len(ranks)} by market value and {len(self.market['sectors'])} sectors; refreshed every 5 min")
            except Exception as e:  # noqa: BLE001
                self._bad(key, f"{type(e).__name__}: {e}"[:150] + "; the default top five stays in use")
            if n % 6 == 0:
                key = "Stablecoin supply: DefiLlama"
                try:
                    rows = await asyncio.to_thread(get, LLAMA_STABLES)
                    val = lambda r: float(r["totalCirculatingUSD"]["peggedUSD"])  # noqa: E731
                    self.market["stables"] = {"date": int(rows[-1]["date"]), "total": val(rows[-1]), "chg_1d": val(rows[-1]) - val(rows[-2]), "chg_7d": val(rows[-1]) - val(rows[-8]), "chg_30d": val(rows[-1]) - val(rows[-31])}
                    self._ok(key, note="daily figure; refreshed every 30 min")
                except Exception as e:  # noqa: BLE001
                    self._bad(key, f"{type(e).__name__}: {e}"[:150])
            n += 1
            await asyncio.sleep(300)

    def board(self) -> dict[str, Any]:
        """Per-venue executed flow for the leading pairs: what the thread diagram draws."""
        now = time.time()
        return {"top": self.top, "venues": VENUES, "pairs": {p: self.venue_view(p.split("/")[0], now) for p in self.top}}

    def book_view(self, pair: str, levels: int = 40) -> dict[str, Any] | None:
        bk = self.books.get(pair)
        if not bk:
            return None
        now = time.time()
        f = lambda side, rev: [[float(p), float(q), round(now - bk["seen"].get((side, p), now))] for p, q in sorted(bk[side].items(), reverse=rev)[:levels]]  # noqa: E731
        return {"bids": f("bids", True), "asks": f("asks", False), "ok": bk["ok"], "resyncs": bk["bad"], "ts": bk["ts"], "gone": list(bk["gone"])[-12:]}

    def cvd(self, pair: str) -> dict[str, Any]:
        st = self.pairs[pair]
        return {"reset": st.covered_from, "minutes": [[m * 60, round(v[0], 2), round(v[1], 2)] for m, v in sorted(st.minutes.items())]}

    def zones_for(self, pair: str, interval: int) -> list[dict[str, Any]]:
        key = (pair, interval)
        rows = closed_candles(self.candles.get(key) or [], time.time(), interval)
        last = rows[-1]["t"] if rows else 0
        hit = self.zones.get(key)
        if not hit or hit[0] != last:
            hit = self.zones[key] = (last, detect_order_blocks(rows, interval))
        return hit[1]

    def news_view(self, pair: str) -> list[dict[str, Any]]:
        now = time.time()
        rows = self.candles.get((pair, 5)) or []
        out = []
        for n in self.news[:80]:
            fl = None
            st = self.pairs[pair]
            if n.get("ts") and st.covered_from and n["ts"] - 900 >= st.covered_from and now >= n["ts"] + 900:      # only when both quarter-hours were recorded
                m0 = int(n["ts"] // 60)
                d = lambda a, b: sum(v[0] - v[1] for m in range(a, b) for v in [st.minutes.get(m)] if v)  # noqa: E731
                fl = {"before": round(d(m0 - 15, m0)), "after": round(d(m0, m0 + 15))}
            out.append({**n, "reaction": reaction(rows, 5, n["ts"], now) if n.get("ts") and rows and n["ts"] >= rows[0]["t"] else None, "flow15": fl})
        return out

    # ---- news
    async def _news_loop(self) -> None:
        import requests

        def fetch(name: str, url: str) -> tuple[int, bytes, dict[str, str]]:
            c = self._feed_cache.get(name) or {}
            h = {"User-Agent": UA, "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9"}
            if c.get("etag"):
                h["If-None-Match"] = c["etag"]
            if c.get("modified"):
                h["If-Modified-Since"] = c["modified"]
            r = requests.get(url, headers=h, timeout=15)
            return r.status_code, r.content if r.status_code == 200 else b"", {"etag": r.headers.get("ETag", ""), "modified": r.headers.get("Last-Modified", "")}

        while True:
            changed = False
            for name, url in FEEDS:
                key = f"News: {name}"
                try:
                    code, text, meta = await asyncio.to_thread(fetch, name, url)
                    if code == 304:
                        self._ok(key, note="checked; nothing new")
                        continue
                    if code != 200:
                        self._bad(key, f"the feed answered {code}")
                        continue
                    items = parse_feed(text, name)
                    self._feed_cache[name] = {**meta, "items": items}
                    self._ok(key, note=f"{len(items)} items; checked every {NEWS_EVERY_S // 60} min")
                    changed = True
                except Exception as e:  # noqa: BLE001
                    self._bad(key, f"{type(e).__name__}: {e}")
            if changed:
                cut = time.time() - 4 * 86400
                allitems = [i for c in self._feed_cache.values() for i in c.get("items", []) if i.get("ts") and i["ts"] >= cut]
                self.news = dedupe_news(allitems)
                self.news_rev += 1
            await asyncio.sleep(NEWS_EVERY_S)

    # ---- Bybit USDT perpetuals (optional)
    async def _bybit_loop(self) -> None:
        key = "Bybit derivatives"
        if not self.bybit_on:
            self.health[key] = {"ok": None, "last": None, "delay_ms": None, "note": "switched off (MU_FLUX_BYBIT=0)"}
            return
        import websockets
        syms = [p.split("/")[0] + "USDT" for p in PAIRS]
        backoff, fails = 2.0, 0
        while True:
            try:
                async with websockets.connect(BYBIT_WS, ping_interval=None, max_size=4 * 2 ** 20) as ws:
                    await ws.send(json.dumps({"op": "subscribe", "args": [f"tickers.{s}" for s in syms] + [f"allLiquidation.{s}" for s in syms] + [f"publicTrade.{s}" for s in syms]}))
                    self._venue_reset("Bybit")
                    backoff, fails, last_ping = 2.0, 0, time.time()
                    while True:
                        if time.time() - last_ping > 20:
                            await ws.send(json.dumps({"op": "ping"}))
                            last_ping = time.time()
                        try:
                            m = json.loads(await asyncio.wait_for(ws.recv(), timeout=25))
                        except asyncio.TimeoutError:
                            continue
                        topic = m.get("topic", "")
                        if topic.startswith("tickers."):
                            s = topic[8:]
                            d = self.deriv.setdefault(s, {})
                            d.update(m.get("data") or {})                     # deltas carry only the fields that changed
                            d["_ts"] = (m.get("ts") or 0) / 1000
                            oi = d.get("openInterestValue")
                            if oi:
                                h = self.oi_hist.setdefault(s, deque(maxlen=120))
                                if not h or time.time() - h[-1][0] >= 60:
                                    h.append((time.time(), float(oi)))
                            self._ok(key, (time.time() - d["_ts"]) * 1000 if d["_ts"] else None, "live")
                        elif topic.startswith("publicTrade."):
                            for x in m.get("data") or []:
                                self._venue_trade("Bybit", "perp", fi.parse_bybit_trade(x))
                        elif topic.startswith("allLiquidation."):
                            s = topic[15:]
                            q = self.liqs.setdefault(s, deque(maxlen=200))
                            for x in m.get("data") or []:
                                # Bybit: S is the POSITION side. "Buy" = a long was liquidated. p is the bankruptcy price, so size x p is an estimate.
                                q.append({"base": s[:-4], "t": int(x["T"]) / 1000, "liquidated": "long" if x["S"] == "Buy" else "short", "size": float(x["v"]), "price": float(x["p"]),
                                          "usd_est": round(float(x["v"]) * float(x["p"]), 2)})
            except Exception as e:  # noqa: BLE001
                fails += 1
                self._bad(key, f"not reachable from this server ({type(e).__name__}: {e}); spot features are unaffected")
            await asyncio.sleep(backoff)
            backoff = min(60.0, backoff * 2)

    def deriv_view(self, pair: str) -> dict[str, Any]:
        s = pair.split("/")[0] + "USDT"
        d = self.deriv.get(s)
        h = self.health["Bybit derivatives"]
        if not d:
            return {"available": False, "reason": h.get("note") or "waiting for Bybit", "contract": s}
        hist = self.oi_hist.get(s) or []
        oi = float(d["openInterestValue"]) if d.get("openInterestValue") else None

        def chg(secs: int) -> dict[str, Any] | None:
            old = next((v for t, v in hist if t >= time.time() - secs), None)
            if oi is None or old is None or not hist or time.time() - hist[0][0] < secs * 0.9:
                return None
            return {"usd": round(oi - old, 2), "pct": round((oi / old - 1) * 100, 3)}
        return {"available": True, "venue": "Bybit", "contract": s + " perpetual (USDT-margined)", "mark": float(d["markPrice"]) if d.get("markPrice") else None,
                "oi_usd": oi, "oi_chg_5m": chg(300), "oi_chg_1h": chg(3600), "oi_tracking_since": hist[0][0] if hist else None,
                "funding": float(d["fundingRate"]) * 100 if d.get("fundingRate") else None, "funding_hours": d.get("fundingIntervalHour"),
                "next_funding": int(d["nextFundingTime"]) / 1000 if d.get("nextFundingTime") else None,
                "price_chg_1h": round((float(d["lastPrice"]) / float(d["prevPrice1h"]) - 1) * 100, 3) if d.get("lastPrice") and d.get("prevPrice1h") else None,
                "liqs": list(self.liqs.get(s) or [])[-60:], "ts": d.get("_ts")}


HUB = Hub()


# --------------------------------------------------------------------------- web: one page, one socket
def mount(app: Any, check: Callable[[str | None], bool], cookie: str, static_dir: Path) -> None:
    """Add the Crypto Flux page and its WebSocket to a FastAPI app. `check(raw_session)` decides who may connect."""
    @app.get("/crypto-flux", response_class=HTMLResponse)
    async def flux_page() -> HTMLResponse:
        return HTMLResponse((static_dir / "crypto-flux.html").read_text(), headers={"Cache-Control": "no-store"})

    @app.websocket("/ws/crypto-flux")
    async def flux_ws(ws: WebSocket) -> None:
        await ws.accept()
        raw = ws.cookies.get(cookie)
        try:
            hello = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=10))
        except Exception:  # noqa: BLE001
            await ws.close(code=4400)
            return
        if not check(hello.get("token") or raw):
            await ws.send_text(json.dumps({"type": "denied", "detail": "sign in first"}))
            await ws.close(code=4401)
            return
        HUB.start()
        sel = {"pair": "BTC/USD", "interval": 15, "gen": 0}
        sent = {"large": 0, "news": -1, "zones": "", "closed": 0, "resync": HUB.resync_rev, "heat": 0.0, "whale": -1}

        async def send(obj: dict[str, Any]) -> None:
            await ws.send_text(json.dumps(obj, separators=(",", ":")))

        async def init() -> None:
            pair, iv = sel["pair"], sel["interval"]
            gen = sel["gen"]
            HUB.want_book[pair] = time.time()
            rows = await HUB.series(pair, iv)
            if iv != 5:
                await HUB.series(pair, 5)                      # five-minute bars time the news reactions
            if gen != sel["gen"]:
                return                                         # the viewer moved on while history loaded
            st = HUB.pairs[pair]
            large = list(st.large)
            heat = HUB.heat_view(pair)
            sent.update(large=large[-1]["id"] if large else 0, zones="", closed=0, news=-1, resync=HUB.resync_rev, heat=heat["rows"][-1][0] if heat["rows"] else 0.0, whale=-1)
            asyncio.get_running_loop().create_task(HUB.ensure(pair))
            await send({"type": "init", "pair": pair, "interval": iv, "candles": rows[-1000:], "cvd": HUB.cvd(pair), "large": large[-150:],
                        "prec": st.prec, "pairs": PAIRS, "intervals": INTERVALS, "server_time": time.time(), "large_floor": LARGE_FLOOR_USD,
                        "heat": heat, "top": HUB.top, "whale_usd": WHALE_USD, "names": fi.NAMES})

        async def reader() -> None:
            while True:
                m = json.loads(await ws.receive_text())
                if m.get("type") == "select":
                    pair, iv = m.get("pair"), int(m.get("interval") or 15)
                    if pair in HUB.pairs and iv in INTERVALS.values():
                        sel.update(pair=pair, interval=iv, gen=sel["gen"] + 1)
                        await init()

        async def writer() -> None:
            n = 0
            while True:
                await asyncio.sleep(0.5)
                n += 1
                pair, iv = sel["pair"], sel["interval"]
                now = time.time()
                if sent["resync"] != HUB.resync_rev or (pair, iv) not in HUB.candles:
                    await init()                               # history was reloaded after a gap in the feed
                    continue
                HUB.want_book[pair] = now
                HUB.want_ohlc[(pair, iv)] = now
                HUB.want_ohlc[(pair, 5)] = now
                HUB.viewed[pair] = now
                st = HUB.pairs[pair]
                rows = HUB.candles.get((pair, iv)) or []
                new_large = [x for x in st.large if x["id"] > sent["large"]]
                if new_large:
                    sent["large"] = new_large[-1]["id"]
                m_now = int(now // 60)
                tick = {"type": "tick", "pair": pair, "interval": iv, "t": now, "ticker": st.ticker, "book": HUB.book_view(pair), "flow": HUB.flow(pair, now),
                        "covered_from": st.covered_from, "gaps": st.gaps, "candle": rows[-1] if rows else None, "large": new_large,
                        "cvd_tail": [[m * 60, round(v[0], 2), round(v[1], 2)] for m in (m_now - 1, m_now) for v in [st.minutes.get(m)] if v]}
                closed = closed_candles(rows, now, iv)
                last_closed = closed[-1]["t"] if closed else 0
                if last_closed != sent["closed"]:
                    sent["closed"] = last_closed
                    tick["closed"] = closed[-2:]
                zones = HUB.zones_for(pair, iv)
                zkey = json.dumps([(z["id"], z["status"]) for z in zones])
                if zkey != sent["zones"]:
                    sent["zones"] = zkey
                    tick["zones"] = zones
                hv = HUB.heat_view(pair, sent["heat"])
                if hv["rows"]:
                    sent["heat"] = hv["rows"][-1][0]
                    tick["heat"] = hv
                await send(tick)
                if n % 2 == 0:
                    await send({"type": "scan", "rows": HUB.scan(), "health": HUB.health, "t": now, "top": HUB.top})
                if n % 4 == 0:
                    await send({"type": "deriv", "pair": pair, **HUB.deriv_view(pair)})
                    an = HUB.intel(pair)
                    if an:
                        await send({"type": "intel", **an})
                    await send({"type": "board", **HUB.board(), "t": now})
                if sent["whale"] != HUB.whale_rev or n % 20 == 0:
                    sent["whale"] = HUB.whale_rev
                    liq = sorted((x for q in HUB.liqs.values() for x in q), key=lambda x: x["t"])[-60:]
                    await send({"type": "activity", "whales": list(HUB.whales)[-80:], "liqs": liq, "market": HUB.market, "t": now})
                if sent["news"] != HUB.news_rev or n % 120 == 0:
                    sent["news"] = HUB.news_rev
                    await send({"type": "news", "pair": pair, "items": HUB.news_view(pair), "t": now})

        try:
            await init()
            await asyncio.gather(reader(), writer())
        except (WebSocketDisconnect, RuntimeError):
            pass
        except Exception:  # noqa: BLE001
            log.exception("flux socket")


if __name__ == "__main__":                                   # development only: this machine, no sign-in
    import uvicorn
    from fastapi import FastAPI
    logging.basicConfig(level=logging.INFO)
    dev = FastAPI(title="Crypto Flux (dev)")
    mount(dev, lambda raw: True, "mu_session", Path(__file__).parent / "static")
    uvicorn.run(dev, host="127.0.0.1", port=int(os.environ.get("FLUX_PORT", "8771")), log_level="warning")
