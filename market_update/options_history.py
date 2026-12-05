"""Daily options totals, kept so "busier than usual" is measured against real past sessions instead of a guess.

One small JSON file in the data directory:
  market: {cboe date: {call, put, total}}            Cboe's all-products volume for that day
  names:  {session date: {ticker: [call volume, put volume, premium traded]}}   the last build of each trading day

`record()` saves the current build and returns what the page needs: how many earlier days exist and their averages.
Until five earlier sessions are on file the page says a baseline is still being collected.
"""
from __future__ import annotations

import json
import logging
from datetime import date
from typing import Any

from . import config

log = logging.getLogger(__name__)
PATH = config.OUTPUT_DIR / "options_history.json"
KEEP_DAYS = 60
MIN_DAYS = 5


def _load() -> dict[str, Any]:
    try:
        d = json.loads(PATH.read_text())
        if isinstance(d, dict):
            d.setdefault("market", {}); d.setdefault("names", {})
            return d
    except (OSError, ValueError):
        pass
    return {"market": {}, "names": {}}


def _prune(d: dict[str, Any]) -> None:
    for k in ("market", "names"):
        for old in sorted(d[k])[:-KEEP_DAYS]:
            d[k].pop(old, None)


def record(cboe: dict[str, Any], rows: list[dict[str, Any]], day: date) -> dict[str, Any]:
    """Save today's totals and return the comparison data for the report. Never raises: a build must not fail over this."""
    try:
        d = _load()
        as_of = str(cboe.get("as_of") or "")
        vol = (cboe.get("SUM OF ALL PRODUCTS") or [{}])[0] if isinstance(cboe.get("SUM OF ALL PRODUCTS"), list) else {}
        if as_of and isinstance(vol, dict) and vol.get("total"):
            d["market"][as_of] = {"call": vol.get("call"), "put": vol.get("put"), "total": vol.get("total")}
        key = day.isoformat()
        if day.weekday() < 5:                       # weekend builds repeat Friday's chains: do not count them as a new session
            names = {o["ticker"]: [o.get("call_volume") or 0, o.get("put_volume") or 0, o.get("total_notional") or 0] for o in rows if o.get("ok") and o.get("ticker")}
            if names:
                d["names"][key] = names
        _prune(d)
        PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = PATH.with_suffix(".tmp"); tmp.write_text(json.dumps(d)); tmp.replace(PATH)
        return _summary(d, as_of, key)
    except Exception as e:  # noqa: BLE001
        log.warning("options history: %s", e)
        return {"min_days": MIN_DAYS, "market": {"n": 0}, "names": {}, "since": None}


def _summary(d: dict[str, Any], as_of: str, key: str) -> dict[str, Any]:
    prior_m = [v for k, v in sorted(d["market"].items()) if k < as_of and v.get("total")] if as_of else []
    avg = lambda xs: (sum(xs) / len(xs)) if xs else None  # noqa: E731
    market = {"n": len(prior_m), "avg_total": avg([v["total"] for v in prior_m]), "avg_call": avg([v.get("call") or 0 for v in prior_m]), "avg_put": avg([v.get("put") or 0 for v in prior_m])}
    prior_days = [v for k, v in sorted(d["names"].items()) if k < key][-20:]
    names: dict[str, dict[str, Any]] = {}
    for dayrow in prior_days:
        for t, v in dayrow.items():
            names.setdefault(t, {"n": 0, "sum": 0.0})
            names[t]["n"] += 1; names[t]["sum"] += float((v[0] or 0) + (v[1] or 0))
    names_out = {t: {"n": v["n"], "avg_volume": v["sum"] / v["n"]} for t, v in names.items() if v["n"]}
    firsts = sorted(list(d["market"]) + list(d["names"]))
    return {"min_days": MIN_DAYS, "market": market, "names": names_out, "since": firsts[0] if firsts else None}
