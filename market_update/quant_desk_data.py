"""Owner-only research feed for OneView's Quant Desk. No distribution or trading."""
from __future__ import annotations

from datetime import timedelta
from math import isfinite
from threading import Lock
import time
from zoneinfo import ZoneInfo

from . import fetch

SYMBOLS = {"SPY": "SPY", "QQQ": "QQQ", "ES": "ES=F", "NQ": "NQ=F"}
ET = ZoneInfo("America/New_York")
_lock = Lock()
_cache = {}
TTL = 180

def session_slot(bar_end, future):
    d = bar_end.date()
    mins = bar_end.hour * 60 + bar_end.minute
    if future:
        if mins >= 1080:
            d += timedelta(days=1)
            minute = mins - 1080
        elif mins <= 1020:
            minute = mins + 360
        else:
            return None
        if not 5 <= minute <= 1380:
            return None
    else:
        minute = mins
        if not 575 <= minute <= 960:
            return None
    return (d.isoformat(), minute) if d.weekday() < 5 and minute % 5 == 0 else None

def load(symbol):
    with _lock:
        hit = _cache.get(symbol)
        if hit and time.monotonic() - hit[0] < TTL:
            return hit[1]
        future = symbol in ("ES", "NQ")
        provider = SYMBOLS[symbol]
        started = time.time()
        warning = "Yahoo intraday candles may be delayed. Not an execution feed."
        data = {"symbol": symbol, "future": future, "source": "Yahoo Finance via yfinance", "notice": warning,
                "provider_symbol": provider, "interval_minutes": 5}
        try:
            frame = fetch.frame_for(fetch.download([provider], period="60d", interval="5m", prepost=False,
                                                    threads=False, timeout=8), provider)
            sessions = {}
            latest = None
            if frame is not None and frame.index.tz is not None:
                for stamp, close in zip(frame.index, frame["Close"]):
                    close = float(close)
                    if not isfinite(close) or close <= 0:
                        continue
                    end = stamp.tz_convert(ET) + timedelta(minutes=5)
                    if end.timestamp() > started:
                        continue
                    slot = session_slot(end, future)
                    if slot is None:
                        continue
                    day, minute = slot
                    sessions.setdefault(day, {})[minute] = int(round(close * 100))
                    if latest is None or end.timestamp() > latest[0]:
                        latest = (end.timestamp(), day, minute, end.isoformat())
            data.update(status="ok" if latest else "no_data",
                        sessions={d: sorted(b.items()) for d,b in sorted(sessions.items())})
            if latest:
                data.update(latest_day=latest[1], latest_minute=latest[2], as_of=latest[3])
        except Exception:
            data.update(status="unavailable",sessions={})
        if data["status"] != "ok" and hit and hit[1]["status"] == "ok":
            data = {**hit[1], "status": "cached", "notice": "Yahoo refresh failed. Showing the previously retrieved bars."}
        _cache[symbol] = (time.monotonic(), data)
        return data
