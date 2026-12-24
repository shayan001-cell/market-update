"""Public web service: serves the dashboard, rebuilds on a schedule, and
exposes a rate-limited refresh endpoint.

    uvicorn market_update.server:app --host 0.0.0.0 --port 8000

Environment:
    TYPESAFE_API_KEY       required unless MU_NO_AI=1
    MU_SECRET              signs session cookies (generated once into MU_DATA_DIR/.secret if unset)
    MU_PUBLIC_URL          base URL used in sign-in links (default: the request's origin)
    MU_SMTP_HOST/PORT/USER/PASS/FROM   send sign-in links by email; without them the link is
                           logged and, unless MU_DEV_LINKS=0, returned to the page for local use
    MU_NO_AI=1             build without TypeSafe judgments
    MU_REFRESH_COOLDOWN    seconds between manual refreshes (default 120)
    MU_INTERVAL_MARKET     rebuild interval during pre-market/regular session (default 300)
    MU_INTERVAL_POST       after-hours interval (default 900)
    MU_INTERVAL_OFF        nights/weekends interval (default 3600)
    MU_DATA_DIR            where report.json is persisted (default ./output)
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import quote

def _raise_file_limit(target: int = 10240) -> None:
    """launchd starts agents with a 256 open-file limit; a build (many sockets + yfinance's per-thread cache
    handles) runs past that and fails with Errno 24. Lift the soft limit as far as the hard limit allows."""
    try:
        import resource
        soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
        want = target if hard == resource.RLIM_INFINITY else min(target, hard)
        if soft < want:
            resource.setrlimit(resource.RLIMIT_NOFILE, (want, hard))
    except Exception:  # noqa: BLE001
        pass


_raise_file_limit()

from fastapi import Response, Body, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi import Request, Response
from fastapi.staticfiles import StaticFiles

from . import ai_budget, config, db, fetch, mail
from . import judgments as J
from . import scanner
from .analyze import _clean, _scan_slim, analyze_ticker, build_report

log = logging.getLogger("market_update.server")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


class _HideLinkTokens(logging.Filter):
    """One-time links carry their token in the address; keep it out of the access log."""
    _re = re.compile(r"([?&](?:rt|t|token)=)(?:pw_|ev_|dv_)?[A-Za-z0-9_\-]{16,}")

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(self._re.sub(r"\1hidden", a) if isinstance(a, str) else a for a in record.args)
        return True


logging.getLogger("uvicorn.access").addFilter(_HideLinkTokens())

DATA_DIR = Path(os.environ.get("MU_DATA_DIR", config.OUTPUT_DIR))
REPORT_PATH = DATA_DIR / "report.json"
USE_AI = os.environ.get("MU_NO_AI", "0") not in ("1", "true", "yes")

app = FastAPI(title="OneView", version="0.3.0")
_CORS = [o.strip().rstrip("/") for o in os.environ.get("MU_CORS_ORIGINS", "https://shayan001-cell.github.io").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=_CORS, allow_credentials=True, allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["*"])


@app.middleware("http")
async def _no_stale_static(request, call_next):
    """The page and its assets change with every deploy; make browsers revalidate them. Also counts traffic for the admin view."""
    response = await call_next(request)
    path = request.url.path
    if path == "/" or path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    if not path.startswith("/static/") and path != "/healthz":
        try:
            await asyncio.to_thread(db.count_request, path == "/")
        except Exception:  # noqa: BLE001
            pass
    return response
app.mount("/static", StaticFiles(directory=str(config.STATIC_DIR)), name="static")

state: dict[str, Any] = {
    "report": None,
    "building": False,
    "last_build_started": None,
    "last_build_finished": None,
    "last_error": None,
    "last_manual_refresh": 0.0,
    "builds": 0,
    "adhoc": {},          # ticker -> record analysed on demand from the page
    "adhoc_inflight": set(),
    "live_scan": None,    # minute-by-minute intraday scan (numbers only; the hourly build adds the model reads)
    "live_scan_at": 0.0,
    "desk": None,         # three-pillar trading desk scorecards (Agentic Trading Desk framework, MIT)
    "desk_at": 0.0,
}
_lock = asyncio.Lock()


def _interval() -> int:
    ms = fetch.market_state()
    if ms in ("pre", "open"):
        return config.INTERVAL_MARKET_S
    if ms == "post":
        return config.INTERVAL_POST_S
    return config.INTERVAL_OFF_S


AI_REPORT_PATH = DATA_DIR / "report_ai.json"      # the last build whose model reads succeeded


def _run_build_sync(use_ai: bool) -> dict[str, Any]:
    # build_report is async but its fetchers block; give it its own loop in a worker thread.
    return asyncio.run(build_report(use_ai=use_ai))


def _carry_ai(new: dict[str, Any], old: dict[str, Any] | None) -> dict[str, Any]:
    """When a build has no model reads (credits out, provider down, or a deliberate no-AI build), keep the
    last good reads next to the fresh prices instead of showing empty cards. Everything carried is stamped."""
    if not old:
        return new
    if not new.get("regime") and old.get("regime"):
        new["regime"] = old["regime"]
    for key in ("horizons", "theme", "options", "smart_money"):
        if isinstance(new.get(key), dict) and isinstance(old.get(key), dict) and not new[key].get("ai") and old[key].get("ai"):
            new[key]["ai"] = old[key]["ai"]
    def by(rows, k): return {r.get(k): r for r in (rows or []) if isinstance(r, dict) and r.get(k)}
    for path, k, fields in (("stocks", "ticker", ("ai", "verdict", "scores", "tags", "plan", "checklist")), ("headlines", "id", ("ai",)),
                            (("scan", "rows"), "ticker", ("ai",)), (("low_float", "rows"), "ticker", ("ai",)), (("smart_money", "rows"), "ticker", ("ai",)),
                            (("options", "rows"), "ticker", ("ai",)), (("theme", "rows"), "ticker", ("ai", "rank")), ("earnings", "symbol", ("ai",))):
        nrows = new.get(path) if isinstance(path, str) else (new.get(path[0]) or {}).get(path[1])
        orows = old.get(path) if isinstance(path, str) else (old.get(path[0]) or {}).get(path[1])
        om = by(orows, k)
        for r in nrows or []:
            o = om.get(r.get(k))
            if not o:
                continue
            for f in fields:
                if r.get(f) in (None, [], {}) and o.get(f) not in (None, [], {}):
                    r[f] = o[f]
            for sub in ("smart", "options"):
                if isinstance(r.get(sub), dict) and isinstance(o.get(sub), dict) and not r[sub].get("ai") and o[sub].get("ai"):
                    r[sub]["ai"] = o[sub]["ai"]
    new["ai_from"] = old.get("ai_from") or old.get("generated_at")
    new["ai_enabled"] = True
    return new


async def do_build(reason: str) -> bool:
    if _lock.locked():
        return False
    async with _lock:
        state["building"] = True
        state["last_build_started"] = time.time()
        log.info("build start (%s)", reason)
        try:
            # Model reads only on the timetable (ai_budget): once per window, never because someone pressed Refresh.
            # Every other build refreshes prices and carries the last model reads forward.
            use_ai = USE_AI and ai_budget.take("report")
            report = await asyncio.to_thread(_run_build_sync, use_ai)
            src = report.get("ai_source") or ("model" if (report.get("ai_stats") or {}).get("calls", 0) > 0 else "none")
            if src in ("model", "mixed") and report.get("regime"):
                state["ai_at"] = time.time(); state["ai_report"] = report
                try:
                    AI_REPORT_PATH.write_text(json.dumps(report, default=str))
                except Exception:  # noqa: BLE001
                    log.exception("could not save the AI report")
            elif src == "rules" and report.get("regime"):
                # Backup engine answered: fresh reads from rules, clearly labelled. Re-try the model next build.
                state["ai_at"] = 0
                ai_budget.release("report")          # failed: the next build in this window may try the model again
                log.warning("model reads failed this build (%s); %s answers came from the backup rules", (report.get("ai_stats") or {}).get("last_error"), (report.get("ai_stats") or {}).get("rule_answers"))
            else:
                if not state.get("ai_report") and AI_REPORT_PATH.exists():
                    try:
                        state["ai_report"] = json.loads(AI_REPORT_PATH.read_text())
                    except Exception:  # noqa: BLE001
                        pass
                report = _carry_ai(report, state.get("ai_report"))
                if use_ai:
                    ai_budget.release("report")
                    log.error("model reads failed this build (%s failures); carrying reads from %s", (report.get("ai_stats") or {}).get("failures"), report.get("ai_from"))
            state["report"] = report
            state["last_error"] = None
            state["builds"] += 1
            try:
                await asyncio.to_thread(_ledger_from_report, report)
            except Exception:  # noqa: BLE001
                log.exception("verdict ledger failed")
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            REPORT_PATH.write_text(json.dumps(report, default=str))
            log.info("build done in %ss: %s calls, %s stocks", report["elapsed_s"], report["ai_stats"]["calls"], len(report["stocks"]))
        except Exception as e:  # noqa: BLE001
            state["last_error"] = f"{type(e).__name__}: {e}"
            log.exception("build failed")
        finally:
            state["building"] = False
            state["last_build_finished"] = time.time()
    return True


def _live_scan_sync() -> dict[str, Any]:
    r = state["report"] or {}
    watch = config.load_watchlist()
    universe = list(dict.fromkeys(list(config.INDEX_ETFS) + list(config.SECTOR_ETFS) + config.UNIVERSE + watch + [x["ticker"] for x in (r.get("low_float") or {}).get("rows", [])]
                                  + [s["ticker"] for s in r.get("stocks", [])] + [k for k in state["adhoc"]]))
    mstate = fetch.market_state()
    sc = scanner.scan(fetch.fetch_intraday(universe), {}, universe, mstate)
    # One quote map for every view: last 15-minute bar for the scan universe, fast quotes for the tape symbols.
    now_ts = time.time()
    # bar-based prices are only as fresh as the last bar: before the open they are yesterday's closes and must not
    # outrank the report's pre-market snapshot, so each quote carries the bar's own timestamp
    try:
        bar_ts = datetime.fromisoformat(str(sc["last_bar"])).timestamp() if sc.get("last_bar") else now_ts
    except Exception:  # noqa: BLE001
        bar_ts = now_ts
    quotes: dict[str, Any] = {}
    for t, rec in sc["by_ticker"].items():
        ses = rec.get("session") or {}
        if rec.get("price") is not None:
            vol = ses.get("session_volume")
            quotes[t] = {"last": rec["price"], "chg_pct": rec.get("chg_pct"), "ts": bar_ts, "src": "bars", "rvol": ses.get("rvol_time_of_day"),
                         "above_vwap": ses.get("above_vwap"), "dollar_vol": round(vol * rec["price"]) if vol else None, "vol": vol,
                         "score": rec.get("score"), "direction": rec.get("direction"), "range_pos": ses.get("range_pos")}
    tape_syms = [m["symbol"] for m in r.get("macro", [])] + [w["symbol"] for w in r.get("world", [])]
    try:
        for sym, q in fetch.fetch_quotes(tape_syms).items():
            if q.get("last") is not None:
                quotes[sym] = {"last": q["last"], "chg_pct": q.get("change_pct"), "ts": now_ts, "src": "quote"}
    except Exception as e:  # noqa: BLE001
        log.warning("tape quotes failed: %s", e)
    if not state.get("sym_names"):
        state["sym_names"] = {row[0]: row[1] for row in fetch.fetch_symbol_index()}
    names = dict(state["sym_names"])
    names.update({t: q["name"] for t, q in (r.get("lite") or {}).items() if q.get("name")})
    reads = {x["ticker"]: x.get("ai") for x in (r.get("scan") or {}).get("rows", []) if x.get("ai")}
    rows = []
    for x in sorted(sc["by_ticker"].values(), key=lambda v: (not v["qualifies"], -v["score"]))[:40]:   # every qualifying name first, so the count on the page matches the rows
        slim = _scan_slim(x)
        slim.update(ticker=x["ticker"], name=names.get(x["ticker"], x["ticker"]), price=x["price"], chg_pct=x["chg_pct"], qualifies=x["qualifies"],
                    session={k: x["session"].get(k) for k in ("rvol_time_of_day", "above_vwap", "range_pos", "chg_from_open_pct", "session_volume", "avg_session_volume", "bars_today", "session_date")},
                    ai=reads.get(x["ticker"]))
        rows.append(slim)
    return _clean({"rows": rows, "scanned": sc["scanned"], "qualified": sc["qualified"], "as_of": time.time(), "last_bar": sc["last_bar"], "market_state": mstate,
                   "settings": sc["settings"], "quotes": quotes, "quotes_at": now_ts})


def _live_interval() -> int:
    return config.SCAN_LIVE_SECONDS if fetch.market_state() in ("pre", "open", "post") else config.SCAN_LIVE_SECONDS_OFF


async def live_scanner() -> None:
    while True:
        try:
            if state["report"] is not None and time.time() - state["live_scan_at"] >= _live_interval():
                state["live_scan"] = await asyncio.to_thread(_live_scan_sync)
                state["live_scan_at"] = time.time()
        except Exception:  # noqa: BLE001
            log.exception("live scan failed")
        await asyncio.sleep(5)


@app.get("/api/scan/live")
async def api_scan_live() -> JSONResponse:
    ls = state["live_scan"]
    if ls is None:
        return JSONResponse({"status": "warming"}, status_code=202, headers={"Cache-Control": "no-store"})
    nxt = max(0, int(_live_interval() - (time.time() - state["live_scan_at"])))
    return JSONResponse({**ls, "next_in_s": nxt, "interval_s": _live_interval()}, headers={"Cache-Control": "no-store"})


def _ledger_from_report(report: dict[str, Any]) -> None:
    """Log every stance the build produced and score the ones whose horizon has passed."""
    rows = []
    for s in report.get("stocks", []):
        a = s.get("ai") or {}
        v = s.get("verdict") or {}
        if v.get("code"):
            rows.append({"ticker": s["ticker"], "kind": "swing", "verdict": v["code"], "price": s.get("last_price"), "build_id": report["build_id"]})
        elif a.get("stance"):
            rows.append({"ticker": s["ticker"], "kind": "swing", "verdict": a["stance"]["choice"], "price": s.get("last_price"), "build_id": report["build_id"]})
        if a.get("intraday"):
            rows.append({"ticker": s["ticker"], "kind": "intraday", "verdict": a["intraday"]["choice"], "price": s.get("last_price"), "build_id": report["build_id"]})
        if a.get("long_term"):
            rows.append({"ticker": s["ticker"], "kind": "long_term", "verdict": a["long_term"]["choice"], "price": s.get("last_price"), "build_id": report["build_id"]})
    n = db.log_verdicts(rows)
    prices = {t: q["last_price"] for t, q in (report.get("lite") or {}).items() if q.get("last_price")}
    prices.update({s["ticker"]: s["last_price"] for s in report.get("stocks", []) if s.get("last_price")})
    scored = db.evaluate_verdicts(prices)
    log.info("verdict ledger: %d logged, %d scored", n, scored)


def _brief_dir() -> Path:
    d = DATA_DIR / "briefs"
    d.mkdir(parents=True, exist_ok=True)
    return d


BRIEF_SLOTS = [("morning", 7 * 60), ("close", 16 * 60 + 30)]     # minutes after midnight ET; the middle of the day is the live 15-minute direction read


def _brief_file(day: str, slot: str) -> Path:
    return _brief_dir() / (f"{day}.json" if slot == "morning" else f"{day}-{slot}.json")


def _load_briefs(day: str) -> dict[str, Any]:
    out = {}
    for slot, _ in BRIEF_SLOTS:
        p = _brief_file(day, slot)
        if p.exists():
            try:
                b = json.loads(p.read_text()); b.setdefault("slot", slot); b.setdefault("title", {"morning": "Morning briefing", "close": "After the close"}[slot]); out[slot] = b
            except Exception:  # noqa: BLE001
                pass
    return out


async def make_brief(day: str, slot: str = "morning") -> None:
    from .analyze import Judge, morning_brief
    if state.get("brief_building") or not state.get("report"):
        return
    state["brief_building"] = True
    try:
        b = await morning_brief(state["report"], Judge(enabled=USE_AI, gate="brief-" + slot), slot)
        if slot == "morning":
            for sym in ("SPY", "QQQ"):
                x = (b.get("indexes") or {}).get(sym) or {}
                a = (x.get("ai") or {}).get("next_move") or {}
                if a.get("choice") and not any(m["symbol"] == sym for m in db.day_detail(day).get("morning", [])):
                    db.log_analysis(day, "morning_index", sym, x.get("now_price") or x.get("last"), a["choice"], a.get("confidence"), {k: v for k, v in x.items() if k not in ("bars", "ai")})
        if slot == "close":
            try:
                b["scorecard"] = await asyncio.to_thread(_score_day, day, b)
            except Exception:  # noqa: BLE001
                log.exception("scorecard failed")
            try:
                from .analyze import week_and_mood
                b["extras"] = await asyncio.to_thread(week_and_mood, state["report"], state.get("desk"))
            except Exception:  # noqa: BLE001
                log.exception("close extras failed")
        _brief_file(day, slot).write_text(json.dumps(b, default=str))
        state.setdefault("briefs", {})
        if state.get("briefs_day") != day:
            state["briefs"] = {}; state["briefs_day"] = day
        state["briefs"][slot] = b
        state["brief"] = state["briefs"].get("morning") or b
        log.info("%s briefing generated for %s", slot, day)
        if slot == "morning":
            await asyncio.to_thread(_mail_brief, b, day)
        if slot == "close":
            await asyncio.to_thread(_mail_close, b, day)
            await asyncio.to_thread(_post_whatsapp, b, day)
    except Exception:  # noqa: BLE001
        log.exception("%s briefing failed", slot)
    finally:
        state["brief_building"] = False


def _api_root() -> str:
    env = os.environ.get("MU_API_PUBLIC_URL") or os.environ.get("MU_API_URL")
    if env:
        return env.rstrip("/")
    p = Path("/tmp/mu-tunnel-url.txt")
    if p.exists() and p.read_text().strip():
        return p.read_text().strip().rstrip("/")
    return "http://localhost:8000"


def _closing_quotes(tickers: list[str]) -> dict[str, dict[str, float]]:
    """Regular-session close and change for the after-close email (no extended-hours prints)."""
    out: dict[str, dict[str, float]] = {}
    if not tickers:
        return out
    try:
        h = fetch.download(list(dict.fromkeys(tickers)), period="5d", interval="1d", prepost=False)
        for t in tickers:
            f = fetch.frame_for(h, t)
            if f is None or "Close" not in f or len(f) < 2:
                continue
            c = [float(x) for x in f["Close"].dropna().tolist()]
            if len(c) >= 2 and c[-2]:
                out[t] = {"last": c[-1], "chg_pct": (c[-1] / c[-2] - 1) * 100}
    except Exception as e:  # noqa: BLE001
        log.warning("closing quotes failed: %s", e)
    return out


def _watch_for_email(email: str, report: dict[str, Any], closing: dict[str, dict[str, float]] | None = None) -> list[dict[str, Any]]:
    prof = db.profile(email) or {}
    tickers = (prof.get("tickers") or [])[:8]
    by_ticker = {s["ticker"]: s for s in report.get("stocks", [])}
    lite = report.get("lite") or {}
    ls = state.get("live_scan") or {}
    quotes = ls.get("quotes") or {}
    out = []
    for t in tickers:
        s = by_ticker.get(t) or state["adhoc"].get(t, {}).get("stock")
        q = (closing or {}).get(t) or (quotes.get(t) if closing is None else {}) or {}
        l = lite.get(t) or {}
        v = (s or {}).get("verdict") or {}
        out.append({"ticker": t, "name": (s or {}).get("name") or l.get("name") or "", "last": q.get("last") or (s or {}).get("last_price") or l.get("last_price"),
                    "chg_pct": q.get("chg_pct") if q.get("chg_pct") is not None else ((s or {}).get("chg_pct") if s else l.get("chg_pct")),
                    "read": v.get("word"), "why": (v.get("why") or [None])[0]})
    return out


def _is_throttle(msg: str) -> bool:
    m = msg.lower()
    return "unusual sending activity" in m or "5.4.6" in m or ("rate" in m and "limit" in m)


BULK_COOLDOWN_S = 3 * 3600      # after a provider block, bulk mail waits this long so the account can recover


def _bulk_blocked() -> bool:
    return time.time() < state.get("mail_blocked_until", 0)


def _note_throttle() -> None:
    state["mail_blocked_until"] = time.time() + BULK_COOLDOWN_S
    log.warning("mail provider is throttling: bulk email paused for %d h (sign-in links still try)", BULK_COOLDOWN_S // 3600)


def _read_marker(marker: Path) -> tuple[set[str], bool]:
    """(emails already sent, day finished). Old-style markers hold a count and mean the day is done."""
    if not marker.exists():
        return set(), False
    try:
        raw = marker.read_text().strip()
        if not raw.startswith("{"):
            return set(), True
        j = json.loads(raw)
        return set(j.get("sent", [])), bool(j.get("manual")) or j.get("remaining", 0) <= 0
    except Exception:  # noqa: BLE001
        return set(), True


def _mail_brief(b: dict[str, Any], day: str) -> None:
    """One short email per signed-in user, once per day, after the 07:00 briefing. Like the close email, the
    marker lists who has it, a retry sends only to the rest, and a provider block stops the run at once."""
    marker = _brief_dir() / f"{day}.mailed"
    if not config.BULK_MAIL or not mail.status().get("configured") or _bulk_blocked():
        return
    done, finished = _read_marker(marker)
    if finished:
        return
    recipients = [u for u in db.brief_recipients() if u["email"] not in done]
    report = state.get("report") or {}
    site = (os.environ.get("MU_SITE_URL", "").rstrip("/") or config.PUBLIC_URL) + "/#view=home&brief=1"   # opens the desk on the briefing
    sent = 0
    throttled = False
    for u in recipients:
        try:
            unsub = f"{_api_root()}/brief/unsubscribe?t={_sign(u['email'])}"
            subject, text, html = mail.brief_email(u.get("name") or "", b, _watch_for_email(u["email"], report), site, unsub)
            mail.send(u["email"], subject, text, html, unsubscribe_url=unsub)
            done.add(u["email"]); sent += 1
            time.sleep(1.2)
        except Exception as e:  # noqa: BLE001
            msg = str(e)
            log.warning("briefing email to %s failed: %s", u["email"], msg[:160])
            if _is_throttle(msg):
                throttled = True
                _note_throttle()
                break
    remaining = len(db.brief_recipients()) - len(done)
    marker.write_text(json.dumps({"sent": sorted(done), "remaining": remaining, "throttled": throttled}))
    log.info("briefing emailed to %d users this run, %d done, %d remaining%s", sent, len(done), remaining, " (provider throttled)" if throttled else "")


def _mail_close(b: dict[str, Any], day: str) -> None:
    """One after-the-close email per signed-in user, once per day. The marker lists who has it, so a retry
    after a provider throttle sends only to the rest; a throttle reply stops the run instead of burning the list."""
    marker = _brief_dir() / f"{day}-close.mailed"
    if not config.BULK_MAIL or not mail.status().get("configured") or _bulk_blocked():
        return
    done: set[str] = set()
    if marker.exists():
        try:
            raw = marker.read_text().strip()
            done = set(json.loads(raw).get("sent", [])) if raw.startswith("{") else set()
            if not raw.startswith("{"):
                return                                   # old-style marker (a count): that day is finished
        except Exception:  # noqa: BLE001
            return
    recipients = [u for u in db.brief_recipients() if u["email"] not in done]
    if not recipients:
        return
    report = state.get("report") or {}
    base = os.environ.get("MU_SITE_URL", "").rstrip("/") or config.PUBLIC_URL
    site = base + "/#view=home&brief=1"
    record = base + "/#view=record"
    all_tickers = sorted({t for u in recipients for t in ((db.profile(u["email"]) or {}).get("tickers") or [])[:8]})
    closing = _closing_quotes(all_tickers)
    sent = 0
    throttled = False
    for u in recipients:
        try:
            unsub = f"{_api_root()}/brief/unsubscribe?t={_sign(u['email'])}"
            subject, text, html = mail.close_email(u.get("name") or "", b, _watch_for_email(u["email"], report, closing), site, record, unsub)
            mail.send(u["email"], subject, text, html, unsubscribe_url=unsub)
            done.add(u["email"]); sent += 1
            time.sleep(1.2)
        except Exception as e:  # noqa: BLE001
            msg = str(e)
            log.warning("close email to %s failed: %s", u["email"], msg[:160])
            if _is_throttle(msg):
                throttled = True
                _note_throttle()
                break
    marker.write_text(json.dumps({"sent": sorted(done), "remaining": len(db.brief_recipients()) - len(done), "throttled": throttled}))
    log.info("close briefing emailed to %d users this run, %d done, %d remaining%s", sent, len(done), len(db.brief_recipients()) - len(done), " (provider throttled; will retry)" if throttled else "")


def _post_whatsapp(b: dict[str, Any], day: str) -> None:
    """Post the short after-the-close summary to the WhatsApp group through the linked account (tools/whatsapp)."""
    group = os.environ.get("MU_WA_GROUP", "").strip()
    session = Path(os.environ.get("MU_WA_AUTH") or (DATA_DIR / "wa-baileys"))
    marker = _brief_dir() / f"{day}-close.whatsapp"
    if not group or not session.exists() or marker.exists():
        return
    from .analyze import close_whatsapp_text
    import subprocess, tempfile
    base = os.environ.get("MU_SITE_URL", "").rstrip("/") or config.PUBLIC_URL
    text = close_whatsapp_text(b, keep_url=f"{_api_root()}/keep-in-inbox", site_url=base)
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
        f.write(text); path = f.name
    try:
        r = subprocess.run(["node", str(Path(__file__).resolve().parents[1] / "tools" / "whatsapp" / "wab.js"), "send", group, path], capture_output=True, text=True, timeout=300)
        if r.returncode == 0:
            marker.write_text(r.stdout.strip()); log.info("whatsapp: %s", r.stdout.strip())
        else:
            log.error("whatsapp post failed: %s %s", r.stdout.strip()[-200:], r.stderr.strip()[-200:])
    except Exception:  # noqa: BLE001
        log.exception("whatsapp post failed")
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def _score_day(day: str, close_brief: dict[str, Any]) -> dict[str, Any]:
    """After the close: score every 15-minute read and the morning call against what the market did."""
    from .analyze import score_direction
    q = fetch.fetch_quotes(["SPY", "QQQ"])
    close_spy = (q.get("SPY") or {}).get("last"); close_qqq = (q.get("QQQ") or {}).get("last")
    ses = {x["symbol"]: x for x in (close_brief.get("session") or {}).get("indexes", [])}
    if not close_spy:
        close_spy = (ses.get("SPY") or {}).get("last")
    if not close_qqq:
        close_qqq = (ses.get("QQQ") or {}).get("last")
    tot = db.score_day_directions(day, close_spy or 0, close_qqq or 0, score_direction) if close_spy and close_qqq else {"n": 0, "hits": 0, "scored": 0}
    if close_spy and close_qqq:
        db.score_analysis(day, {"SPY": close_spy, "QQQ": close_qqq}, score_direction)
    try:
        _fill_paths(day)
    except Exception:  # noqa: BLE001
        log.exception("could not fill the 15/30/60-minute paths")
    reads = db.day_directions(day)
    morning = (state.get("briefs") or {}).get("morning") or {}
    m_call = (((morning.get("indexes") or {}).get("SPY") or {}).get("ai") or {}).get("next_move", {}).get("choice")
    m_expected = {"push_higher": "higher", "rebound": "higher", "break_lower": "lower", "pullback_then_higher": "lower", "range_bound": "sideways"}.get(m_call)
    spy_day = (ses.get("SPY") or {}).get("chg_pct"); qqq_day = (ses.get("QQQ") or {}).get("chg_pct")
    m_hit = score_direction(m_expected, spy_day) if m_expected is not None else None
    return {"day": day, "close_spy": close_spy, "close_qqq": close_qqq, "spy_day_pct": spy_day, "qqq_day_pct": qqq_day,
            "reads": tot.get("n", 0), "hits": tot.get("hits") or 0, "scored": tot.get("scored") or 0,
            "hit_rate": round((tot.get("hits") or 0) / tot["scored"] * 100) if tot.get("scored") else None,
            "morning_call": m_call, "morning_expected": m_expected, "morning_hit": m_hit,
            "timeline": [{"at": r["ts"], "expected": r["expected"], "confidence": r["confidence"], "spy": r["spy"], "move_spy_pct": r["move_spy_pct"], "hit": r["hit"]} for r in reads],
            "how": "Each 15-minute read is a hit when SPY closed on the side it expected (sideways: within 0.15% of the read price). The morning call is scored the same way against the full day."}


def _spy_price_at_factory(day: str):
    """`price_at(ts)` over SPY 5-minute bars for the day: the close of the last bar at or before ts."""
    try:
        bars = fetch.download(["SPY"], period="5d", interval="5m", prepost=False)
        f = fetch.frame_for(bars, "SPY")
    except Exception:  # noqa: BLE001
        f = None
    if f is None or f.empty or "Close" not in f:
        return lambda ts: None
    idx = [x.timestamp() for x in f.index]
    closes = [float(c) for c in f["Close"]]
    import bisect
    def price_at(ts: float):
        i = bisect.bisect_right(idx, ts) - 1
        if i < 0 or ts - idx[i] > 20 * 60:       # no bar within 20 minutes: market was closed
            return None
        return closes[i]
    return price_at


def _fill_paths(day: str) -> int:
    from .analyze import score_direction
    return db.fill_direction_paths(day, _spy_price_at_factory(day), score_direction)


def _score_pending_days() -> int:
    """Safety net: score any past day whose reads never got a close score (the close briefing did not run)."""
    from .analyze import score_direction
    now = fetch.now_et()
    today = now.date().isoformat()
    after_close = now.hour * 60 + now.minute >= 16 * 60 + 10 and now.weekday() < 5
    days = db.unscored_direction_days((now.date() + timedelta(days=1)).isoformat() if after_close else today)
    if not days:
        return 0
    hist = fetch.download(["SPY", "QQQ"], period="1mo", interval="1d")
    n = 0
    for day in days:
        try:
            fs, fq = fetch.frame_for(hist, "SPY"), fetch.frame_for(hist, "QQQ")
            cs = next((float(c) for d, c in zip(fs.index.date, fs["Close"]) if d.isoformat() == day), None) if fs is not None else None
            cq = next((float(c) for d, c in zip(fq.index.date, fq["Close"]) if d.isoformat() == day), None) if fq is not None else None
            if day == today and (not cs or not cq):
                q = fetch.fetch_quotes(["SPY", "QQQ"])
                cs, cq = (q.get("SPY") or {}).get("last"), (q.get("QQQ") or {}).get("last")
            if cs and cq:
                db.score_day_directions(day, cs, cq, score_direction)
                db.score_analysis(day, {"SPY": cs, "QQQ": cq}, score_direction)
                _fill_paths(day)
                n += 1
                log.info("scored pending direction reads for %s at SPY %.2f", day, cs)
        except Exception:  # noqa: BLE001
            log.exception("pending scoring failed for %s", day)
    return n


def _lessons(stats: dict[str, Any]) -> list[str]:
    """Plain-word takeaways from the scored history: what worked, what did not. Needs scored reads."""
    out: list[str] = []
    rate = lambda x: (x.get("hits") or 0) / x["scored"] * 100 if x.get("scored") else None
    tot = stats.get("totals") or {}
    if (tot.get("scored") or 0) < 10:
        return [f"Only {tot.get('scored') or 0} reads scored so far; lessons need at least 10. Every read is being logged and scored at the close and one hour on."]
    out.append(f"{tot['scored']} reads scored over the window: {round(rate(tot))}% right at the close, {round((tot.get('hits_60') or 0) / tot['scored_60'] * 100) if tot.get('scored_60') else 0}% right one hour later.")
    def best_worst(rows, label, key):
        rows = [r for r in rows if (r.get("scored") or 0) >= 5]
        if len(rows) < 2:
            return
        rows.sort(key=lambda r: rate(r))
        w, b = rows[0], rows[-1]
        out.append(f"{label}: '{str(b[key]).replace('_', ' ')}' worked best ({round(rate(b))}% of {b['scored']}); '{str(w[key]).replace('_', ' ')}' worked worst ({round(rate(w))}% of {w['scored']}).")
    best_worst(stats.get("by_driver") or [], "By reason", "driver")
    best_worst(stats.get("by_expected") or [], "By call", "expected")
    best_worst(stats.get("by_hour") or [], "By hour (ET)", "hour")
    conf = {r["conviction"]: r for r in stats.get("by_conviction") or []}
    if conf.get("high", {}).get("scored", 0) >= 5 and conf.get("low", {}).get("scored", 0) >= 5:
        hi, lo = rate(conf["high"]), rate(conf["low"])
        out.append(f"Conviction {'is' if hi > lo + 5 else 'is not'} informative: HIGH reads {round(hi)}% right vs LOW reads {round(lo)}%.")
    src = {r["source"]: r for r in stats.get("by_source") or []}
    if src.get("rules", {}).get("scored", 0) >= 5 and src.get("model", {}).get("scored", 0) >= 5:
        out.append(f"Model reads {round(rate(src['model']))}% right vs backup rules {round(rate(src['rules']))}%.")
    return out


async def direction_loop() -> None:
    """Every 15 minutes of the regular session: a technicals-plus-mood read on where the market goes into the close."""
    from .analyze import Judge, intraday_read
    if not state.get("direction_at"):
        # after a restart, continue the 15-minute rhythm from the last stored read instead of reading again at once
        try:
            last = db.day_directions(fetch.now_et().date().isoformat())
            if last:
                state["direction_at"] = float(last[-1]["ts"])
        except Exception:  # noqa: BLE001
            pass
    while True:
        try:
            if state.get("report") and fetch.market_state() == "open" and time.time() - state.get("direction_at", 0) >= 15 * 60:
                read = await intraday_read(state["report"], Judge(enabled=USE_AI, gate="intraday"))   # model once an hour, rules in between
                read["id"] = db.log_direction(read)
                state["direction"] = read; state["direction_at"] = time.time()
                log.info("direction read: %s (%.2f) %s", read.get("expected"), read.get("confidence") or 0, read.get("driver"))
                await asyncio.to_thread(_fill_paths, read.get("date") or fetch.now_et().date().isoformat())
            elif fetch.market_state() != "open" and time.time() - state.get("pending_scored_at", 0) >= 3600:
                state["pending_scored_at"] = time.time()
                await asyncio.to_thread(_score_pending_days)
                await asyncio.to_thread(_fill_paths, fetch.now_et().date().isoformat())
        except Exception:  # noqa: BLE001
            log.exception("direction read failed")
        await asyncio.sleep(60)


@app.get("/api/direction/check")
async def api_direction_check(request: Request, day: str = "") -> JSONResponse:
    """Intraday check: every read of the day, what SPY has done since each one, and the scored history
    broken down so we can see what works. Admin only (the public track record stays public)."""
    _require_admin(request)
    from .analyze import score_direction
    today = fetch.now_et().date().isoformat()
    day = day or today
    reads = await asyncio.to_thread(db.day_directions, day)
    ms = fetch.market_state()
    q = fetch.fetch_quotes(["SPY", "QQQ"]) if day == today else {}
    spy_now = (q.get("SPY") or {}).get("last"); spy_chg = (q.get("SPY") or {}).get("change_pct")
    qqq_now = (q.get("QQQ") or {}).get("last"); qqq_chg = (q.get("QQQ") or {}).get("change_pct")
    for r in reads:
        ref = r.get("close_spy") or (spy_now if day == today else None)
        r["move_now"] = (ref / r["spy"] - 1) * 100 if ref and r.get("spy") else None
        live = score_direction(r["expected"], r["move_now"]) if r.get("expected") else None
        if live is not None and r["expected"] != "sideways" and abs(r["move_now"] or 0) < 0.05:
            live_status = "flat"                      # too small to call either way yet
        else:
            live_status = {1: "on_track", 0: "against"}.get(live, "pending")
        r["status"] = ("no_read" if not r.get("expected") else "hit" if r.get("hit") == 1 else "miss" if r.get("hit") == 0 else live_status)
    on_track = sum(1 for r in reads if r["status"] in ("on_track", "hit"))
    judged = sum(1 for r in reads if r["status"] in ("on_track", "against", "hit", "miss"))
    morning = (state.get("briefs") or {}).get("morning") if day == today else None
    if not morning:
        try:
            fpath = _brief_file(day, "morning")
            morning = json.loads(fpath.read_text()) if fpath.exists() else None
        except Exception:  # noqa: BLE001
            morning = None
    m_idx = ((morning or {}).get("indexes") or {})
    m_call = {sym: (((m_idx.get(sym) or {}).get("ai") or {}).get("next_move") or {}).get("choice") for sym in ("SPY", "QQQ")}
    m_expected = {"push_higher": "higher", "rebound": "higher", "break_lower": "lower", "pullback_then_higher": "lower", "range_bound": "sideways"}
    morning_row = {"call": m_call, "expected": m_expected.get(m_call.get("SPY")), "source": (morning or {}).get("source"),
                   "status": {1: "on_track", 0: "against"}.get(score_direction(m_expected.get(m_call.get("SPY")), spy_chg), "pending") if m_call.get("SPY") else "none"}
    stats = await asyncio.to_thread(db.direction_stats, 30)
    close = None
    try:
        fpath = _brief_file(day, "close")
        close = (json.loads(fpath.read_text()) or {}).get("scorecard") if fpath.exists() else None
    except Exception:  # noqa: BLE001
        close = None
    return JSONResponse({"day": day, "market_state": ms, "spy": {"last": spy_now, "chg_pct": spy_chg}, "qqq": {"last": qqq_now, "chg_pct": qqq_chg},
                         "reads": reads, "summary": {"reads": len(reads), "no_read": sum(1 for r in reads if r["status"] == "no_read"), "on_track": on_track, "judged": judged,
                                                     "scored": sum(1 for r in reads if r.get("hit") is not None), "hits": sum(1 for r in reads if r.get("hit") == 1)},
                         "morning": morning_row, "close": close, "stats": stats, "lessons": _lessons(stats),
                         "how": "A read is on track while SPY is on the side it called (sideways: within 0.15% of the read price). It is scored for good at the close, and again one hour after the read, so we learn which reasons and hours work."},
                        headers={"Cache-Control": "no-store"})


@app.get("/api/direction/day")
async def api_direction_day(day: str = "") -> JSONResponse:
    day = day or fetch.now_et().date().isoformat()
    return JSONResponse(await asyncio.to_thread(db.day_detail, day), headers={"Cache-Control": "no-store"})


@app.get("/api/direction")
async def api_direction() -> JSONResponse:
    day = fetch.now_et().date().isoformat()
    today = await asyncio.to_thread(db.day_directions, day)
    latest = state.get("direction")
    if not latest and today:
        latest = {"at": datetime.fromtimestamp(today[-1]["ts"], tz=config.ET).isoformat(), "expected": today[-1]["expected"], "confidence": today[-1]["confidence"], "driver": today[-1]["driver"], "facts": None}
    last = None
    if not today:
        stats_days = [x["day"] for x in (await asyncio.to_thread(db.direction_stats, 10)).get("by_day", []) if x.get("day") and x["day"] < day]
        if stats_days:
            keep = ("ts", "spy", "expected", "confidence", "driver", "close_spy", "hit")
            last = {"day": max(stats_days), "rows": [{k: r.get(k) for k in keep} for r in await asyncio.to_thread(db.day_directions, max(stats_days))]}
    return JSONResponse({"status": "ok" if latest else "none", "market_state": fetch.market_state(), "latest": latest, "today": today, "last": last, "next_in_s": max(0, int(15 * 60 - (time.time() - state.get("direction_at", 0)))) if state.get("direction_at") else None,
                         "stats": await asyncio.to_thread(db.direction_stats, 30)}, headers={"Cache-Control": "no-store"})


async def brief_scheduler() -> None:
    """Three briefings a day, each built once when its time arrives: 07:00 morning (every day, emailed),
    13:00 midday and 16:30 after the close (market days). A slot is only built inside its own window,
    so a restart at night does not fake a midday card."""
    while True:
        try:
            now = fetch.now_et()
            today = now.date().isoformat()
            mins = now.hour * 60 + now.minute
            if state.get("briefs_day") != today:
                state["briefs"] = _load_briefs(today); state["briefs_day"] = today
                state["brief"] = state["briefs"].get("morning")
                if not state["briefs"]:                                   # nothing yet today: keep yesterday's cards visible until the morning one lands
                    y = (now.date() - timedelta(days=1)).isoformat()
                    state["briefs_prev"] = _load_briefs(y); state["briefs_prev_day"] = y
            # the morning email retries every 30 minutes until at least one message goes out (mail provider hiccups)
            morning = (state.get("briefs") or {}).get("morning")
            if morning and mins >= 7 * 60 and mins < 15 * 60 and not _read_marker(_brief_dir() / f"{today}.mailed")[1] and not _bulk_blocked() and time.time() - state.get("brief_mail_try", 0) >= 1800:
                state["brief_mail_try"] = time.time()
                await asyncio.to_thread(_mail_brief, morning, today)
            # the after-close email retries every 30 minutes until 21:00
            closing = (state.get("briefs") or {}).get("close")
            cm = _brief_dir() / f"{today}-close.mailed"
            cm_data = json.loads(cm.read_text()) if cm.exists() and cm.read_text().strip().startswith("{") else None
            close_pending = (not cm.exists()) or (cm_data is not None and cm_data.get("remaining", 0) > 0 and not cm_data.get("manual"))
            if closing and mins >= 16 * 60 + 30 and mins < 23 * 60 and close_pending and time.time() - state.get("close_mail_try", 0) >= 1800:
                state["close_mail_try"] = time.time()
                await asyncio.to_thread(_mail_close, closing, today)
            weekday = now.weekday() < 5
            for i, (slot, start) in enumerate(BRIEF_SLOTS):
                end = BRIEF_SLOTS[i + 1][1] if i + 1 < len(BRIEF_SLOTS) else 24 * 60 + 7 * 60
                if slot == "close" and not weekday:
                    continue
                if start <= mins < end and slot not in (state.get("briefs") or {}) and not _brief_file(today, slot).exists():
                    await make_brief(today, slot)
        except Exception:  # noqa: BLE001
            log.exception("brief scheduler error")
        await asyncio.sleep(60)


async def scheduler() -> None:
    while True:
        try:
            last = state["last_build_finished"] or 0
            if time.time() - last >= _interval():
                await do_build("schedule")
        except Exception:  # noqa: BLE001
            log.exception("scheduler error")
        await asyncio.sleep(30)


@app.on_event("startup")
async def _startup() -> None:
    if USE_AI and not os.environ.get("TYPESAFE_API_KEY"):
        log.warning("TYPESAFE_API_KEY is not set: builds will run without model judgments until it is exported")
    if REPORT_PATH.exists():
        try:
            state["report"] = json.loads(REPORT_PATH.read_text())
            log.info("loaded cached report from %s", REPORT_PATH)
        except Exception:  # noqa: BLE001
            log.exception("could not load cached report")
    if USERS_PATH.exists():
        log.info("imported %d accounts from users.json into %s", db.import_legacy_json(USERS_PATH), db.DB_PATH)
    asyncio.create_task(scheduler())
    asyncio.create_task(brief_scheduler())
    asyncio.create_task(direction_loop())
    asyncio.create_task(stocktwits_loop())
    asyncio.create_task(odds_loop())
    asyncio.create_task(gamma_loop())
    asyncio.create_task(funds13f_loop())
    asyncio.create_task(pros_loop())
    asyncio.create_task(desk_loop())
    asyncio.create_task(live_scanner())


from .render import static_version as _static_version
_APP_VERSION = _static_version()


@app.get("/")
async def index(request: Request) -> HTMLResponse:
    """Serve index.html with asset URLs versioned by file mtime, so a deploy never fights a browser cache."""
    html = (config.STATIC_DIR / "index.html").read_text()
    html = html.replace('<script src="/static/app.js"></script>', f'<script>window.MU_VERSION = "{_APP_VERSION}";</script>\n<script src="/static/app.js"></script>')
    html = html.replace("__PUBLIC_URL__", os.environ.get("MU_PUBLIC_URL", "").rstrip("/") or _public_url(request)).replace("__APP_URL__", "").replace("__API_URL__", "")
    for name in ("app.js", "tokens.css", "styles.css"):
        v = int((config.STATIC_DIR / name).stat().st_mtime)
        html = html.replace(f"/static/{name}", f"/static/{name}?v={v}")
    return HTMLResponse(html, headers={"Cache-Control": "no-cache, must-revalidate"})


@app.get("/api/report")
async def api_report() -> JSONResponse:
    if state["report"] is None:
        raise HTTPException(status_code=503, detail="first build in progress")
    return JSONResponse(state["report"], headers={"Cache-Control": "no-store"})


@app.get("/api/status")
async def api_status(request: Request) -> dict[str, Any]:
    r = state["report"]
    now = time.time()
    return {
        "local": _on_this_mac(request),          # this machine's own browser, not a visitor through the public address
        "building": state["building"],
        "build_id": r["build_id"] if r else None,
        "generated_at": r["generated_at"] if r else None,
        "market_state": fetch.market_state(),
        "last_error": state["last_error"],
        "builds": state["builds"],
        "next_scheduled_in_s": max(0, int(_interval() - (now - (state["last_build_finished"] or 0)))),
        "refresh_available_in_s": max(0, int(config.REFRESH_COOLDOWN_S - (now - state["last_manual_refresh"]))),
        "ai_schedule": ai_budget.describe(),
        "ai_enabled": USE_AI,
        "app_version": _APP_VERSION,
    }


@app.post("/api/refresh")
async def api_refresh() -> JSONResponse:
    now = time.time()
    wait = config.REFRESH_COOLDOWN_S - (now - state["last_manual_refresh"])
    if state["building"]:
        return JSONResponse({"status": "building"}, status_code=202)
    if wait > 0:
        return JSONResponse({"status": "cooldown", "retry_in_s": int(wait)}, status_code=429)
    state["last_manual_refresh"] = now
    asyncio.create_task(do_build("manual"))
    return JSONResponse({"status": "started"}, status_code=202)


@app.get("/healthz")
async def healthz() -> dict[str, Any]:
    return {"ok": True, "has_report": state["report"] is not None}


@app.get("/symbols.json")
async def symbols() -> JSONResponse:
    """Search index: every US-listed stock and ETF as [symbol, name, kind, exchange]."""
    rows = await asyncio.to_thread(fetch.fetch_symbol_index)
    return JSONResponse(rows, headers={"Cache-Control": "public, max-age=3600"})


@app.get("/api/stock/{ticker}")
async def api_stock(ticker: str, request: Request) -> JSONResponse:
    """Full analysis for one ticker on demand (a name added to a watchlist on the page).
    Cached for the life of the current report; re-analysed after the next build."""
    t = ticker.upper().strip()
    if not t.isascii() or len(t) > 10 or any(ch not in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-." for ch in t):
        raise HTTPException(status_code=400, detail="bad ticker")
    r = state["report"]
    if r:
        for s in r["stocks"]:
            if s["ticker"] == t:
                return JSONResponse({"status": "ok", "source": "report", "stock": s}, headers={"Cache-Control": "no-store"})
    cached = state["adhoc"].get(t)
    if cached and cached.get("build_id") == (r or {}).get("build_id"):
        return JSONResponse({"status": "ok", "source": "adhoc", "stock": cached["stock"]}, headers={"Cache-Control": "no-store"})
    if t in state["adhoc_inflight"]:
        return JSONResponse({"status": "building"}, status_code=202)
    state["adhoc_inflight"].add(t)
    try:
        tone = (((r or {}).get("regime") or {}).get("tone") or {}).get("choice", "mixed")
        rec = await asyncio.to_thread(lambda: asyncio.run(analyze_ticker(t, tone, USE_AI, gate="never")))   # no visitor-triggered model calls
    except Exception as e:  # noqa: BLE001
        log.exception("adhoc analysis failed for %s", t)
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}")
    finally:
        state["adhoc_inflight"].discard(t)
    if rec is None:
        raise HTTPException(status_code=404, detail=f"no price history for {t}")
    state["adhoc"][t] = {"build_id": (r or {}).get("build_id"), "stock": rec}
    db.log_activity(_session_email(request), "analyzed", t)
    a = rec.get("ai") or {}
    rows = [{"ticker": t, "kind": k, "verdict": a[q]["choice"], "price": rec.get("last_price"), "build_id": (r or {}).get("build_id")}
            for k, q in (("intraday", "intraday"), ("long_term", "long_term")) if a.get(q)]
    if (rec.get("verdict") or {}).get("code"):
        rows.append({"ticker": t, "kind": "swing", "verdict": rec["verdict"]["code"], "price": rec.get("last_price"), "build_id": (r or {}).get("build_id")})
    db.log_verdicts(rows)
    return JSONResponse({"status": "ok", "source": "adhoc", "stock": rec}, headers={"Cache-Control": "no-store"})


@app.post("/api/watchlist")
async def api_watchlist(request: Request, payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    """The page sends every ticker across its lists; scheduled builds then analyse them fully."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    tickers = payload.get("tickers") or []
    if not isinstance(tickers, list):
        raise HTTPException(status_code=400, detail="tickers must be a list")
    saved = config.save_dynamic_watchlist([str(t) for t in tickers])
    return {"status": "ok", "tickers": saved}


_news_cache: dict[str, Any] = {"at": 0.0, "items": []}


@app.get("/api/news")
async def api_news() -> JSONResponse:
    """Live headline feed for the home page: market seeds plus every watchlist ticker, refreshed at most every 2 minutes."""
    now = time.time()
    if now - _news_cache["at"] > 120:
        symbols = list(dict.fromkeys(config.NEWS_SEED_SYMBOLS + config.load_watchlist()))[:40]
        try:
            items = await asyncio.to_thread(fetch.fetch_news, symbols, 6, 24)
        except Exception as e:  # noqa: BLE001
            log.warning("news feed failed: %s", e)
            items = _news_cache["items"]
        r = state["report"] or {}
        judged = {h.get("id"): h.get("ai") for h in r.get("headlines", []) if h.get("id") and h.get("ai")}
        reads: dict[str, Any] = fetch._cache_get("news_reads", 7 * 86400) or {}
        for it in items:
            it["ai"] = judged.get(it["id"]) or reads.get(it["id"])
        fresh = [it for it in items[:60] if not it.get("ai")][:30]
        if fresh:                                            # read each new headline once so the feed can keep only what matters
            from .analyze import Judge, _headline_state
            ans = await Judge(enabled=USE_AI, gate="headlines").run_many([_headline_state(h) for h in fresh], J.HEADLINE_QUESTIONS)
            changed = False
            for it, a in zip(fresh, ans):
                if a:
                    it["ai"] = a
                    if not any(isinstance(v, dict) and v.get("rules") for v in a.values()):   # keep only model reads;
                        reads[it["id"]] = a; changed = True                                     # rule reads are redone at the next window
            if changed:
                fetch._cache_put("news_reads", reads)
        _news_cache.update(at=now, items=items[:60])
    return JSONResponse({"items": _news_cache["items"], "as_of": _news_cache["at"]}, headers={"Cache-Control": "no-store"})


# ---------------------------------------------------------------------------
# Sign-in: email -> one-time link -> signed session cookie; then disclaimer + picks
# ---------------------------------------------------------------------------
import base64
import hashlib
import hmac
import re
import secrets
import smtplib
from email.message import EmailMessage

USERS_PATH = DATA_DIR / "users.json"
TOKENS_PATH = DATA_DIR / "auth_tokens.json"
SESSION_COOKIE = "mu_session"
SESSION_DAYS = 30
LINK_MINUTES = 10
EXPIRED_KEEP_S = 24 * 3600      # remember expired tokens so an old link can trigger a fresh email
_EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")   # a safe charset: a stored email can never carry HTML markup


def _secret() -> bytes:
    env = os.environ.get("MU_SECRET")
    if env:
        return env.encode()
    path = DATA_DIR / ".secret"
    if not path.exists():
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        path.write_text(secrets.token_urlsafe(48))
        try:
            path.chmod(0o600)
        except OSError:
            pass
    return path.read_text().strip().encode()


def _load(path: Path) -> dict[str, Any]:
    try:
        return json.loads(path.read_text())
    except Exception:  # noqa: BLE001
        return {}


def _save(path: Path, data: dict[str, Any]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=1))


def _sign(payload: str) -> str:
    mac = hmac.new(_secret(), payload.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=") + "." + base64.urlsafe_b64encode(mac).decode().rstrip("=")


def _unsign(value: str | None) -> str | None:
    if not value or "." not in value:
        return None
    body, sig = value.rsplit(".", 1)
    try:
        payload = base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)).decode()
    except Exception:  # noqa: BLE001
        return None
    expect = _sign(payload).rsplit(".", 1)[1]
    return payload if hmac.compare_digest(expect, sig) else None


def _raw_session(request: Request) -> str | None:
    """The session value: the cookie, or a bearer token the static copy stored after the emailed link."""
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer ") and len(auth) > 20:
        return auth[7:].strip()
    return request.cookies.get(SESSION_COOKIE)


def _https(request: Request) -> bool:
    """True when the browser reached us over HTTPS (directly or via a trusted proxy header), so the session cookie can be marked Secure."""
    if request.url.scheme == "https":
        return True
    return request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower() == "https"


def _local_admin_enabled() -> bool:
    """Owner instant-admin on this machine (no email link). On by default, because emailed links to the owner have
    been unreliable; set MU_LOCAL_ADMIN=0 to require the verified email link for admin even on this machine."""
    return os.environ.get("MU_LOCAL_ADMIN", "1").strip().lower() not in ("0", "false", "no")


def _session_email(request: Request) -> str | None:
    """Signed cookie or bearer token AND a live, logged-in row in the sessions table."""
    raw = _raw_session(request)
    payload = _unsign(raw)
    if not payload:
        return None
    email, _, exp = payload.partition("|")
    try:
        if float(exp) <= time.time():
            return None
    except ValueError:
        return None
    sess = db.session(raw)
    return email if sess and sess["email"] == email else None


def _public_url(request: Request) -> str:
    env = os.environ.get("MU_PUBLIC_URL")
    if env:
        return env.rstrip("/")
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    host = request.headers.get("x-forwarded-host", request.headers.get("host", "localhost:8000"))
    return f"{proto}://{host}"


def _send_link(email: str, link: str) -> bool:
    if not mail.status()["configured"]:
        return False
    subject, text, html = mail.signin_email(link, LINK_MINUTES)
    mail.send_account(email, subject, text, html)
    return True


@app.get("/api/auth/mail-status")
async def auth_mail_status() -> dict[str, Any]:
    """What the sign-in card shows: which transport sends the links and from whom (never the credentials)."""
    return {**mail.status(), "instant_login": instant_login_on()}


async def _issue_link(request: Request, email: str) -> dict[str, Any]:
    """Create a single-use token for `email`, email the link (or hand it back locally), rate-limited to one a minute."""
    if db.recent_token_for(email, 60):
        raise HTTPException(status_code=429, detail="a link was sent less than a minute ago; check your inbox")
    token = secrets.token_urlsafe(32)
    db.create_token(token, email, LINK_MINUTES * 60)
    db.log_activity(email, "link_requested")
    owner = email.lower() in config.ADMIN_EMAILS
    # Owner verification must use the configured HTTPS public origin, not request headers.
    origin = ((os.environ.get("MU_PUBLIC_URL") or "https://oneview.tail816da6.ts.net").rstrip("/")
              if owner else _public_url(request))
    link = f"{origin}/auth/verify?token={token}"
    sent = False
    try:
        sent = await asyncio.to_thread(_send_link, email, link)
    except Exception as e:  # noqa: BLE001
        log.warning("email delivery failed for %s: %s", email, e)
    out: dict[str, Any] = {"status": "sent" if sent else "not_sent", "email": email, "expires_in_s": LINK_MINUTES * 60, "expires_in_min": LINK_MINUTES}
    if not sent and not owner:
        log.info("SIGN-IN LINK for %s: %s", email, link)
        if os.environ.get("MU_DEV_LINKS", "1") not in ("0", "false", "no"):
            out["dev_link"] = link          # no mail server configured: hand the link to the page (local use)
    return out


def instant_login_on() -> bool:
    """Email-only sign-in is the default: no mail is sent. MU_INSTANT_LOGIN=0 brings back the emailed link."""
    return os.environ.get("MU_INSTANT_LOGIN", "1").strip() not in ("0", "false", "off", "no")


def _client_ip(request: Request) -> str:
    return (request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            or (request.client.host if request.client else "") or "?")


_instant_hits: dict[str, list[float]] = {}
INSTANT_PER_IP_HOUR = 12
_PROXY_HEADERS = ("x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "forwarded", "via", "cf-connecting-ip",
                  "cf-ray", "cdn-loop", "tailscale-user-login", "tailscale-funnel-request")


def _on_this_mac(request: Request) -> bool:
    """True only for a browser on this machine talking straight to the server (http://127.0.0.1:8000).

    Both public routes, the Tailscale Funnel and the Cloudflare tunnel, also reach the server from 127.0.0.1, but
    they always add forwarding headers that a visitor cannot remove. Any of those headers, a public host name, or a
    page from another site making the request means it did not come from this machine's own OneView page."""
    if (request.client.host if request.client else "") not in ("127.0.0.1", "::1"):
        return False
    h = request.headers
    if any(h.get(k) for k in _PROXY_HEADERS):
        return False
    if (h.get("host") or "").rsplit(":", 1)[0].lower() not in ("127.0.0.1", "localhost"):
        return False
    origin = h.get("origin")
    return not origin or re.fullmatch(r"http://(127\.0\.0\.1|localhost)(:\d+)?", origin) is not None


@app.post("/api/auth/request")
async def auth_request(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    email = str(payload.get("email", "")).strip().lower()
    if not _EMAIL_RE.match(email) or len(email) > 120:
        raise HTTPException(status_code=400, detail="enter a valid email address")
    if payload.get("agreed") is not True:
        raise HTTPException(status_code=400, detail="tick the box to confirm OneView is for information and entertainment only")
    db.record_agreement(email, config.TERMS_VERSION, _client_ip(request), request.headers.get("user-agent", ""))
    owner = email in config.ADMIN_EMAILS
    if not owner:
        # Members sign in with their email and password. Email-only sign-in ended on 2026-12-21.
        raise HTTPException(status_code=409, detail="This account has a password. Sign in with your email and password." if db.credential(email)
                            else "Email-only sign-in has ended. Choose Create account and set a password for this email.")
    if owner and _on_this_mac(request) and _local_admin_enabled():
        # The owner at this machine's own keyboard: no emailed link (the mail service has been refusing them).
        # From the public address the link is still required, so nobody outside can become admin this way.
        db.ensure_user(email)
        db.touch_login(email)
        ua = request.headers.get("user-agent", "")
        db.log_activity(email, "login", f"owner on this machine · {ua[:80]}")
        log.info("owner sign-in on this machine (no email link)")
        cookie = _sign(f"{email}|{time.time() + SESSION_DAYS * 86400}")
        db.open_session(cookie, email, SESSION_DAYS * 86400, ua, verified=True)
        resp = JSONResponse({"status": "instant", "token": cookie, "email": email}, headers={"Cache-Control": "no-store"})
        resp.set_cookie(SESSION_COOKIE, cookie, max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=_https(request))
        return resp
    if owner or not instant_login_on():
        issued = await _issue_link(request, email)
        if owner and issued["status"] != "sent":
            raise HTTPException(status_code=503, detail="The verified sign-in email could not be delivered. Please try again shortly.")
        return JSONResponse(issued, headers={"Cache-Control": "no-store"})
    # Email-only sign-in: no link is sent. Tracked, rate-limited per network address, never admin. Pressing
    # Continue is the agreement to the not-advice note printed under the button, so there is no second step.
    ip = _client_ip(request); now = time.time()
    hits = [h for h in _instant_hits.get(ip, []) if now - h < 3600]
    if len(hits) >= INSTANT_PER_IP_HOUR:
        raise HTTPException(status_code=429, detail="too many sign-ins from this network; try again in an hour")
    _instant_hits[ip] = hits + [now]
    u = db.ensure_user(email)
    db.touch_login(email)
    if not u.get("name"):
        db.set_name(email, email.split("@")[0])
    if not u.get("accepted_disclaimer_at"):
        db.accept_disclaimer(email)
    if not (db.profile(email) or {}).get("tickers"):
        db.set_watchlist(email, list(config.DEFAULT_WATCHLIST))
    ua = request.headers.get("user-agent", "")
    db.log_activity(email, "login_instant", f"ip {ip} · {ua[:150]}")
    log.info("instant sign-in (email not verified): %s from %s", email, ip)
    cookie = _sign(f"{email}|{time.time() + SESSION_DAYS * 86400}")
    db.open_session(cookie, email, SESSION_DAYS * 86400, ua, verified=False)
    resp = JSONResponse({"status": "instant", "token": cookie, "email": email})
    resp.set_cookie(SESSION_COOKIE, cookie, max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=_https(request))
    return resp


# ---- User ID + password ------------------------------------------------------------
_USERNAME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9._-]{2,23}$")
PW_MIN, PW_MAX = 8, 128
RESET_MINUTES = 30
LOGIN_FAILS, LOGIN_WINDOW_S = 8, 15 * 60            # wrong passwords per account from one network, then a pause
LOGIN_FAILS_ACCOUNT = 30                             # and per account from everywhere, so a stranger's guesses do not lock the member out early
_login_fails: dict[str, list[float]] = {}
_register_hits: dict[str, list[float]] = {}
REGISTER_PER_IP_HOUR = 10                            # phones on one mobile network can share an address
_DUMMY_SALT = secrets.token_bytes(16)


def _pw_hash(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2 ** 15, r=8, p=1, dklen=32, maxmem=2 ** 26).hex()


def _pw_problem(password: Any, email: str = "", username: str = "") -> str | None:
    """Why this password is not acceptable, in the member's words, or None when it is fine."""
    if not isinstance(password, str) or len(password) < PW_MIN:
        return f"Use at least {PW_MIN} characters for the password."
    if len(password) > PW_MAX:
        return f"Keep the password under {PW_MAX} characters."
    if password != password.strip():
        return "The password cannot start or end with a space."
    low = password.lower()
    if low in {"password", "12345678", "123456789", "qwertyuiop", "oneview123", "password1", "11111111"} or len(set(password)) < 4:
        return "That password is too easy to guess. Choose a longer or less common one."
    if (username and low == username.lower()) or (email and low in (email.lower(), email.split("@")[0].lower())):
        return "The password cannot be your User ID or your email."
    return None


def _throttled(bucket: dict[str, list[float]], key: str, limit: int, window_s: int) -> bool:
    now = time.time()
    hits = [h for h in bucket.get(key, []) if now - h < window_s]
    bucket[key] = hits
    return len(hits) >= limit


def _wait_minutes(bucket: dict[str, list[float]], key: str, window_s: int) -> int:
    hits = bucket.get(key) or [time.time()]
    return max(1, int((window_s - (time.time() - hits[0])) // 60) + 1)


def _pw_matches(cred: dict[str, Any] | None, password: str) -> bool:
    """Check a password. A stray space around it (phone keyboards and pasting add one) is forgiven. Runs the hash even with
    no account, so a missing account takes as long as a wrong password."""
    salt = bytes.fromhex(cred["pw_salt"]) if cred else _DUMMY_SALT
    want = cred["pw_hash"] if cred else ""
    tries = [password] + ([password.strip()] if password != password.strip() else [])
    return any([hmac.compare_digest(_pw_hash(p, salt), want) for p in tries]) and bool(cred)


def _clear_lockout(email: str) -> None:
    """The member proved who they are (right password, or the emailed link): forget the wrong tries on this account."""
    for k in [k for k in _login_fails if k == "id:" + email or k.startswith("id:" + email + "|")]:
        _login_fails.pop(k, None)


async def _deliver(email: str, message: tuple[str, str, str], what: str) -> bool:
    """Send one account email, trying again after 5 and 30 seconds. Never raises."""
    for wait in (0, 5, 30):
        if wait:
            await asyncio.sleep(wait)
        try:
            await asyncio.to_thread(mail.send_account, email, *message)
            return True
        except Exception as e:  # noqa: BLE001
            log.warning("%s email failed for %s: %s", what, email, e)
    db.log_activity(email, "account_email_failed", what)
    return False


def _tell_password_changed(email: str, how: str) -> None:
    """Let the member know their password changed, so a change they did not make is noticed."""
    if mail.status()["configured"]:
        site = os.environ.get("MU_SITE_URL", "").rstrip("/") or config.PUBLIC_URL
        _bg(_deliver(email, mail.password_changed_email(email, site), "password changed"))


def _start_session(request: Request, email: str, how: str, verified: bool = False, extra: dict[str, Any] | None = None) -> JSONResponse:
    """Open a session for `email` and answer in the same shape as the email-only sign-in, so the page has one path."""
    u = db.ensure_user(email)
    db.touch_login(email)
    if not u.get("accepted_disclaimer_at"):
        db.accept_disclaimer(email)
    if not (db.profile(email) or {}).get("tickers"):
        db.set_watchlist(email, list(config.DEFAULT_WATCHLIST))
    ua = request.headers.get("user-agent", "")
    db.log_activity(email, how, f"ip {_client_ip(request)} · {ua[:150]}")
    cookie = _sign(f"{email}|{time.time() + SESSION_DAYS * 86400}")
    db.open_session(cookie, email, SESSION_DAYS * 86400, ua, verified=verified)
    resp = JSONResponse({"status": "instant", "token": cookie, "email": email, **(extra or {})}, headers={"Cache-Control": "no-store"})
    resp.set_cookie(SESSION_COOKIE, cookie, max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=_https(request))
    return resp


VERIFY_HOURS = 24


async def _send_verify_link(email: str) -> tuple[bool, str]:
    """Mail the one-time link that confirms a new account's email. It opens on this server, so it works from any copy of the page."""
    token = "ev_" + secrets.token_urlsafe(32)
    db.create_token(token, email, VERIFY_HOURS * 3600)
    link = f"{_api_root()}/auth/confirm?t={token}"
    sent = False
    try:
        if mail.status()["configured"]:
            subject, text, html = mail.verify_email(link, VERIFY_HOURS, email)
            await asyncio.to_thread(mail.send_account, email, subject, text, html)
            sent = True
    except Exception as e:  # noqa: BLE001
        log.warning("confirmation email failed for %s: %s", email, e)
    return sent, link


def _confirm_page(title: str, text: str, ok: bool, email: str = "") -> HTMLResponse:
    site = os.environ.get("MU_SITE_URL", "").rstrip("/") or config.PUBLIC_URL
    who = "#em=" + quote(email, safe="") if email else ""      # after the #, so the address is never sent to a server or logged
    btn = f'<a href="{site}/?signin=1{"&confirmed=1" if ok else ""}{who}" style="display:inline-block;margin-top:24px;background:#FF7A2F;color:#1A0C03;text-decoration:none;font-weight:700;font-size:16px;padding:14px 30px;border-radius:10px">Sign in to OneView</a>'
    return HTMLResponse(f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>OneView</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#09090B;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#F5F5F7">
<main style="max-width:440px;margin:24px;padding:32px;background:#121216;border:1px solid #26262E;border-radius:16px">
<img src="/static/brand/oneview-logo.png?v=6" width="140" alt="OneView" style="display:block;height:auto">
<h1 style="margin:24px 0 8px;font-size:26px;line-height:1.2">{title}</h1><p style="margin:0;font-size:16px;line-height:1.6;color:#CFCFD6">{text}</p>{btn}</main></body></html>""",
                        status_code=200 if ok else 400, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


@app.get("/auth/confirm")
async def auth_confirm(request: Request, t: str = "") -> HTMLResponse:
    """The link in the confirmation email. Confirms the address, sends the welcome email, and points at the sign-in screen."""
    rec = None
    if t.startswith("ev_"):
        with db.connect() as con:
            row = con.execute("SELECT * FROM signin_tokens WHERE token = ?", (t,)).fetchone()
        rec = dict(row) if row else None
    cred = db.credential(rec["email"]) if rec else None
    if rec and cred and cred.get("verified") and rec.get("used_at"):
        return _confirm_page("Your email is already confirmed", "Sign in with your email and password.", True, rec["email"])
    if not rec or not cred or rec.get("used_at") or rec["expires"] < time.time():
        return _confirm_page("This link has expired", "Sign in with your email and password and we send you a fresh confirmation link.", False)
    email = rec["email"]
    if not db.claim_token(t):                            # a second click landed at the same moment; the first one did the work
        return _confirm_page("Your email is already confirmed", "Sign in with your email and password.", True, email)
    db.ensure_user(email)
    db.mark_email_verified(email)
    db.close_sessions(email)                             # sessions from the old email-only sign-in never proved the inbox: they end here
    db.log_activity(email, "email_confirmed", f"ip {_client_ip(request)}")
    _bg(_send_welcome(email))
    return _confirm_page("Email confirmed", "Your OneView account is ready. Sign in with your email and the password you chose. A welcome email is on its way.", True, email)


def _make_pw_link(request: Request, email: str) -> str:
    """A one-time link that lets whoever opens it choose the password for `email`."""
    token = "pw_" + secrets.token_urlsafe(32)
    db.create_token(token, email, RESET_MINUTES * 60)
    site = os.environ.get("MU_SITE_URL", "").rstrip("/")
    base = site or (os.environ.get("MU_PUBLIC_URL") or _public_url(request)).rstrip("/")
    link = f"{base}/?reset=1&rt={token}"      # before any #: some mail apps drop that part. Kept short, long links look like spam
    return link


async def _send_pw_link(request: Request, email: str, new: bool) -> tuple[bool, str]:
    """Make a one-time password link for `email` and mail it. Returns (mailed, link)."""
    link = _make_pw_link(request, email)
    sent = False
    try:
        if mail.status()["configured"]:
            subject, text, html = mail.reset_email(link, RESET_MINUTES, email, new=new)
            await asyncio.to_thread(mail.send_account, email, subject, text, html)
            sent = True
    except Exception as e:  # noqa: BLE001
        log.warning("password link email failed for %s: %s", email, e)
    return sent, link


_bg_tasks: set = set()


def _bg(coro) -> None:
    """Run a coroutine without making the request wait for it."""
    t = asyncio.ensure_future(coro)
    _bg_tasks.add(t)
    t.add_done_callback(_bg_tasks.discard)


async def _send_welcome(email: str) -> bool:
    """One welcome email per new password account. Never raises: a mail problem must not undo the account."""
    try:
        if not mail.status()["configured"]:
            return False
        site = os.environ.get("MU_SITE_URL", "").rstrip("/") or config.PUBLIC_URL
        subject, text, html = mail.welcome_email(email, site)
        await asyncio.to_thread(mail.send_account, email, subject, text, html)
        db.log_activity(email, "welcome_email_sent", "")
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("welcome email failed for %s: %s", email, e)
        return False


@app.post("/api/auth/register")
async def auth_register(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    """Create a member's password account. They sign in with their email; a User ID is optional. The email is not
    verified here, so the session is never an admin one. A welcome email goes out once the account exists."""
    email = str(payload.get("email", "")).strip().lower()
    username = str(payload.get("username", "")).strip()
    password = payload.get("password")
    if not _EMAIL_RE.match(email) or len(email) > 120:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    if username and not _USERNAME_RE.match(username):
        raise HTTPException(status_code=400, detail="Choose a User ID of 3 to 24 letters and numbers, starting with a letter. Dots, dashes and underscores are fine.")
    if payload.get("agreed") is not True:
        raise HTTPException(status_code=400, detail="Tick the box to confirm OneView is for information and entertainment only.")
    if email in config.ADMIN_EMAILS:
        # The owner's address can open the admin tools, so it is confirmed by email before it gets a password.
        if db.credential(email):
            raise HTTPException(status_code=409, detail="That email already has a password. Sign in, or use Forgot password.")
        out: dict[str, Any] = {"status": "confirm", "minutes": RESET_MINUTES, "mail": False}
        if not db.recent_token_for(email, 60, "pw_"):
            sent, link = await _send_pw_link(request, email, new=True)
            out["mail"] = sent
            if not sent and _on_this_mac(request):
                out["dev_link"] = link
        else:
            out["mail"] = bool(mail.status()["configured"])
        return JSONResponse(out, headers={"Cache-Control": "no-store"})
    problem = _pw_problem(password, email, username)
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    ip = _client_ip(request)
    if _throttled(_register_hits, ip, REGISTER_PER_IP_HOUR, 3600):
        raise HTTPException(status_code=429, detail="Too many new accounts from this network. Try again in an hour.")
    existing = db.credential(email)
    if existing and existing.get("verified"):
        raise HTTPException(status_code=409, detail="That email already has a password. Sign in, or use Forgot password.")
    if username and db.username_taken(username, but_email=email):
        raise HTTPException(status_code=409, detail="That User ID is taken. Try another one.")
    _register_hits[ip].append(time.time())
    salt = secrets.token_bytes(16)
    digest = await asyncio.to_thread(_pw_hash, password, salt)
    db.ensure_user(email)
    confirm = bool(mail.status()["configured"])       # with no mail service (a local copy) there is no link to send, so the account opens at once
    # Not confirmed yet: the password does nothing until the emailed link is opened, and a new sign-up for the same address replaces it.
    db.set_credential(email, username or email, digest, salt.hex(), verified=not confirm)   # no User ID chosen: the email is the sign-in name
    if not db.ensure_user(email).get("name"):
        db.set_name(email, username or email.split("@")[0][:40])
    db.record_agreement(email, config.TERMS_VERSION, ip, request.headers.get("user-agent", ""))
    log.info("password account created: %s (%s) from %s%s", username or "-", email, ip, " · waiting for email confirmation" if confirm else "")
    if not confirm:
        return _start_session(request, email, "register_password", extra={"created": True, "welcome": False})
    with db.connect() as con:      # links from an earlier sign-up for this address die here, so an old link can never confirm a newer password
        con.execute("DELETE FROM signin_tokens WHERE email = ? AND token LIKE 'ev\\_%' ESCAPE '\\'", (email,))
    sent, _link = await _send_verify_link(email)
    db.log_activity(email, "email_confirmation_sent" if sent else "email_confirmation_failed", f"ip {ip}")
    return JSONResponse({"status": "verify", "email": email, "mail": sent, "hours": VERIFY_HOURS}, headers={"Cache-Control": "no-store"})


@app.post("/api/auth/login")
async def auth_login(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    """Sign in with a User ID (or the account's email) and password. One answer for every failure, so it never says which part was wrong."""
    login = str(payload.get("login", "")).strip()[:120]
    password = payload.get("password")
    bad = HTTPException(status_code=401, detail="That email or password is not right. No password yet, or forgot it? Use Forgot password and we email you a link.")
    if not login or not isinstance(password, str) or not password or len(password) > PW_MAX:
        raise bad
    ip = _client_ip(request)
    cred = db.credential(login)
    who = "id:" + (cred["email"] if cred else login.lower())                # User ID and email count as the same account
    for key, limit in (("ip:" + ip, LOGIN_FAILS * 3), (who + "|" + ip, LOGIN_FAILS), (who, LOGIN_FAILS_ACCOUNT)):
        if _throttled(_login_fails, key, limit, LOGIN_WINDOW_S):
            mins = _wait_minutes(_login_fails, key, LOGIN_WINDOW_S)
            raise HTTPException(status_code=429, detail=f"Too many tries. Wait {mins} minute{'' if mins == 1 else 's'}, or use Forgot password to get in now.")
    if not await asyncio.to_thread(_pw_matches, cred, password):
        now = time.time()
        for key in ("ip:" + ip, who + "|" + ip, who):
            _login_fails.setdefault(key, []).append(now)
        db.log_activity(cred["email"] if cred else None, "login_failed", f"ip {ip}")
        raise bad
    _clear_lockout(cred["email"])
    if not cred.get("verified"):
        # The password is right but the email was never confirmed: send the link again and keep the door shut.
        sent = True
        if not db.recent_token_for(cred["email"], 60, "ev_"):
            sent, _link = await _send_verify_link(cred["email"])
        raise HTTPException(status_code=403, detail=f"Confirm your email first. We sent a link to {cred['email']}. Open it, then sign in." if sent
                            else "Confirm your email first. The confirmation email could not be sent right now. Try again in a few minutes.")
    db.record_agreement(cred["email"], config.TERMS_VERSION, ip, request.headers.get("user-agent", ""))
    # An owner password only ever comes from the emailed link (register and reset both go through it), so it proves the inbox.
    return _start_session(request, cred["email"], "login_password", verified=cred["email"] in config.ADMIN_EMAILS)


@app.post("/api/auth/forgot")
async def auth_forgot(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    """Email a one-time reset link. The answer is the same whether or not the account exists."""
    login = str(payload.get("login", "")).strip()[:120]
    ip = _client_ip(request)
    out: dict[str, Any] = {"status": "ok", "minutes": RESET_MINUTES, "mail": bool(mail.status()["configured"])}
    if not login:
        raise HTTPException(status_code=400, detail="Enter your email address.")
    for key, limit in (("fg:" + ip, 12), ("fg:" + login.lower(), 6)):       # counted the same for known and unknown addresses
        if _throttled(_register_hits, key, limit, 3600):
            mins = _wait_minutes(_register_hits, key, 3600)
            raise HTTPException(status_code=429, detail=f"Too many reset requests. Use the newest email we sent, or try again in {mins} minute{'' if mins == 1 else 's'}.")
        _register_hits[key].append(time.time())
    cred = db.credential(login)
    # A member from before passwords has no password to reset: the same form sends them a link to set their first one.
    # The link only ever goes to the address on file, so asking for it gives nothing away. The owner sets theirs the same way.
    low = login.lower()
    target = cred["email"] if cred else (low if (low in config.ADMIN_EMAILS or db.user_exists(low)) else None)
    if target and not db.recent_token_for(target, 60, "pw_"):
        db.log_activity(target, "password_reset_requested", f"ip {ip}")
        link = _make_pw_link(request, target)
        if out["mail"]:                         # sent in the background with retries: the answer takes the same time for every address
            _bg(_deliver(target, mail.reset_email(link, RESET_MINUTES, target, new=not cred), "password link"))
        elif _on_this_mac(request):
            out["dev_link"] = link              # only ever shown to a browser on this machine
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.post("/api/auth/resend-confirm")
async def auth_resend_confirm(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    """Send the confirmation email again. The answer is the same whether or not an account is waiting for it."""
    email = str(payload.get("email", "")).strip().lower()[:120]
    key = "rc:" + _client_ip(request)
    if _throttled(_register_hits, key, 12, 3600):
        raise HTTPException(status_code=429, detail="Too many requests. Use the newest email we sent, or try again in an hour.")
    _register_hits[key].append(time.time())
    cred = db.credential(email)
    if cred and not cred.get("verified") and not db.recent_token_for(cred["email"], 50, "ev_"):
        token = "ev_" + secrets.token_urlsafe(32)
        db.create_token(token, cred["email"], VERIFY_HOURS * 3600)
        _bg(_deliver(cred["email"], mail.verify_email(f"{_api_root()}/auth/confirm?t={token}", VERIFY_HOURS, cred["email"]), "confirmation"))
        db.log_activity(cred["email"], "email_confirmation_sent", "asked again")
    return JSONResponse({"status": "ok"}, headers={"Cache-Control": "no-store"})


@app.post("/api/auth/reset-check")
async def auth_reset_check(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    """Is this password link still good? Asked when the page opens, so nobody types a new password into a dead link."""
    token, ip = str(payload.get("token", "")), _client_ip(request)
    if _throttled(_login_fails, "rs:" + ip, LOGIN_FAILS * 2, LOGIN_WINDOW_S):
        raise HTTPException(status_code=429, detail="Too many tries. Wait 15 minutes.")
    rec = db.peek_token(token) if token.startswith("pw_") else None
    if not rec:
        _login_fails["rs:" + ip].append(time.time())
        return JSONResponse({"valid": False}, headers={"Cache-Control": "no-store"})
    return JSONResponse({"valid": True, "email": rec["email"], "new": not db.credential(rec["email"])}, headers={"Cache-Control": "no-store"})


@app.post("/api/auth/change-password")
async def auth_change_password(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    """A signed-in member changes their password. The current one is asked for again, so an open screen is not enough."""
    email = _session_email(request)
    if not email:
        raise HTTPException(status_code=401, detail="Your session has ended. Sign in again.")
    current, password, ip = payload.get("current"), payload.get("password"), _client_ip(request)
    cred = db.credential(email)
    if not cred or not cred.get("verified"):
        raise HTTPException(status_code=409, detail="This account has no confirmed password yet. Use the emailed link to set one.")
    if not isinstance(current, str) or not current or len(current) > PW_MAX:
        raise HTTPException(status_code=400, detail="Enter your current password.")
    key = "cp:" + email
    if _throttled(_login_fails, key, LOGIN_FAILS, LOGIN_WINDOW_S):
        raise HTTPException(status_code=429, detail=f"Too many tries. Wait {_wait_minutes(_login_fails, key, LOGIN_WINDOW_S)} minutes, or have a link emailed to you.")
    if not await asyncio.to_thread(_pw_matches, cred, current):
        _login_fails[key].append(time.time())
        db.log_activity(email, "password_change_failed", f"ip {ip}")
        raise HTTPException(status_code=403, detail="The current password is not right.")
    problem = _pw_problem(password, email, cred["username"])
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    if password == current.strip() or password == current:
        raise HTTPException(status_code=400, detail="The new password is the same as the current one. Choose a different one.")
    salt = secrets.token_bytes(16)
    digest = await asyncio.to_thread(_pw_hash, password, salt)
    db.set_password(email, digest, salt.hex())
    db.drop_links(email, "pw_")
    _login_fails.pop(key, None)
    _clear_lockout(email)
    closed = db.close_other_sessions(email, _raw_session(request))          # this browser stays in, every other one signs in again
    db.log_activity(email, "password_changed", f"ip {ip} · {closed} other sessions closed")
    _tell_password_changed(email, "change")
    return JSONResponse({"status": "ok", "closed": closed}, headers={"Cache-Control": "no-store"})


@app.post("/api/auth/my-password-link")
async def auth_my_password_link(request: Request) -> JSONResponse:
    """A signed-in member without a password, or who forgot it, gets the link at their own address."""
    email = _session_email(request)
    if not email:
        raise HTTPException(status_code=401, detail="Your session has ended. Sign in again.")
    return await auth_forgot(request, {"login": email})


@app.post("/api/auth/reset")
async def auth_reset(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    token = str(payload.get("token", ""))
    password = payload.get("password")
    if not token.startswith("pw_"):
        raise HTTPException(status_code=400, detail="This reset link is not valid. Ask for a new one.")
    ip = _client_ip(request)
    if _throttled(_login_fails, "rs:" + ip, LOGIN_FAILS * 2, LOGIN_WINDOW_S):
        raise HTTPException(status_code=429, detail="Too many tries. Wait 15 minutes.")
    with db.connect() as con:
        row = con.execute("SELECT * FROM signin_tokens WHERE token = ?", (token,)).fetchone()
    rec = dict(row) if row else None
    if not rec or rec.get("used_at") or rec["expires"] < time.time():
        _login_fails["rs:" + ip].append(time.time())
        raise HTTPException(status_code=400, detail="This reset link has expired or was already used. Ask for a new one.")
    email = rec["email"]
    cred = db.credential(email)
    problem = _pw_problem(password, email, cred["username"] if cred else email)
    if problem:
        raise HTTPException(status_code=400, detail=problem)        # the link is kept, so the member can try a better password
    salt = secrets.token_bytes(16)
    digest = await asyncio.to_thread(_pw_hash, password, salt)
    if not db.claim_token(token):
        raise HTTPException(status_code=400, detail="This reset link has expired or was already used. Ask for a new one.")
    db.drop_links(email, "pw_")                                      # any older reset email dies with this change
    db.drop_links(email, "ev_")
    _clear_lockout(email)                                            # locked out, then reset: the new password works everywhere at once
    if cred:
        db.set_password(email, digest, salt.hex())
        db.close_sessions(email)                                     # every device signs in again with the new password
        db.log_activity(email, "password_reset", f"ip {ip}")
        if cred.get("verified"):
            _tell_password_changed(email, "reset")
        else:                                                        # signed up, never confirmed, then used Forgot password: the inbox is proven now
            _bg(_send_welcome(email))
    else:                                                            # first password for this address (the owner, or a link the admin sent)
        db.ensure_user(email)
        db.set_credential(email, email, digest, salt.hex(), verified=True)
        db.close_sessions(email)
        db.log_activity(email, "password_created", f"ip {ip}")
        _bg(_send_welcome(email))
    # The link reached the account's inbox, so this session counts as email-verified.
    return _start_session(request, email, "login_after_reset", verified=True,
                          extra={"created": not cred, "changed": bool(cred), "welcome": bool(not cred and mail.status()["configured"])})


@app.get("/api/auth/username-free")
async def auth_username_free(request: Request, u: str = "") -> JSONResponse:
    if _throttled(_register_hits, "un:" + _client_ip(request), 60, 600):
        raise HTTPException(status_code=429, detail="slow down")
    _register_hits["un:" + _client_ip(request)].append(time.time())
    ok = bool(_USERNAME_RE.match(u))
    return JSONResponse({"valid": ok, "free": ok and not db.username_taken(u)}, headers={"Cache-Control": "no-store"})


DEVICE_LINK_MINUTES = 5
_NODE_QR = "const q=require('qrcode');q.toString(process.env.MU_QR_TEXT,{type:'svg',margin:2,errorCorrectionLevel:'M'},(e,s)=>{if(e){process.exit(1)}process.stdout.write(s)})"


def _qr_svg(text: str) -> str:
    """The link as a QR picture, drawn by the QR library that the WhatsApp tool already has on this Mac.
    Returns "" when that is not available; the page then shows the link to copy instead."""
    import shutil
    import subprocess
    here = Path(__file__).resolve().parents[1] / "tools" / "whatsapp"
    node = shutil.which("node") or next((n for n in ("/usr/local/bin/node", "/opt/homebrew/bin/node") if os.path.exists(n)), "")
    if not node or not (here / "node_modules" / "qrcode").is_dir():
        return ""
    try:
        out = subprocess.run([node, "-e", _NODE_QR], cwd=str(here), env={**os.environ, "MU_QR_TEXT": text}, capture_output=True, text=True, timeout=8)
        return out.stdout if out.returncode == 0 and out.stdout.lstrip().startswith("<svg") else ""
    except Exception:  # noqa: BLE001
        return ""


@app.post("/api/auth/device-link")
async def auth_device_link(request: Request) -> JSONResponse:
    """The owner, signed in at this machine's own keyboard, approves another device: a one-time link (and QR picture)
    that signs that device in as owner. It replaces the emailed link, which the mail service has been refusing.
    Refused for everyone else and for every request that arrives through a public address."""
    email = _require_admin(request)
    if not _on_this_mac(request):
        raise HTTPException(status_code=403, detail="Open OneView on the Mac that runs it (http://127.0.0.1:8000) to approve another device.")
    token = "dv_" + secrets.token_urlsafe(32)
    db.create_token(token, email, DEVICE_LINK_MINUTES * 60)
    db.log_activity(email, "device_link", "made on this machine")
    origin = (os.environ.get("MU_PUBLIC_URL") or "https://oneview.tail816da6.ts.net").rstrip("/")
    link = f"{origin}/auth/verify?token={token}"
    qr = await asyncio.to_thread(_qr_svg, link)
    return JSONResponse({"link": link, "qr": qr, "expires_in_s": DEVICE_LINK_MINUTES * 60}, headers={"Cache-Control": "no-store"})


@app.get("/api/auth/devices")
async def auth_devices(request: Request) -> JSONResponse:
    email = _require_admin(request)
    return JSONResponse({"devices": db.owner_devices(email, _raw_session(request)), "local": _on_this_mac(request)}, headers={"Cache-Control": "no-store"})


@app.post("/api/auth/devices/signout-others")
async def auth_devices_signout(request: Request) -> JSONResponse:
    email = _require_admin(request)
    n = db.close_other_sessions(email, _raw_session(request))
    db.log_activity(email, "devices_signed_out", f"{n} other browsers")
    return JSONResponse({"status": "ok", "closed": n}, headers={"Cache-Control": "no-store"})


_PAGE = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OneView · sign-in link</title>
<link rel="icon" href="/static/brand/favicon.png">
<style>html,body{{margin:0;min-height:100dvh;background:#080E1D;color:#F5F7FC;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Helvetica Neue",Arial,sans-serif}}
body{{display:grid;place-items:center;padding:24px}}
.core{{width:min(440px,100%);border:1px solid #29364C;border-radius:12px;background:#101A2B;padding:32px;display:grid;gap:14px}}
.logo{{width:170px;height:auto;display:block;mix-blend-mode:lighten;margin:0 0 6px -8px}}
.eyebrow{{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#A8B4C8;font-weight:600}}
h1{{margin:0;font-size:26px;font-weight:600;letter-spacing:-.03em;line-height:1.15}} p{{margin:0;color:#A8B4C8}}
a.pill{{display:inline-flex;align-items:center;justify-content:center;width:100%;min-height:48px;padding:0 18px;border-radius:8px;background:#245BFF;color:#fff;font-weight:600;text-decoration:none}}
a.pill:hover{{background:#1747D1}} a.pill:focus-visible{{outline:3px solid #85A7FF;outline-offset:3px}} a.pill i{{display:none}}
.muted{{color:#A8B4C8;font-size:13px}}</style>
<div class="core"><img class="logo" src="/static/brand/oneview-logo.png" alt="OneView"><span class="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{body}</p>{action}<p class="muted">{foot}</p></div>"""


@app.get("/auth/verify")
async def auth_verify(request: Request, token: str = "") -> Response:
    if token.startswith(("pw_", "ev_")):              # password and confirmation links have their own pages; they never sign anyone in here
        token = ""
    rec = db.consume_token(token) if token else None
    if rec and rec.get("used_at") and rec["used_at"] < time.time() - 2:
        rec = None                                    # already used earlier
    device = token.startswith("dv_")                  # made by the owner on this machine for another device
    if rec and device and rec["expires"] < time.time():
        return HTMLResponse(_PAGE.format(eyebrow="Link expired", title="This device link has run out",
                                         body=f"Device links work once, for {DEVICE_LINK_MINUTES} minutes. Make a new one in the Admin view on the Mac that runs OneView.",
                                         action="", foot=""), status_code=410)
    if rec and rec["expires"] < time.time():
        # Expired: send a fresh link to the same address on the spot, then say so.
        email = rec["email"]
        try:
            issued = await _issue_link(request, email)
            action = f'<a class="pill" href="{issued["dev_link"]}">Open the new link <i>↗</i></a>' if issued.get("dev_link") else ""
            body = (f"Sign-in links are valid for {LINK_MINUTES} minutes and this one has run out. We have just emailed a fresh link to <b>{email}</b>; open it and you will land straight on your dashboard."
                    if issued["status"] == "sent" else f"Sign-in links are valid for {LINK_MINUTES} minutes and this one has run out. No mail server is configured on this machine, so a fresh link for <b>{email}</b> is below.")
        except HTTPException:
            action = ""
            body = f"This link ran out after {LINK_MINUTES} minutes. A fresh one was already sent to <b>{email}</b> less than a minute ago; open that one."
        if email.lower() in config.ADMIN_EMAILS and "issued" in locals() and issued["status"] != "sent":
            return HTMLResponse(_PAGE.format(eyebrow="Link expired", title="Could not send a fresh link",
                                              body="Return to OneView and request a new sign-in link.",
                                              action='<a class="pill" href="/">Go to sign-in</a>', foot=""), status_code=410)
        return HTMLResponse(_PAGE.format(eyebrow="Link expired", title="A fresh link is on its way", body=body, action=action,
                                         foot="If you did not request this, you can ignore the email."), status_code=410)
    if not rec:
        return HTMLResponse(_PAGE.format(eyebrow="Link not valid", title="This link was already used", body="Each sign-in link works once. Request a new one from the sign-in page and open the latest email.",
                                         action='<a class="pill" href="/">Go to sign-in <i>↗</i></a>', foot=""), status_code=400)
    email = rec["email"]
    db.ensure_user(email)
    db.touch_login(email)
    if not (db.profile(email) or {}).get("tickers"):
        db.set_watchlist(email, list(config.DEFAULT_WATCHLIST))        # a new desk starts with the default seven
    db.log_activity(email, "login", ("approved device · " if device else "") + request.headers.get("user-agent", "")[:80])
    cookie = _sign(f"{email}|{time.time() + SESSION_DAYS * 86400}")
    db.open_session(cookie, email, SESSION_DAYS * 86400, request.headers.get("user-agent"))
    mark = "&device=1" if device else ""              # the page keeps an approved device signed in through quiet spells
    # The public copy lives on another origin (GitHub Pages): send the user back there with the session in the
    # URL fragment (never sent to servers), which the page stores as a bearer token. Same-origin users get the cookie.
    public = os.environ.get("MU_SITE_URL", "").rstrip("/")            # the public page (GitHub Pages) when it differs from this server
    if public and public != _public_url(request).rstrip("/"):
        return RedirectResponse(f"{public}/?signed_in=1{mark}#st={cookie}", status_code=303)
    resp = RedirectResponse(f"/?signed_in=1{mark}", status_code=303)
    resp.set_cookie(SESSION_COOKIE, cookie, max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=_https(request))
    return resp


@app.get("/api/me")
async def api_me(request: Request) -> JSONResponse:
    email = _session_email(request)
    if not email:
        return JSONResponse({"status": "anonymous", "logged_in": False}, status_code=401, headers={"Cache-Control": "no-store"})
    prof = db.profile(email) or {"tickers": [], "accepted_disclaimer_at": None, "created": None}
    state_ = db.login_state(email)
    verified = db.session_verified(_raw_session(request))
    cred = db.credential(email)
    resp = JSONResponse({"status": "ok", "logged_in": True, "email": email, "username": cred["username"] if cred else None, "has_password": bool(cred and cred.get("verified")), "sessions": state_["active_sessions"], "role": _role(email) if verified else "user", "verified": verified,
                         "name": prof.get("name") or "",
                         "profile": {"accepted_disclaimer_at": prof.get("accepted_disclaimer_at"), "tickers": prof.get("tickers", []), "created": prof.get("created"), "name": prof.get("name")}},
                        headers={"Cache-Control": "no-store"})
    # Sliding session: every visit renews the cookie and the session row, so the login stays active
    # until the user signs out or stays away for SESSION_DAYS.
    raw = _raw_session(request) or ""
    db.touch_session(raw, SESSION_DAYS * 86400)
    if request.cookies.get(SESSION_COOKIE):
        resp.set_cookie(SESSION_COOKIE, raw, max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=_https(request))
    return resp


def _role(email: str) -> str:
    return "admin" if email.lower() in config.ADMIN_EMAILS else "user"


@app.post("/api/profile/name")
async def api_profile_name(request: Request, payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    email = _session_email(request)
    if not email:
        raise HTTPException(status_code=401, detail="sign in first")
    name = re.sub(r"[^\w .'\-]", "", str(payload.get("name", "")).strip())[:60]
    if not name:
        raise HTTPException(status_code=400, detail="enter a name")
    db.set_name(email, name)
    db.log_activity(email, "name", name)
    return {"status": "ok", "name": name}


@app.get("/api/admin/overview")
async def api_admin_overview(request: Request) -> JSONResponse:
    email = _require_admin(request)
    ov = await asyncio.to_thread(db.admin_overview)
    ov["admin"] = email
    ov["build"] = {"build_id": (state["report"] or {}).get("build_id"), "generated_at": (state["report"] or {}).get("generated_at"), "builds": state["builds"], "building": state["building"]}
    ov["adhoc_cached"] = len(state["adhoc"])
    return JSONResponse(ov, headers={"Cache-Control": "no-store"})


@app.post("/api/admin/password-link")
async def api_admin_password_link(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    """The owner sends a member a one-time link to reset their password, or to set a first one. The owner never sees or sets the password."""
    admin = _require_admin(request)
    email = str(payload.get("email", "")).strip().lower()
    with db.connect() as con:
        known = con.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone()
    if not known:
        raise HTTPException(status_code=404, detail="No account with that email.")
    has = bool(db.credential(email))
    sent, link = await _send_pw_link(request, email, new=not has)
    db.log_activity(email, "password_link_sent_by_admin", admin)
    out: dict[str, Any] = {"status": "ok", "sent": sent, "has_password": has, "minutes": RESET_MINUTES}
    if not sent and _on_this_mac(request):
        out["dev_link"] = link
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/api/auth/status")
async def auth_status(request: Request) -> dict[str, Any]:
    """Logged in or not, for this browser, from the sessions table."""
    email = _session_email(request)
    return {"logged_in": bool(email), "email": email, **(db.login_state(email) if email else {})}


@app.post("/api/profile")
async def api_profile(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    email = _session_email(request)
    if not email:
        raise HTTPException(status_code=401, detail="sign in first")
    if not payload.get("accepted"):
        raise HTTPException(status_code=400, detail="the disclaimer must be accepted")
    tickers = _clean_tickers(payload.get("tickers"))
    db.ensure_user(email)
    db.accept_disclaimer(email)
    if tickers:
        db.set_watchlist(email, tickers[:40])
        config.save_dynamic_watchlist(config.load_dynamic_watchlist() + tickers)
    return JSONResponse({"status": "ok", "profile": db.profile(email)})


def _clean_tickers(raw: Any) -> list[str]:
    out: list[str] = []
    for t in (raw or []) if isinstance(raw, list) else []:
        t = str(t).upper().strip()
        if t and len(t) <= 12 and all(ch in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.^=" for ch in t) and t not in out:
            out.append(t)
    return out


@app.put("/api/profile/tickers")
async def api_profile_tickers(request: Request, payload: dict[str, Any] = Body(...)) -> JSONResponse:
    """The user's watchlist, kept server-side so it loads on every login from any browser."""
    email = _session_email(request)
    if not email:
        raise HTTPException(status_code=401, detail="sign in first")
    db.ensure_user(email)
    raw_lists = payload.get("lists")
    if isinstance(raw_lists, dict) and raw_lists:
        lists: dict[str, list[str]] = {}
        for name, ticks in list(raw_lists.items())[:12]:
            name = re.sub(r"[^\w .&'\-]", "", str(name)).strip()[:30]
            if name:
                lists[name] = _clean_tickers(ticks)[:40]
        if not lists:
            raise HTTPException(status_code=400, detail="a list needs a name")
        active = str(payload.get("active") or "")
        db.set_watchlists(email, lists, active if active in lists else None)
        every = [t for ticks in lists.values() for t in ticks]
        db.log_activity(email, "watchlist", f"{len(lists)} lists · " + ", ".join(dict.fromkeys(every))[:150])
        if every:
            config.save_dynamic_watchlist(config.load_dynamic_watchlist() + every)
        return JSONResponse({"status": "ok", "lists": lists, "active": active if active in lists else next(iter(lists))})
    tickers = _clean_tickers(payload.get("tickers"))
    if len(tickers) > 40:
        raise HTTPException(status_code=400, detail="at most forty tickers")
    db.set_watchlist(email, tickers)
    db.log_activity(email, "watchlist", ", ".join(tickers[:12]))
    if tickers:
        config.save_dynamic_watchlist(config.load_dynamic_watchlist() + tickers)
    return JSONResponse({"status": "ok", "tickers": tickers})


@app.post("/api/auth/logout")
async def auth_logout(request: Request) -> JSONResponse:
    db.log_activity(_session_email(request), "logout")
    db.close_session(_raw_session(request))     # the sessions row now says logged_in = 0
    resp = JSONResponse({"status": "ok", "logged_in": False})
    resp.delete_cookie(SESSION_COOKIE)
    return resp


@app.get("/api/track-record")
async def api_track_record(request: Request) -> JSONResponse:
    """Admin only (2026-10-30, owner's request): every verdict the model has made, scored after its horizon."""
    _require_admin(request)
    tr = await asyncio.to_thread(db.track_record)
    tr["direction"] = await asyncio.to_thread(db.direction_stats, 60)
    tr["analysis_days"] = await asyncio.to_thread(db.analysis_days, 60)
    return JSONResponse(tr, headers={"Cache-Control": "no-store"})


@app.get("/api/track-record/day")
async def api_track_record_day(day: str, request: Request) -> JSONResponse:
    """Admin only: every verdict call made on one ET day, with its result once the window has closed."""
    _require_admin(request)
    try:
        datetime.fromisoformat(day)
    except ValueError:
        raise HTTPException(status_code=400, detail="day must be YYYY-MM-DD")
    return JSONResponse({"day": day, "calls": await asyncio.to_thread(db.verdict_day_detail, day)}, headers={"Cache-Control": "no-store"})


_showcase: dict[str, Any] = {"at": 0.0, "map": None}


@app.get("/api/showcase")
async def api_showcase() -> JSONResponse:
    """Public: what the landing page's live board shows to signed-out visitors. The crowd (Reddit and the StockTwits mood
    on SPY), the President's latest market-relevant posts with their read, and one company's map (NVIDIA's suppliers,
    partners and customers from its 10-K), refreshed every 6 hours. No personal data."""
    rep = state.get("report") or {}
    soc = rep.get("social") or {}
    # The posts most clearly about money come first: an economic theme over politics, a model read over the rule fallback.
    strong = {"tariffs_trade", "fed_rates", "taxes_spending", "energy_oil", "specific_company_or_sector", "crypto"}
    cand = []
    from . import rules as RU
    for i, p in enumerate(((soc.get("trump") or {}).get("posts") or [])[:25]):
        ai = p.get("ai") or {}
        if (ai.get("theme") or {}).get("rules") and p.get("text"):
            ai = RU.trump({"text": p["text"]})          # rule reads are cheap: re-read with the current rules
        rel = (ai.get("market_relevance") or {}).get("p") or 0
        theme = (ai.get("theme") or {}).get("choice")
        if rel < 0.55 or not p.get("has_text") or theme in (None, "not_market"):
            continue
        rank = rel + (0.35 if theme in strong else 0) + (0.2 if not (ai.get("theme") or {}).get("rules") else 0) - i * 0.01
        cand.append((rank, {"posted": p.get("posted"), "text": (p.get("text") or "")[:280], "relevance": rel,
                            "direction": (ai.get("direction") or {}).get("choice"), "theme": theme,
                            "who": (ai.get("who_benefits") or {}).get("choice")}))
    posts = [c[1] for c in sorted(cand, key=lambda c: -c[0])[:3]]
    if len(posts) < 2:                                   # a quiet stretch: show the latest posts, read as not market news
        seen = {p["text"] for p in posts}
        for p in ((soc.get("trump") or {}).get("posts") or []):
            t = (p.get("text") or "")
            if p.get("has_text") and t and not t.startswith("RT: http") and t[:280] not in seen:
                posts.append({"posted": p.get("posted"), "text": t[:280], "relevance": 0.1, "direction": None, "theme": "not_market", "who": None})
            if len(posts) >= 2:
                break
    crowd = [{k: r.get(k) for k in ("ticker", "name", "mentions", "mentions_24h_ago", "wsb_sentiment")} for r in ((soc.get("crowd") or {}).get("rows") or [])[:6]]
    st = state.get("stocktwits") or {}
    spy = ((st.get("moods") or {}).get("SPY") or {})
    if time.time() - _showcase["at"] > 6 * 3600 or not _showcase["map"]:
        try:
            from . import company as CO
            g = (await asyncio.to_thread(CO.company, "NVDA", [])).get("graph") or {}
            _showcase["map"] = {"center": "NVDA", "nodes": (g.get("nodes") or [])[:16]}
            _showcase["at"] = time.time()
        except Exception as e:  # noqa: BLE001
            log.warning("showcase map: %s", e)
    return JSONResponse({"posts": posts, "crowd": crowd, "st_spy": {"score": spy.get("score"), "label": spy.get("label")} if spy else None,
                         "map": _showcase["map"], "symbols": len(rep.get("lite") or {}), "as_of": rep.get("generated_at")},
                        headers={"Cache-Control": "max-age=300"})


@app.get("/api/caps")
async def api_caps(syms: str = "") -> JSONResponse:
    """Public: market cap for up to 400 symbols (US stocks; funds and crypto have none), from the cached Nasdaq screener."""
    caps = await asyncio.to_thread(fetch.fetch_market_caps)
    want = [x.strip().upper() for x in syms.split(",") if x.strip()][:400]
    return JSONResponse({t: caps.get(t) for t in want}, headers={"Cache-Control": "max-age=3600"})


@app.get("/api/alerts")
async def api_alerts_get(request: Request) -> dict[str, Any]:
    email = _session_email(request)
    if not email:
        raise HTTPException(status_code=401, detail="sign in first")
    return db.get_alert(email)


@app.put("/api/alerts")
async def api_alerts_put(request: Request, payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    email = _session_email(request)
    if not email:
        raise HTTPException(status_code=401, detail="sign in first")
    try:
        rv = max(1.5, min(20.0, float(payload.get("rvol_threshold", 3.0))))
        mp = max(0.5, min(1000.0, float(payload.get("min_price", 2.0))))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="bad threshold")
    channel = payload.get("channel") if payload.get("channel") in ("email", "whatsapp") else "email"
    out = db.set_alert(email, bool(payload.get("enabled")), rv, mp, channel)
    db.log_activity(email, "alerts", f"{'on' if out['enabled'] else 'off'} · RVOL ≥ {rv}×")
    return out


@app.get("/track-record")
async def track_record_page() -> RedirectResponse:
    """The public track record page was retired (2026-10-30); the history lives on the admin Record page."""
    return RedirectResponse("/", status_code=302)


_social_cache: dict[str, Any] = {"at": 0.0, "data": None}


@app.get("/api/social")
async def api_social() -> JSONResponse:
    """Trump's latest posts with the model's market read, plus the Reddit crowd. Refreshed at most every 5 minutes."""
    now = time.time()
    if now - _social_cache["at"] > 300 or not _social_cache["data"]:
        try:
            from .analyze import Judge, social_snapshot
            _social_cache["data"] = await social_snapshot(Judge(enabled=USE_AI, gate="social"))
            _social_cache["at"] = now
        except Exception as e:  # noqa: BLE001
            log.warning("social refresh failed: %s", e)
            if not _social_cache["data"]:
                _social_cache["data"] = ((state["report"] or {}).get("social")) or {"trump": {"posts": [], "status": "unavailable"}, "crowd": {"rows": [], "status": "unavailable"}}
    return JSONResponse(_social_cache["data"], headers={"Cache-Control": "no-store"})


@app.get("/api/brief")
async def api_brief() -> JSONResponse:
    """Today's briefings by slot (morning, midday, close); yesterday's when today has none yet."""
    briefs = state.get("briefs") or {}
    day = state.get("briefs_day")
    if not briefs and state.get("briefs_prev"):
        briefs, day = state["briefs_prev"], state.get("briefs_prev_day")
    if not briefs:
        return JSONResponse({"status": "not_ready", "building": bool(state.get("brief_building"))}, headers={"Cache-Control": "no-store"})
    return JSONResponse({"status": "ok", "date": day, "briefs": briefs, "slots": [s for s, _ in BRIEF_SLOTS], "building": bool(state.get("brief_building"))}, headers={"Cache-Control": "no-store"})


@app.get("/contact.vcf")
async def contact_vcf() -> Response:
    """One-tap 'add OneView to contacts': the strongest whitelist signal every mail app honours."""
    name, addr = mail._from()
    site = (os.environ.get("MU_SITE_URL", "").rstrip("/") or config.PUBLIC_URL)
    card = f"BEGIN:VCARD\r\nVERSION:3.0\r\nFN:{name}\r\nORG:OneView\r\nEMAIL;TYPE=INTERNET,PREF:{addr}\r\nURL:{site}\r\nNOTE:Daily market briefings from OneView. Added so they land in your inbox.\r\nEND:VCARD\r\n"
    return Response(card, media_type="text/vcard", headers={"Content-Disposition": 'attachment; filename="OneView.vcf"', "Cache-Control": "no-store"})


@app.get("/keep-in-inbox")
async def keep_in_inbox() -> HTMLResponse:
    name, addr = mail._from()
    st = "margin:0;color:#A8B4C8;font-size:14px;line-height:1.5"
    steps = (f'<div style="display:grid;gap:12px;text-align:left">'
             f'<p style="{st}"><b style="color:#F5F7FC">Outlook, Hotmail, Live</b><br>Open the junked message and press <b>Not junk</b>. Then in <a href="https://outlook.live.com/mail/0/options/mail/junkEmail" style="color:#85A7FF">Settings, Junk email</a> add <span style="font-family:ui-monospace,Menlo,monospace;color:#F5F7FC">{addr}</span> under Safe senders and domains.</p>'
             f'<p style="{st}"><b style="color:#F5F7FC">Gmail</b><br>Open the message in Spam and press <b>Not spam</b>. To make it permanent, <a href="https://mail.google.com/mail/u/0/#settings/filters" style="color:#85A7FF">Settings, Filters</a>: create a filter for the address with Never send it to Spam.</p>'
             f'<p style="{st}"><b style="color:#F5F7FC">Yahoo</b><br>Open the message in Spam, press <b>Not spam</b>, and save the sender to contacts with the button above.</p>'
             f'<p style="{st}"><b style="color:#F5F7FC">Apple Mail (iPhone, Mac)</b><br>In Junk choose <b>Move to Inbox</b>, and save the sender to Contacts with the button above.</p></div>')
    action = f'<a class="pill" href="/contact.vcf">Add OneView to my contacts</a><p class="muted">Saves a contact card for {addr}. Mail apps never junk a contact.</p><p class="muted" style="margin-top:8px"><b style="color:#F5F7FC">Or tell your mail app directly</b></p>{steps}'
    return HTMLResponse(_PAGE.format(eyebrow="Keep OneView in your inbox", title="Two clicks, once", body="Mail apps decide what is junk inside your own mailbox, so one small step on your side keeps every OneView briefing in the inbox from then on.", action=action, foot=f"Sender: {name} &lt;{addr}&gt;. Information, not advice."))


@app.post("/brief/unsubscribe")
async def brief_unsubscribe_post(t: str = "") -> HTMLResponse:
    """One-click unsubscribe (RFC 8058): mail clients POST to the same link."""
    return await brief_unsubscribe(t)


@app.get("/brief/unsubscribe")
async def brief_unsubscribe(t: str = "") -> HTMLResponse:
    email = _unsign(t)
    if not email:
        return HTMLResponse(_PAGE.format(eyebrow="Link not valid", title="That link did not work", body="Open the latest briefing email and use its link, or sign in to the desk.", action="", foot="OneView"), status_code=400)
    db.set_brief_opt_out(email, True)
    return HTMLResponse(_PAGE.format(eyebrow="Done", title="No more briefing emails", body=f"{email} will not receive the morning briefing by email. The briefing stays on the desk every day at 07:00 ET.", action=f'<a class="pill" href="{config.PUBLIC_URL}">Back to OneView</a>', foot="Information, not advice."))


# ---------------------------------------------------------------------------
# StockTwits MCP connector: OAuth (dynamic registration + PKCE) done once by the admin,
# tokens kept on disk, JSON-RPC calls to the MCP endpoint from the server.
# ---------------------------------------------------------------------------
ST_MCP = "https://mcp.stocktwits.com/mcp"
ST_AUTH = "https://mcp.stocktwits.com"
_ST_FILE = lambda: DATA_DIR / "stocktwits_oauth.json"   # noqa: E731
_st_pending: dict[str, dict[str, Any]] = {}


def _st_load() -> dict[str, Any]:
    try:
        return json.loads(_ST_FILE().read_text())
    except Exception:  # noqa: BLE001
        return {}


def _st_save(d: dict[str, Any]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    _ST_FILE().write_text(json.dumps(d))


def _st_callback_url() -> str:
    return _api_root() + "/api/stocktwits/callback"


def _st_register(redirect: str) -> dict[str, Any]:
    import requests as rq
    r = rq.post(f"{ST_AUTH}/register", json={"client_name": "OneView", "redirect_uris": [redirect], "grant_types": ["authorization_code", "refresh_token"],
                                            "response_types": ["code"], "token_endpoint_auth_method": "none", "scope": "read"}, timeout=20)
    r.raise_for_status()
    return r.json()


def _st_token_request(data: dict[str, Any]) -> dict[str, Any]:
    import requests as rq
    r = rq.post(f"{ST_AUTH}/token", data=data, headers={"Accept": "application/json"}, timeout=20)
    if r.status_code >= 400:
        raise RuntimeError(f"token endpoint {r.status_code}: {r.text[:200]}")
    return r.json()


def _st_access_token() -> str | None:
    d = _st_load()
    if not d.get("access_token"):
        return None
    if d.get("expires_at", 0) - 60 < time.time() and d.get("refresh_token"):
        t = _st_token_request({"grant_type": "refresh_token", "refresh_token": d["refresh_token"], "client_id": d["client_id"]})
        d.update(access_token=t["access_token"], refresh_token=t.get("refresh_token", d["refresh_token"]), expires_at=time.time() + int(t.get("expires_in", 3600)))
        _st_save(d)
    return d["access_token"]


def _st_rpc(method: str, params: dict[str, Any] | None = None, session: str | None = None) -> tuple[dict[str, Any], str | None]:
    import requests as rq
    tok = _st_access_token()
    if not tok:
        raise RuntimeError("StockTwits is not connected")
    headers = {"Authorization": f"Bearer {tok}", "Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    if session:
        headers["Mcp-Session-Id"] = session
    r = rq.post(ST_MCP, json={"jsonrpc": "2.0", "id": int(time.time() * 1000) % 100000, "method": method, "params": params or {}}, headers=headers, timeout=40)
    if r.status_code >= 400:
        raise RuntimeError(f"mcp {method} {r.status_code}: {r.text[:200]}")
    sid = r.headers.get("Mcp-Session-Id") or session
    r.encoding = "utf-8"               # event-stream replies carry no charset; requests would guess latin-1 and garble emoji
    body = r.text
    if "text/event-stream" in r.headers.get("content-type", ""):
        chunks = [ln[5:].strip() for ln in body.splitlines() if ln.startswith("data:")]
        body = chunks[-1] if chunks else "{}"
    return (json.loads(body) if body.strip() else {}), sid


def st_open() -> str | None:
    """Open one MCP session; pass its id to st_call to make many calls without re-initializing each time."""
    _, sid = _st_rpc("initialize", {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "OneView", "version": "0.4"}})
    try:
        _st_rpc("notifications/initialized", {}, sid)
    except Exception:  # noqa: BLE001
        pass
    return sid


import threading as _threading

ST_MIN_GAP = 2.4          # seconds between tool calls: the connector allows about 30 a minute per account
_st_lock = _threading.Lock()
_st_last = [0.0]
_st_demand = [0]          # on-demand requests waiting (a user opened a name): the background snapshot steps aside


def st_call(tool: str, arguments: dict[str, Any], sid: str | None = None, urgent: bool = False) -> Any:
    """Call one tool (in the given session, or a fresh one) and return its result content. Every call goes
    through one pacer so the whole server stays under the connector's rate limit; a rate-limit reply waits and
    retries. Background calls yield to a user's on-demand request."""
    if sid is None:
        sid = st_open()
    if urgent:
        _st_demand[0] += 1
    try:
        for attempt in range(4):
            while not urgent and _st_demand[0] > 0:
                time.sleep(0.5)
            with _st_lock:
                wait = _st_last[0] + ST_MIN_GAP - time.time()
                if wait > 0:
                    time.sleep(wait)
                _st_last[0] = time.time()
                res, _ = _st_rpc("tools/call", {"name": tool, "arguments": arguments}, sid)
            err = res.get("error") if isinstance(res, dict) else None
            if err and (err.get("code") == -32029 or "rate limit" in str(err.get("message", "")).lower()):
                time.sleep(6 * (attempt + 1))
                continue
            return res.get("result", res)
        raise RuntimeError(f"stocktwits {tool}: rate limited")
    finally:
        if urgent:
            _st_demand[0] -= 1


def st_tools() -> list[dict[str, Any]]:
    init, sid = _st_rpc("initialize", {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "OneView", "version": "0.3"}})
    try:
        _st_rpc("notifications/initialized", {}, sid)
    except Exception:  # noqa: BLE001
        pass
    res, _ = _st_rpc("tools/list", {}, sid)
    return (res.get("result") or {}).get("tools", [])


def _require_admin(request: Request) -> str:
    email = _session_email(request)
    if not email or email.lower() not in {e.lower() for e in config.ADMIN_EMAILS} or not db.session_verified(_raw_session(request)):
        raise HTTPException(status_code=403, detail="admin only")
    return email


ST_BIG = ["SPY", "QQQ", "NVDA", "AAPL", "MSFT", "AMZN", "META", "TSLA", "GOOGL", "AVGO"]


def _st_text(res: Any) -> Any:
    if isinstance(res, dict) and res.get("structuredContent"):
        return res["structuredContent"]
    if isinstance(res, dict) and isinstance(res.get("content"), list):
        for c in res["content"]:
            if c.get("type") == "text":
                try:
                    return json.loads(c["text"])
                except Exception:  # noqa: BLE001
                    return {"text": c["text"]}
    return res


# ---- what the crowd is saying: topics, the bull/bear split of recent posts, and a few clean quotes ----------
import re as _re

ST_TOPICS: list[tuple[str, str, str]] = [
    ("options", "Calls and puts", r"\b(calls?|puts?|options?|0dte|strikes?|contracts?|expir\w*|premium)\b"),
    ("fed", "Fed and rates", r"\b(fed|fomc|powell|rate ?cuts?|rate ?hikes?|rates|yields?|bonds?|treasur\w*)\b"),
    ("policy", "Politics and policy", r"\b(trump|tariffs?|white house|oval office|address|executive order|congress|shutdown|sanctions?|ban)\b"),
    ("earnings", "Earnings", r"\b(earnings|eps|guidance|revenue|quarter|q[1-4]|er)\b"),
    ("ai", "AI and chips", r"\b(ai|gpus?|chips?|semis?|data ?cent(er|re)s?|nvidia|blackwell)\b"),
    ("crypto", "Crypto", r"\b(btc|bitcoin|crypto|eth|ethereum|solana)\b"),
    ("oil", "Oil and energy", r"\b(oil|crude|diesel|opec|energy|gas prices?)\b"),
    ("hype", "Breakout hype", r"\b(moon\w*|rip\w*|squeeze|breakout|ath|all[- ]time high|rocket|send it|lfg)\b"),
    ("fear", "Crash and top talk", r"\b(crash\w*|dump\w*|bubble|collapse|recession|sell-?off|top is in|capitulat\w*)\b"),
    ("dip", "Buying the dip", r"\b(dip|btfd|loading|accumulat\w*|adding more|bought more)\b"),
]
_ST_TOPIC_RX = [(k, lbl, _re.compile(rx, _re.I)) for k, lbl, rx in ST_TOPICS]
# posts that insult, swear or name-call never reach the page; usernames and avatars are never shown at all
_ST_BLOCK = _re.compile(r"(f+u+c+k|sh[i1]t|b[i1]tch|cunt|retard|fag|n[i1]gg|whore|slut|pedo|diddl|rap(e|ist)|dick|puss(y|ies)|felon|idiot|moron|stupid|dumb\s*ass|kys|kill (yo)?urself|porn|nazi|kabob|curry|pajeet|chink|gook|towelhead|tranny|libtard|commie scum|bootlick\w*|clown|loser|scum|traitor)", _re.I)
_ST_URL = _re.compile(r"https?://\S+")


def _st_clean_quote(body: str, sym: str | None = None, tagged: list[str] | None = None) -> str | None:
    """A post worth quoting on this symbol: on topic (it leads with this ticker, or tags at most two), real words
    rather than a bare link title, no insults, no ticker walls, no shouting."""
    import html as _html
    raw = _html.unescape(body or "")
    if sym:
        first = _re.search(r"\$([A-Za-z][A-Za-z.]*)", raw)
        leads = bool(first and first.group(1).upper() == sym.upper())
        early = f"${sym.upper()}" in raw[:40].upper()                               # named in the opening words
        if not (leads or (early and len(tagged or []) <= 3)):
            return None
    if _ST_URL.search(raw) and len(_ST_URL.sub("", raw).strip()) < 70:          # a shared link with a headline is promotion, not a view
        return None
    t = _ST_URL.sub("", _html.unescape(body or "")).replace(" ", " ")
    t = _re.sub(r"\s+", " ", t).strip()
    if len(t) < 28 or len(t) > 320 or _ST_BLOCK.search(t):
        return None
    if len(_re.findall(r"\$[A-Za-z.]+", t)) > 4:                         # a wall of tickers is spam, not an opinion
        return None
    letters = [c for c in t if c.isalpha()]
    if len(letters) > 20 and sum(c.isupper() for c in letters) / len(letters) > 0.6:   # shouting
        return None
    return t if len(t) <= 230 else t[:227].rsplit(" ", 1)[0] + "…"


ST_SAMPLE = 200          # posts read per symbol; the connector returns 30 a page, so about seven pages


def _st_messages(sym: str, sid: str | None, want: int = ST_SAMPLE, urgent: bool = False) -> list[dict[str, Any]]:
    msgs: list[dict[str, Any]] = []
    cursor = None
    seen: set[Any] = set()
    for _ in range(12):
        args: dict[str, Any] = {"symbol": sym, "limit": 50}
        if cursor:
            args["max"] = cursor
        res: Any = {}
        batch: list[dict[str, Any]] = []
        for attempt in range(3):                          # the connector sometimes answers a burst with an empty page
            try:
                res = _st_text(st_call("get_symbol_messages", args, sid, urgent)) or {}
            except Exception as e:  # noqa: BLE001
                log.info("stocktwits page %s retry %d: %s", sym, attempt, e); res = {}
            batch = [m for m in (res.get("messages") or []) if m.get("id") not in seen] if isinstance(res, dict) else []
            if batch or (isinstance(res, dict) and res.get("more") is False):
                break
            time.sleep(1.0)
        if not batch:
            break
        for m in batch:
            seen.add(m.get("id"))
        msgs += batch
        c = res.get("cursor") or {}
        nxt = c.get("max") if isinstance(c, dict) else None
        cursor = nxt if nxt and nxt != cursor else batch[-1].get("id")
        if len(msgs) >= want or res.get("more") is False:
            break
    if len(msgs) < want:
        log.info("stocktwits %s: read %d of %d posts", sym, len(msgs), want)
    return msgs[:want]


def _st_talk(sym: str, sid: str | None, want: int = ST_SAMPLE, urgent: bool = False) -> dict[str, Any] | None:
    """Read the last ~200 posts on one symbol and turn them into numbers: how many lean bullish or bearish,
    how that split moved between the older and the newer half, which topics come up, which other tickers get
    mentioned, and up to three clean posts from each side."""
    msgs = _st_messages(sym, sid, want, urgent)
    if not msgs:
        return None
    bull = bear = 0
    topics: dict[str, int] = {}
    co: dict[str, int] = {}
    quotes: dict[str, list[dict[str, Any]]] = {"bull": [], "bear": []}
    seen: set[str] = set()
    for m in msgs:
        body = m.get("body") or ""
        side = (m.get("sentiment") or "").lower()
        if side == "bullish":
            bull += 1
        elif side == "bearish":
            bear += 1
        for k, _lbl, rx in _ST_TOPIC_RX:
            if rx.search(body):
                topics[k] = topics.get(k, 0) + 1
        for s2 in m.get("symbols") or []:
            s2 = str(s2).upper()
            if s2 != sym and len(co) < 60:
                co[s2] = co.get(s2, 0) + 1
        key = "bull" if side == "bullish" else "bear" if side == "bearish" else None
        if key and len(quotes[key]) < 3:
            q = _st_clean_quote(body, sym, m.get("symbols") or [])
            sig = (q or "")[:40].lower()
            if q and sig not in seen:
                seen.add(sig)
                quotes[key].append({"text": q, "at": m.get("created_at"), "id": m.get("id")})
    tagged = bull + bear
    labels = {k: lbl for k, lbl, _ in ST_TOPICS}

    def share(part: list[dict[str, Any]]) -> dict[str, Any]:
        b = sum(1 for m in part if (m.get("sentiment") or "").lower() == "bullish"); r2 = sum(1 for m in part if (m.get("sentiment") or "").lower() == "bearish")
        return {"bull": b, "bear": r2, "bull_share": round(b / (b + r2) * 100) if b + r2 else None, "from": part[-1].get("created_at") if part else None, "to": part[0].get("created_at") if part else None}
    half = len(msgs) // 2
    newer, older = share(msgs[:half]), share(msgs[half:])
    # the mood through the sample, oldest slice first, so the right end of the chart is now
    chron = list(reversed(msgs)); step = max(10, len(chron) // 10)
    timeline = []
    for i in range(0, len(chron), step):
        part = chron[i:i + step]
        b = sum(1 for m in part if (m.get("sentiment") or "").lower() == "bullish"); r3 = sum(1 for m in part if (m.get("sentiment") or "").lower() == "bearish")
        timeline.append({"to": part[-1].get("created_at"), "bull": b, "bear": r3, "share": round(b / (b + r3) * 100) if b + r3 else None})
    latest = chron[-50:]
    lb = sum(1 for m in latest if (m.get("sentiment") or "").lower() == "bullish"); lr = sum(1 for m in latest if (m.get("sentiment") or "").lower() == "bearish")
    return {"symbol": sym, "posts": len(msgs), "bull": bull, "bear": bear, "untagged": len(msgs) - tagged, "newer": newer, "older": older,
            "timeline": timeline, "last50": {"bull": lb, "bear": lr, "share": round(lb / (lb + lr) * 100) if lb + lr else None},
            "bull_share": round(bull / tagged * 100) if tagged else None,
            "topics": [{"key": k, "label": labels[k], "n": n} for k, n in sorted(topics.items(), key=lambda x: -x[1]) if n >= 2][:5],
            "also": [{"symbol": k, "n": n} for k, n in sorted(co.items(), key=lambda x: -x[1]) if n >= 2][:6],
            "quotes": quotes, "newest": msgs[0].get("created_at"), "oldest": msgs[-1].get("created_at")}


def _stocktwits_sync() -> dict[str, Any]:
    """One crowd snapshot: the mood of the market and the big caps versus their own normal, a week of the
    market's mood, the trending names, and what people are saying on the names that matter most right now.
    One MCP session, about twenty calls."""
    out: dict[str, Any] = {"as_of": time.time(), "moods": {}, "history": {}, "trending": [], "talk": {}, "source": "StockTwits (official connector)"}
    try:
        sid = st_open()
    except Exception as e:  # noqa: BLE001
        log.warning("stocktwits session: %s", e)
        sid = None
    for sym in ST_BIG:
        try:
            s = _st_text(st_call("get_sentiment", {"symbol": sym}, sid)) or {}
            out["moods"][sym] = {"symbol": sym, "score": s.get("score"), "label": s.get("label"), "bullish_pct": s.get("bullish_pct"),
                                 "bearish_pct": s.get("bearish_pct"), "bullish_delta": s.get("bullish_delta")}
        except Exception as e:  # noqa: BLE001
            log.warning("stocktwits sentiment %s: %s", sym, e)
    for sym in ("SPY", "QQQ"):
        try:
            v = _st_text(st_call("get_message_volume", {"symbol": sym}, sid)) or {}
            now = next((x for x in v.get("series", []) if x.get("timeframe") == "now"), None)
            if now and sym in out["moods"]:
                out["moods"][sym]["volume_label"] = now.get("normalized_label") or now.get("label"); out["moods"][sym]["volume_score"] = now.get("normalized_value")
        except Exception as e:  # noqa: BLE001
            log.warning("stocktwits volume %s: %s", sym, e)
        try:
            h = _st_text(st_call("get_sentiment_history", {"symbol": sym, "zoom": "1W"}, sid)) or {}
            ser = [x for x in (h.get("series") or []) if isinstance(x.get("value"), (int, float))]
            step = max(1, len(ser) // 48)
            out["history"][sym] = [{"t": x.get("time"), "v": x["value"]} for x in ser[::step]] + ([{"t": ser[-1].get("time"), "v": ser[-1]["value"]}] if ser and (len(ser) - 1) % step else [])
        except Exception as e:  # noqa: BLE001
            log.warning("stocktwits history %s: %s", sym, e)
    try:
        t = _st_text(st_call("get_trending_symbols", {"limit": 12, "asset_class": "equities"}, sid)) or {}
        out["trending"] = [{"symbol": x.get("symbol"), "title": x.get("title"), "price": x.get("price"), "change_pct": x.get("change"), "watchers": x.get("watchers"),
                            "rank": x.get("rank"), "spark": [p for p in (x.get("spark") or []) if isinstance(p, (int, float))][-40:], "session": x.get("session")} for x in t.get("symbols", [])]
    except Exception as e:  # noqa: BLE001
        log.warning("stocktwits trending: %s", e)
    # what people are saying: the two index funds, the two big caps furthest from their normal mood, the top two trending names
    big = sorted([m for s2, m in out["moods"].items() if s2 not in ("SPY", "QQQ") and isinstance(m.get("score"), (int, float))], key=lambda m: -abs(m["score"] - 50))
    talk_syms = list(dict.fromkeys(["SPY", "QQQ", "IWM", "DIA"] + [m["symbol"] for m in big[:2]] + [x["symbol"] for x in out["trending"][:2] if x.get("symbol")]))[:8]
    for sym in talk_syms:
        try:
            tk = _st_talk(sym, sid)
            if tk:
                out["talk"][sym] = tk
        except Exception as e:  # noqa: BLE001
            log.warning("stocktwits messages %s: %s", sym, e)
    out["talk_order"] = [s2 for s2 in talk_syms if s2 in out["talk"]]
    quotes = (state.get("live_scan") or {}).get("quotes") or {}
    day = fetch.now_et().date().isoformat()
    try:
        db.log_crowd(day, [{**m, "price": (quotes.get(sym) or {}).get("last"), "change_pct": (quotes.get(sym) or {}).get("chg_pct")} for sym, m in out["moods"].items()])
    except Exception:  # noqa: BLE001
        log.exception("crowd log failed")
    fetch._cache_put("stocktwits_snapshot", out)
    return out


def _desk_sync() -> dict[str, Any]:
    from .desk import build_desk
    d = build_desk(state["report"], extra=list(state.get("adhoc") or {}))
    # the desk's decisions join the verdict ledger so the track record scores them like everything else
    rows = [{"ticker": c["ticker"], "kind": "desk", "verdict": c["flat"]["code"], "price": c["price"], "build_id": f"desk-{d['generated_at'][:16]}"}
            for c in d["cards"] if c["flat"]["code"] in ("re_entry", "tactical_rebound", "stay_out")]
    try:
        n = db.log_verdicts(rows)
        log.info("desk: %d cards, %d ledger rows, macro %s", len(d["cards"]), n, (d.get("macro") or {}).get("regime"))
    except Exception:  # noqa: BLE001
        log.exception("desk ledger failed")
    try:
        (DATA_DIR / "desk.json").write_text(json.dumps(d, default=str))
    except Exception:  # noqa: BLE001
        pass
    return d


async def desk_loop() -> None:
    """Three-pillar scorecards over the universe: every 30 min while the market is open, every 4 h otherwise."""
    while True:
        try:
            if state.get("report"):
                interval = 1800 if fetch.market_state() in ("pre", "open", "post") else 4 * 3600
                if time.time() - state.get("desk_at", 0) >= interval:
                    state["desk"] = await asyncio.to_thread(_desk_sync); state["desk_at"] = time.time()
        except Exception:  # noqa: BLE001
            log.exception("desk loop error")
        await asyncio.sleep(60)


_tv_probe: dict[str, Any] = {"at": 0.0, "ok": False}
_tv_lock = asyncio.Lock()


def _tv_available() -> bool:
    from . import tvbridge
    if time.time() - _tv_probe["at"] > 60:
        _tv_probe["ok"] = tvbridge.available(); _tv_probe["at"] = time.time()
    return bool(_tv_probe["ok"])


@app.post("/api/desk/tv")
async def api_desk_tv(request: Request) -> JSONResponse:
    """Admin: re-score up to a dozen names with daily bars read from the owner's TradingView Desktop chart.
    Drives that chart one symbol at a time (about 12 s each), then restores it."""
    _require_admin(request)
    from . import tvbridge
    from .desk import rescore
    body = await request.json()
    symbols = [str(x).upper() for x in (body.get("symbols") or []) if str(x).strip()][: tvbridge.MAX_SYMBOLS]
    if not symbols:
        raise HTTPException(status_code=400, detail="no symbols")
    if not await asyncio.to_thread(tvbridge.available):
        return JSONResponse({"status": "unavailable", "detail": "TradingView Desktop is not running with its debug port on the server machine."}, headers={"Cache-Control": "no-store"})
    if _tv_lock.locked():
        return JSONResponse({"status": "busy", "detail": "A TradingView pull is already running."}, headers={"Cache-Control": "no-store"})
    async with _tv_lock:
        pulled = await asyncio.to_thread(tvbridge.daily_closes, symbols)
        d = state.get("desk") or {}
        cards = await asyncio.to_thread(rescore, d, pulled)
    return JSONResponse({"status": "ok", "pulled": sorted(pulled), "missing": [s for s in symbols if s not in pulled], "cards": cards}, headers={"Cache-Control": "no-store"})


def _desk_scan_sync() -> dict[str, Any]:
    from .desk import scan_mid_to_mega
    r = scan_mid_to_mega(state["report"])
    rows = [{"ticker": c["ticker"], "kind": "desk", "verdict": c["flat"]["code"], "price": c["price"], "build_id": f"scan-{r['generated_at'][:16]}"}
            for c in r["strong"] if c["flat"]["code"] in ("re_entry", "tactical_rebound")]
    try:
        db.log_verdicts(rows)
    except Exception:  # noqa: BLE001
        log.exception("desk scan ledger failed")
    try:
        (DATA_DIR / "desk_scan.json").write_text(json.dumps(r, default=str))
    except Exception:  # noqa: BLE001
        pass
    log.info("desk scan: %d strong of %d usable", r["strong_total"], r["usable"])
    return r


async def _desk_scan_task() -> None:
    try:
        state["desk_scan"] = await asyncio.to_thread(_desk_scan_sync)
        state["desk_scan_error"] = None
    except Exception as e:  # noqa: BLE001
        log.exception("desk scan failed")
        state["desk_scan_error"] = f"{type(e).__name__}: {e}"
    finally:
        state["desk_scan_running"] = False


@app.post("/api/desk/scan")
async def api_desk_scan_start(request: Request) -> JSONResponse:
    """Start the mid-to-mega-cap scan (about 40 s). Reuses a result younger than 30 minutes. Admin only."""
    _require_admin(request)
    if not state.get("report"):
        return JSONResponse({"status": "warming"}, headers={"Cache-Control": "no-store"})
    r = state.get("desk_scan")
    if r and time.time() - state.get("desk_scan_at", 0) < 1800:
        return JSONResponse({"status": "ok", "fresh": True, **r}, headers={"Cache-Control": "no-store"})
    if not state.get("desk_scan_running"):
        state["desk_scan_running"] = True; state["desk_scan_at"] = time.time(); state["desk_scan_started"] = time.time()
        asyncio.create_task(_desk_scan_task())
    return JSONResponse({"status": "running", "started": state.get("desk_scan_started")}, headers={"Cache-Control": "no-store"})


@app.get("/api/desk/scan")
async def api_desk_scan(request: Request) -> JSONResponse:
    _require_admin(request)
    if state.get("desk_scan_running"):
        return JSONResponse({"status": "running", "started": state.get("desk_scan_started")}, headers={"Cache-Control": "no-store"})
    r = state.get("desk_scan")
    if not r and (DATA_DIR / "desk_scan.json").exists():
        try:
            r = state["desk_scan"] = json.loads((DATA_DIR / "desk_scan.json").read_text())
        except Exception:  # noqa: BLE001
            r = None
    if state.get("desk_scan_error") and not r:
        return JSONResponse({"status": "error", "detail": state["desk_scan_error"]}, headers={"Cache-Control": "no-store"})
    if not r:
        return JSONResponse({"status": "none"}, headers={"Cache-Control": "no-store"})
    return JSONResponse({"status": "ok", **r}, headers={"Cache-Control": "no-store"})


@app.get("/api/desk")
async def api_desk(request: Request) -> JSONResponse:
    _require_admin(request)
    d = state.get("desk")
    if not d and (DATA_DIR / "desk.json").exists():
        try:
            d = json.loads((DATA_DIR / "desk.json").read_text())
        except Exception:  # noqa: BLE001
            d = None
    if not d:
        return JSONResponse({"status": "warming"}, headers={"Cache-Control": "no-store"})
    return JSONResponse({"status": "ok", "tv_available": await asyncio.to_thread(_tv_available), "tv_max": 12, **d}, headers={"Cache-Control": "no-store"})


ODDS_INDEX = ["SPY", "QQQ", "IWM", "DIA"]
ODDS_MAX_TICKERS = 60


def _spot(sym: str) -> float | None:
    """The price every other view shows: the live minute quote, else the report's last price, else the quick quote."""
    q = ((state.get("live_scan") or {}).get("quotes") or {}).get(sym) or {}
    if isinstance(q.get("last"), (int, float)):
        return float(q["last"])
    rep = state.get("report") or {}
    for s2 in (rep.get("stocks") or []) + (rep.get("indices") or []):
        if s2.get("ticker", s2.get("symbol")) == sym:
            v = s2.get("last_price", s2.get("last"))
            if isinstance(v, (int, float)):
                return float(v)
    lt = (rep.get("lite") or {}).get(sym) or {}
    return float(lt["last_price"]) if isinstance(lt.get("last_price"), (int, float)) else None


def _name_of(sym: str) -> str | None:
    rep = state.get("report") or {}
    for s2 in rep.get("stocks") or []:
        if s2.get("ticker") == sym:
            return s2.get("name")
    lt = (rep.get("lite") or {}).get(sym) or {}
    if lt.get("name"):
        return lt["name"]
    ad = ((state.get("adhoc") or {}).get(sym) or {}).get("stock") or {}
    if ad.get("name"):
        return ad["name"]
    try:                                                   # every US listing, from the daily symbol directory (cached a day)
        idx = state.get("_name_index")
        if idx is None:
            idx = {r[0]: r[1] for r in fetch.fetch_symbol_index() if len(r) > 1}
            state["_name_index"] = idx
        return idx.get(sym)
    except Exception:  # noqa: BLE001
        return None


def _odds_sync() -> dict[str, Any]:
    """Betting-market odds: the market-wide picture (Fed, recession, S&P 500 and Nasdaq-100 next close,
    S&P year-end targets) and the per-ticker markets for the four index funds and every watched name."""
    from . import odds
    idx = fetch.fetch_quotes(["^GSPC", "^NDX"])
    market = odds.market_odds({k: (v or {}).get("last") for k, v in idx.items()})
    try:
        watched = db.all_watchlist_tickers()
    except Exception:  # noqa: BLE001
        watched = []
    syms = list(dict.fromkeys(ODDS_INDEX + [t.upper() for t in watched if t and "-" not in t and "=" not in t and "^" not in t]))[:ODDS_MAX_TICKERS]
    tickers: dict[str, Any] = {}
    for sym in syms:
        try:
            tickers[sym] = odds.ticker_odds(sym, _spot(sym), _name_of(sym))
        except Exception as e:  # noqa: BLE001
            log.warning("odds %s: %s", sym, e)
        time.sleep(0.15)                                   # polite to a free public API
    out = {"as_of": time.time(), "market": market, "tickers": tickers, "index": {k: (v or {}).get("last") for k, v in idx.items()}}
    fetch._cache_put("odds_snapshot", out)
    return out


# ---- top traders: the most-engaged StockTwits accounts, scored on their own calls --------------------------
def _st_user_messages(user: str, sid: str | None, want: int = 150) -> list[dict[str, Any]]:
    msgs: list[dict[str, Any]] = []
    cursor = None
    seen: set[Any] = set()
    for _ in range(8):
        args: dict[str, Any] = {"user": user, "limit": 50}
        if cursor:
            args["max"] = cursor
        try:
            res = _st_text(st_call("get_user_messages", args, sid)) or {}
        except Exception as e:  # noqa: BLE001
            log.info("stocktwits user %s: %s", user, e); break
        batch = [m for m in (res.get("messages") or []) if m.get("id") not in seen] if isinstance(res, dict) else []
        if not batch:
            break
        for m in batch:
            seen.add(m.get("id"))
        msgs += batch
        c = res.get("cursor") or {}
        nxt = c.get("max") if isinstance(c, dict) else None
        cursor = nxt if nxt and nxt != cursor else batch[-1].get("id")
        if len(msgs) >= want or res.get("more") is False:
            break
    return msgs[:want]


from zoneinfo import ZoneInfo as _ZI
ET_ZONE = _ZI("America/New_York")
PROS_AI_MAX = 600          # posts sent to TypeSafe per run; answers are kept, so a post is never asked twice


def _pros_read_posts(users: dict[str, Any], reads: dict[str, Any]) -> dict[str, Any]:
    """Ask TypeSafe what each not-yet-read post calls and over what time frame. Untagged posts first (they only
    count with a read), newest first. Without credits the Judge backs off and nothing is cached, so the posts are
    tried again on a later run."""
    from .analyze import Judge
    todo = [(p, rec["username"]) for rec in users.values() for k, p in rec.get("posts", {}).items() if k not in reads]
    todo = sorted(todo, key=lambda x: (x[0].get("tag") is not None, -(datetime.fromisoformat(x[0]["at"]).timestamp() if x[0].get("at") else 0)))[:PROS_AI_MAX]
    status = {"asked": len(todo), "read": 0, "status": "idle" if not todo else "ok", "pending": 0}
    if not todo:
        return status
    judge = Judge(rules_fallback=False, gate="pros")
    states = [{"ticker": p["sym"], "post": p.get("body") or "", "author_tag": (p.get("tag") or "none").capitalize() if p.get("tag") else "none"} for p, _ in todo]
    try:
        answers = asyncio.run(judge.run_many(states, J.POST_QUESTIONS))
    except Exception as e:  # noqa: BLE001
        log.warning("top traders: TypeSafe reads failed: %s", e)
        answers = [None] * len(todo)
    for (p, _), a in zip(todo, answers):
        if not a or "call" not in a:
            continue
        c, h = a["call"], a.get("horizon") or {}
        reads[str(p["id"])] = {"call": c.get("choice"), "call_conf": round(float(c.get("confidence") or 0), 3),
                               "horizon": h.get("choice"), "horizon_conf": round(float(h.get("confidence") or 0), 3)}
        status["read"] += 1
    status["pending"] = sum(1 for rec in users.values() for k in rec.get("posts", {}) if k not in reads)
    if status["read"] == 0:
        status["status"] = "no_credits" if (judge.last_error and ("402" in judge.last_error or "credit" in judge.last_error.lower())) else "failed"
        status["error"] = (judge.last_error or "")[:160]
    log.info("top traders: TypeSafe read %d of %d posts (%s)", status["read"], status["asked"], status["status"])
    return status


_PROS_LEDGER = lambda: config.OUTPUT_DIR / "pros_ledger.json"   # noqa: E731


def _pros_sync() -> dict[str, Any]:
    """One run of the top-traders ledger. Each run reads ~30 accounts not read in the last few days (by likes
    earned across the big tickers) plus the current qualifiers, merges their calls into a persistent ledger,
    and re-scores every call in it. Calls too recent to judge are scored on a later run, so records grow over time."""
    from . import pros
    t0 = time.time()
    try:
        led = json.loads(_PROS_LEDGER().read_text())
    except Exception:  # noqa: BLE001
        led = {"users": {}}
    users: dict[str, Any] = led.setdefault("users", {})
    sid = st_open()
    found = pros.discover(lambda sym: _st_messages(sym, sid, pros.DISCOVERY_POSTS), lambda name: bool(_ST_BLOCK.search(name or "")))
    now = time.time()
    fresh = [u for u in found if now - (users.get(u["username"], {}).get("read_at") or 0) > pros.RESCAN_DAYS * 86400]
    prev_q = [n for n, u in users.items() if u.get("qualified") and now - (u.get("read_at") or 0) > 6 * 3600][:pros.TOP_N]
    to_read = [(u["username"], u) for u in fresh[:pros.CANDIDATES]] + [(n, None) for n in prev_q if n not in {u["username"] for u in fresh[:pros.CANDIDATES]}]
    cutoff = (datetime.now(ET_ZONE) - timedelta(days=pros.MAX_AGE_DAYS)).isoformat()
    reads: dict[str, Any] = led.setdefault("reads", {})
    for rec in users.values():                      # ledgers written before posts were kept: turn stored calls back into tagged posts
        if "calls" in rec and "posts" not in rec:
            rec["posts"] = {k: {kk: c.get(kk) for kk in ("id", "sym", "yf", "at", "body", "likes")} | {"tag": c.get("side")} for k, c in rec["calls"].items()}
        rec.pop("calls", None)
    for name, meta in to_read:
        rec = users.setdefault(name, {"username": name, "posts": {}, "likes": 0, "symbols": []})
        rec.setdefault("posts", {})
        if meta:
            rec.update(id=meta.get("id"), name=meta.get("name"), likes=max(rec.get("likes") or 0, meta.get("likes") or 0),
                       symbols=sorted(set(rec.get("symbols") or []) | set(meta.get("symbols") or [])))
        for p in pros.posts_from(_st_user_messages(name, sid, pros.USER_POSTS)):
            if p["at"] >= cutoff:
                rec["posts"][str(p["id"])] = p
        rec["read_at"] = time.time()
    for rec in users.values():                      # drop posts that aged out
        rec["posts"] = {k: p for k, p in rec.get("posts", {}).items() if p.get("at", "") >= cutoff}
    live_ids = {k for rec in users.values() for k in rec["posts"]}
    for k in [k for k in reads if k not in live_ids]:
        reads.pop(k, None)
    ai = _pros_read_posts(users, reads)             # TypeSafe: side for untagged posts, time frame for all (no-op without credits)
    calls_by_user_raw = {name: pros.calls_from(list(rec["posts"].values()), reads) for name, rec in users.items()}
    syms = sorted({c["yf"] for cs in calls_by_user_raw.values() for c in cs})
    closes: dict[str, list[tuple[str, float]]] = {}
    for i in range(0, len(syms), 150):
        chunk = syms[i:i + 150]
        try:
            df = fetch.fetch_history(chunk, period="2y")
        except Exception as e:  # noqa: BLE001
            log.warning("top traders prices: %s", e); continue
        for y in chunk:
            try:
                col = df[(y, "Close")] if (y, "Close") in df.columns else (df["Close"] if len(chunk) == 1 else None)
                if col is None:
                    continue
                col = col.dropna()
                closes[y] = [(d.strftime("%Y-%m-%d"), float(v)) for d, v in col.items()]
            except Exception:  # noqa: BLE001
                continue
    summaries = []
    calls_by_user: dict[str, list[dict[str, Any]]] = {}
    for name, rec in users.items():
        cs = pros.score_calls([dict(c) for c in calls_by_user_raw.get(name, [])], closes)
        calls_by_user[name] = cs
        meta = {k: rec.get(k) for k in ("username", "id", "name", "likes")}
        meta["symbols"] = rec.get("symbols") or []
        sm = pros.summarize(meta, cs)
        sm["receipts"] = [{k: c.get(k) for k in ("sym", "side", "at", "ret", "hit", "entry_day", "exit_day", "id")} for c in cs if c.get("status") == "scored"][-6:]
        summaries.append(sm)
    qualified = sorted([x for x in summaries if x["scored"] >= pros.MIN_SCORED and (x["hit_rate"] or 0) >= pros.MIN_HIT], key=lambda x: (-x["hit_low"], -x["scored"]))[:pros.TOP_N]
    qset = {x["username"] for x in qualified}
    for name, rec in users.items():
        rec["qualified"] = name in qset
    near = sorted([x for x in summaries if x["username"] not in qset and x["scored"] >= 6], key=lambda x: -x["hit_low"])[:10]
    cons = pros.consensus(qualified, calls_by_user)
    for row in cons["latest"]:
        row["text"] = _st_clean_quote(row.pop("body", ""), row["sym"], [row["sym"]])
    rated = [x for x in summaries if x["scored"] >= pros.MIN_SCORED]
    out = {"as_of": time.time(), "took_s": round(time.time() - t0), "discovered": len(found), "candidates": len(users), "read_this_run": len(to_read),
           "ai": ai, "ai_calls": sum(x.get("ai_calls") or 0 for x in summaries),
           "rated": len(rated), "median_hit": round(sorted(x["hit_rate"] for x in rated)[len(rated) // 2], 3) if rated else None,
           "calls": sum(len(v) for v in calls_by_user.values()), "scored": sum(x["scored"] for x in summaries),
           "qualified": qualified, "near": near, "consensus": cons,
           "method": {"horizon_sessions": pros.HORIZON, "min_scored": pros.MIN_SCORED, "min_hit": pros.MIN_HIT, "wash_pct": pros.WASH, "max_age_days": pros.MAX_AGE_DAYS,
                      "symbols": pros.DISCOVERY_SYMBOLS, "posts_per_symbol": pros.DISCOVERY_POSTS, "posts_per_trader": pros.USER_POSTS, "per_run": pros.CANDIDATES}}
    led["updated"] = time.time()
    _PROS_LEDGER().write_text(json.dumps(led))
    try:                                             # the Tipster X-ray reads every scored call from this store
        from . import xray
        xray.write_store(XRAY_PATH, users, calls_by_user)
        _xray_cache.clear()
    except Exception:  # noqa: BLE001
        log.exception("x-ray store failed")
    fetch._cache_put("pros_snapshot", out)
    try:
        (config.OUTPUT_DIR / "pros.json").write_text(json.dumps(out, default=str))
    except Exception:  # noqa: BLE001
        pass
    log.info("top traders: %d found, %d read, %d in ledger, %d rated, %d qualify (%.0f s)", len(found), len(to_read), len(users), len(rated), len(qualified), time.time() - t0)
    return out


async def pros_loop() -> None:
    """Twice a day (07:00 and 17:30 ET, inside the model windows) and at start-up when the last run is older than 20 hours."""
    await asyncio.sleep(90)
    while True:
        try:
            if not _st_load().get("access_token"):
                await asyncio.sleep(600); continue
            snap = state.get("pros") or fetch._cache_get("pros_snapshot", 20 * 3600)
            now = fetch.now_et(); slot = now.strftime("%Y-%m-%d") + ("am" if now.hour < 12 else "pm")
            try:
                led_n = len(json.loads(_PROS_LEDGER().read_text()).get("users", {}))
            except Exception:  # noqa: BLE001
                led_n = 0
            last = (snap or {}).get("as_of", 0)
            bootstrap = led_n < 300 and fetch.market_state() not in ("open",) and time.time() - last > 3 * 3600   # fill the ledger fast, never in market hours
            due = not snap or bootstrap or (now.hour in (7, 17) and (now.hour == 7 or now.minute >= 30) and state.get("pros_slot") != slot)
            if snap and not state.get("pros"):
                state["pros"] = snap
            if due and not state.get("pros_running"):
                state["pros_running"] = True
                try:
                    state["pros"] = await asyncio.to_thread(_pros_sync); state["pros_slot"] = slot
                finally:
                    state["pros_running"] = False
        except Exception:  # noqa: BLE001
            log.exception("top traders loop error"); state["pros_running"] = False
        await asyncio.sleep(300)


@app.get("/api/pros")
async def api_pros(request: Request) -> JSONResponse:
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    snap = state.get("pros") or fetch._cache_get("pros_snapshot", 48 * 3600)
    if not snap:
        return JSONResponse({"status": "warming", "running": bool(state.get("pros_running"))}, headers={"Cache-Control": "no-store"})
    return JSONResponse({"status": "ok", "running": bool(state.get("pros_running")), **snap}, headers={"Cache-Control": "no-store"})


XRAY_PATH = DATA_DIR / "xray_store.json"
_xray_cache: dict[str, Any] = {}


def _xray_store() -> dict[str, Any] | None:
    st = _xray_cache.get("store")
    try:
        mt = XRAY_PATH.stat().st_mtime
    except OSError:
        return None
    if not st or _xray_cache.get("mtime") != mt:
        try:
            st = json.loads(XRAY_PATH.read_text()); _xray_cache.update(store=st, mtime=mt)
        except Exception:  # noqa: BLE001
            return _xray_cache.get("store")
    return st


def _xray_live(name: str) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
    """An account not in the ledger: read its last 90 posts now, score them, keep the result for 6 hours."""
    from . import pros
    hit = fetch._cache_get(f"xray_{name.lower()}", 6 * 3600)
    if hit:
        return hit["meta"], hit["calls"]
    sid = st_open()
    msgs = _st_user_messages(name, sid, pros.USER_POSTS)
    if not msgs:
        return None
    posts = pros.posts_from(msgs)
    calls = pros.calls_from(posts, {})
    syms = sorted({c["yf"] for c in calls})[:60]
    closes: dict[str, list[tuple[str, float]]] = {}
    if syms:
        df = fetch.fetch_history(syms, period="2y")
        for y in syms:
            try:
                col = df[(y, "Close")] if (y, "Close") in df.columns else (df["Close"] if len(syms) == 1 else None)
                if col is not None:
                    closes[y] = [(d.strftime("%Y-%m-%d"), float(v)) for d, v in col.dropna().items()]
            except Exception:  # noqa: BLE001
                continue
    calls = pros.score_calls([dict(c) for c in calls], closes)
    u = (msgs[0].get("user") or {}) if msgs else {}
    meta = {"name": u.get("name") or name, "likes": u.get("like_count"), "id": u.get("id"), "followers": u.get("followers"), "live": True}
    keep = ("sym", "side", "at", "entry_day", "exit_day", "ret", "hit", "status", "h", "id", "body")
    out = {"meta": meta, "calls": [{k: c.get(k) for k in keep} for c in calls if c.get("status") in ("scored", "open")]}
    fetch._cache_put(f"xray_{name.lower()}", out)
    return out["meta"], out["calls"]


@app.get("/api/xray")
async def api_xray_index(request: Request) -> JSONResponse:
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    st = await asyncio.to_thread(_xray_store)
    if not st:
        return JSONResponse({"status": "warming"}, headers={"Cache-Control": "no-store"})
    idx = sorted(st.get("index") or [], key=lambda x: -(float(x.get("likes") or 0)))
    return JSONResponse({"status": "ok", "as_of": st.get("as_of"), "stats": st.get("stats"), "persistence": st.get("persistence"),
                         "popular": idx[:24], "names": sorted(st.get("users", {}).keys(), key=str.lower)}, headers={"Cache-Control": "no-store"})


@app.get("/api/xray/{username}")
async def api_xray_user(username: str, request: Request) -> JSONResponse:
    """One account's report card. From the ledger when it is there, otherwise read live from StockTwits."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import xray
    name = re.sub(r"[^A-Za-z0-9_.\-]", "", username.strip().lstrip("@").split("/")[-1])[:40]
    if not name:
        raise HTTPException(status_code=400, detail="username needed")
    st = await asyncio.to_thread(_xray_store) or {}
    users = st.get("users") or {}
    key = next((k for k in users if k.lower() == name.lower()), None)
    source = "ledger"
    if key:
        meta, calls = users[key]["meta"], users[key]["calls"]
    else:
        source = "live"
        try:
            got = await asyncio.to_thread(_xray_live, name)
        except Exception as e:  # noqa: BLE001
            log.warning("x-ray live %s: %s", name, e); got = None
        if not got:
            return JSONResponse({"status": "not_found", "detail": f"No public StockTwits posts found for @{name}."}, status_code=404)
        meta, calls = got; key = name
    base = st.get("base") or {}
    if not base:
        return JSONResponse({"status": "warming", "detail": "The ledger is still being built."}, headers={"Cache-Control": "no-store"})
    rep = await asyncio.to_thread(xray.report, key, meta, calls, base, _st_clean_quote)
    db.log_activity(_session_email(request), "xray", key)
    return JSONResponse({"status": "ok", "source": source, "as_of": st.get("as_of"), "persistence": st.get("persistence"), **rep}, headers={"Cache-Control": "no-store"})


async def funds13f_loop() -> None:
    """Hedge funds' option books from 13F filings: refreshed once a day (filings land quarterly)."""
    from . import funds13f
    await asyncio.sleep(240)
    while True:
        try:
            age = time.time() - (funds13f.STORE.stat().st_mtime if funds13f.STORE.exists() else 0)
            if age > 20 * 3600 and fetch.market_state() != "open":
                out = await asyncio.to_thread(funds13f.build)
                log.info("13F options: %d funds, %d positions (%ss)", len(out["funds"]), len(out["top"]), out["elapsed_s"])
        except Exception:  # noqa: BLE001
            log.exception("13F loop error")
        await asyncio.sleep(1800)


@app.get("/api/funds13f")
async def api_funds13f(request: Request) -> JSONResponse:
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import funds13f
    if not funds13f.STORE.exists():
        return JSONResponse({"status": "warming"}, headers={"Cache-Control": "no-store"})
    return JSONResponse({"status": "ok", **json.loads(funds13f.STORE.read_text())}, headers={"Cache-Control": "no-store"})


GAMMA_PATH = DATA_DIR / "gamma.json"


def _gamma_sync() -> dict[str, Any]:
    from . import gamma
    snap = gamma.snapshot()
    old = state.get("gamma") or {}
    have = {p["key"] for p in snap["products"]}
    for op in old.get("products") or []:             # a market whose read failed keeps its last reading, marked stale
        if op["key"] not in have:
            snap["products"].append({**op, "stale": True, "stale_at": op.get("stale_at") or old.get("at")})
    order = {"ES": 0, "NQ": 1, "SPY": 2}
    snap["products"].sort(key=lambda p: order.get(p["key"], 9))
    day = snap["at"][:10]
    hist = [h for h in (old.get("history") or []) if h.get("at", "")[:10] == day] if snap["market_state"] == "open" else (old.get("history") or [])
    if snap["market_state"] == "open" and snap["products"]:
        hist.append({"at": snap["at"], **{p["key"]: {"price": p["price"], "flip": p["flip"], "pc": p["pc_volume"]} for p in snap["products"] if not p.get("stale")},
                     "vix": (snap["vix"].get("VIX") or {}).get("last")})
    snap["history"] = hist[-48:]
    try:
        GAMMA_PATH.write_text(json.dumps(snap, default=float))
    except Exception:  # noqa: BLE001
        log.warning("could not save the options map")
    return snap


async def gamma_loop() -> None:
    """Options map: every 10 minutes in the session, every 3 hours otherwise. Chain reads only, no model calls."""
    if not state.get("gamma") and GAMMA_PATH.exists():
        try:
            state["gamma"] = json.loads(GAMMA_PATH.read_text()); state["gamma_at"] = time.time() - 600
        except Exception:  # noqa: BLE001
            pass
    await asyncio.sleep(120)                          # after a restart the build and scanner hit Yahoo first
    while True:
        try:
            interval = 600 if fetch.market_state() == "open" else 3 * 3600
            if time.time() - state.get("gamma_at", 0) >= interval:
                state["gamma"] = await asyncio.to_thread(_gamma_sync); state["gamma_at"] = time.time()
                fresh = sum(1 for p in state["gamma"]["products"] if not p.get("stale"))
                if not fresh:                         # rate-limited or chains down: try again in 2 minutes, not 10
                    state["gamma_at"] = time.time() - interval + 120
                log.info("options map: %s fresh of %s in %ss", fresh, len(state["gamma"]["products"]), state["gamma"]["elapsed_s"])
        except Exception:  # noqa: BLE001
            log.exception("options map loop error")
        await asyncio.sleep(30)


_earn_cache: dict[int, tuple[float, dict[str, Any]]] = {}
_earn_lock = asyncio.Lock()


@app.get("/api/earnings")
async def api_earnings(request: Request, week: int = 0) -> JSONResponse:
    """Earnings calendar for one week (0 = this week, -1 last, 1 next) with a review of every report that is out."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    week = max(-8, min(4, int(week)))
    hit = _earn_cache.get(week)
    if hit and time.time() - hit[0] < 600:
        return JSONResponse({"status": "ok", **hit[1]}, headers={"Cache-Control": "no-store"})
    async with _earn_lock:                       # one build at a time: Nasdaq and Yahoo both rate-limit
        hit = _earn_cache.get(week)
        if not (hit and time.time() - hit[0] < 600):
            from . import earnings as EA
            try:
                data = await asyncio.to_thread(EA.week, week)
            except Exception as e:  # noqa: BLE001
                log.exception("earnings week %s", week)
                if hit:
                    return JSONResponse({"status": "ok", **hit[1], "stale": True}, headers={"Cache-Control": "no-store"})
                return JSONResponse({"status": "error", "detail": str(e)[:160]}, status_code=502)
            _earn_cache[week] = (time.time(), data)
    return JSONResponse({"status": "ok", **_earn_cache[week][1]}, headers={"Cache-Control": "no-store"})


_crypto_cache: dict[str, Any] = {"ts": 0.0, "data": None}
_crypto_lock = asyncio.Lock()


@app.get("/api/crypto")
async def api_crypto(request: Request) -> JSONResponse:
    """The crypto board: major coins, the stocks that move with them, headlines. Rebuilt at most once a minute."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    c = _crypto_cache
    if not (c["data"] and time.time() - c["ts"] < 60):
        async with _crypto_lock:
            if not (c["data"] and time.time() - c["ts"] < 60):
                from . import crypto as CR
                try:
                    c["data"] = await asyncio.to_thread(CR.board)
                    c["ts"] = time.time()
                except Exception as e:  # noqa: BLE001
                    log.exception("crypto board")
                    if c["data"]:
                        return JSONResponse({"status": "ok", **c["data"], "stale": True}, headers={"Cache-Control": "no-store"})
                    return JSONResponse({"status": "error", "detail": str(e)[:160]}, status_code=502)
    return JSONResponse({"status": "ok", **c["data"]}, headers={"Cache-Control": "no-store"})


_crypto_an: dict[str, tuple[float, dict[str, Any]]] = {}


@app.get("/api/crypto/analyse/{tick}")
async def api_crypto_analyse(tick: str, request: Request) -> JSONResponse:
    """One coin read on demand: trend, momentum, volume, levels. Worked out fresh, kept for a minute."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    tick = re.sub(r"[^A-Za-z]", "", tick)[:6].upper()
    hit = _crypto_an.get(tick)
    if not (hit and time.time() - hit[0] < 60):
        from . import crypto as CR
        try:
            data = await asyncio.to_thread(CR.analyse, tick)
        except KeyError:
            raise HTTPException(status_code=404, detail="unknown coin")
        except Exception as e:  # noqa: BLE001
            log.exception("crypto analyse %s", tick)
            return JSONResponse({"status": "error", "detail": str(e)[:160]}, status_code=502)
        _crypto_an[tick] = hit = (time.time(), data)
    return JSONResponse({"status": "ok", **hit[1]}, headers={"Cache-Control": "no-store"})


@app.get("/api/gamma")
async def api_gamma(request: Request) -> JSONResponse:
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    g = state.get("gamma")
    if not g:
        return JSONResponse({"status": "warming"}, headers={"Cache-Control": "no-store"})
    nxt = max(0, int(state.get("gamma_at", 0) + (600 if fetch.market_state() == "open" else 3 * 3600) - time.time()))
    return JSONResponse({"status": "ok", **g, "next_in_s": nxt}, headers={"Cache-Control": "no-store"})


async def odds_loop() -> None:
    await asyncio.sleep(20)
    while True:
        try:
            interval = 900 if fetch.market_state() in ("pre", "open", "post") else 3600
            if time.time() - state.get("odds_at", 0) >= interval:
                state["odds"] = await asyncio.to_thread(_odds_sync); state["odds_at"] = time.time()
        except Exception:  # noqa: BLE001
            log.exception("odds loop error")
        await asyncio.sleep(60)


@app.get("/api/company/{sym}")
async def api_company(sym: str, request: Request) -> JSONResponse:
    """The Company map for one ticker: statements, money flow, 10-K customers, connections, weak points."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import company as CO
    sym = re.sub(r"[^A-Za-z0-9.\-]", "", sym).upper()[:12]
    if not sym:
        raise HTTPException(status_code=400, detail="ticker needed")
    rep = state.get("report") or {}
    me = next((x for x in rep.get("stocks") or [] if x.get("ticker") == sym), None)
    peers = [{"sym": x["ticker"], "name": x.get("name")} for x in rep.get("stocks") or [] if me and x.get("ticker") != sym and x.get("industry") and x.get("industry") == me.get("industry")][:8]
    try:
        data = await asyncio.to_thread(CO.company, sym, peers)
    except ValueError as e:
        return JSONResponse({"status": "not_found", "detail": str(e)}, status_code=404)
    except Exception as e:  # noqa: BLE001
        log.exception("company %s", sym)
        return JSONResponse({"status": "error", "detail": str(e)[:160]}, status_code=502)
    return JSONResponse({"status": "ok", **data}, headers={"Cache-Control": "no-store"})


@app.get("/api/odds")
async def api_odds(request: Request) -> JSONResponse:
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    snap = state.get("odds") or fetch._cache_get("odds_snapshot", 12 * 3600)
    if not snap:
        return JSONResponse({"status": "warming"}, headers={"Cache-Control": "no-store"})
    return JSONResponse({"status": "ok", **snap}, headers={"Cache-Control": "no-store"})


@app.get("/api/odds/{sym}")
async def api_odds_sym(sym: str, request: Request) -> JSONResponse:
    """One ticker's betting markets on demand (a name added since the last snapshot), cached for 15 minutes."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import odds
    sym = sym.upper().strip()[:12]
    snap = state.get("odds") or {}
    have = (snap.get("tickers") or {}).get(sym)
    cache = state.setdefault("odds_one", {})
    if have and time.time() - snap.get("as_of", 0) < 1800:
        return JSONResponse({"status": "ok", **have}, headers={"Cache-Control": "no-store"})
    hit = cache.get(sym)
    if not hit or time.time() - hit.get("as_of", 0) > 900:
        try:
            hit = await asyncio.to_thread(odds.ticker_odds, sym, _spot(sym), _name_of(sym)); cache[sym] = hit
        except Exception as e:  # noqa: BLE001
            return JSONResponse({"status": "error", "detail": str(e)[:120]}, status_code=502)
    return JSONResponse({"status": "ok", **hit}, headers={"Cache-Control": "no-store"})


async def stocktwits_loop() -> None:
    while True:
        try:
            if _st_load().get("access_token"):
                interval = 600 if fetch.market_state() in ("pre", "open", "post") else 3600
                if time.time() - state.get("stocktwits_at", 0) >= interval:
                    state["stocktwits"] = await asyncio.to_thread(_stocktwits_sync); state["stocktwits_at"] = time.time()
        except Exception:  # noqa: BLE001
            log.exception("stocktwits loop error")
        await asyncio.sleep(60)


@app.get("/api/stocktwits")
async def api_stocktwits(request: Request) -> JSONResponse:
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    snap = state.get("stocktwits") or fetch._cache_get("stocktwits_snapshot", 6 * 3600)
    if not snap:
        return JSONResponse({"status": "not_connected" if not _st_load().get("access_token") else "warming"}, headers={"Cache-Control": "no-store"})
    return JSONResponse({"status": "ok", **snap}, headers={"Cache-Control": "no-store"})


CROWD_FRESH_S = 60


@app.get("/api/crowd/{sym}")
async def api_crowd_sym(sym: str, request: Request, fresh: int = 0) -> JSONResponse:
    """The crowd on one ticker (a watchlist name): mood versus normal and the last ~200 posts, cached 15 minutes.
    fresh=1 (the card's refresh button) reads StockTwits again now; one fresh read per ticker a minute, shared by everyone."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    sym = sym.upper().strip()[:12]
    snap = state.get("stocktwits") or {}
    cache = state.setdefault("crowd_one", {})
    hit = cache.get(sym)
    if fresh:
        max_age = CROWD_FRESH_S
    else:
        if sym in (snap.get("talk") or {}) and time.time() - snap.get("as_of", 0) < 1800:
            return JSONResponse({"status": "ok", "mood": (snap.get("moods") or {}).get(sym), "talk": snap["talk"][sym], "as_of": snap.get("as_of")}, headers={"Cache-Control": "no-store"})
        max_age = 900
    if not hit or time.time() - hit.get("as_of", 0) > max_age:
        if not _st_load().get("access_token"):
            return JSONResponse({"status": "not_connected"})
        def work() -> dict[str, Any]:
            sid = st_open()
            s0 = _st_text(st_call("get_sentiment", {"symbol": sym}, sid, True)) or {}
            mood = {"symbol": sym, "score": s0.get("score"), "label": s0.get("label"), "bullish_pct": s0.get("bullish_pct"), "bullish_delta": s0.get("bullish_delta")}
            return {"as_of": time.time(), "mood": mood, "talk": _st_talk(sym, sid, ST_SAMPLE, True)}
        try:
            hit = await asyncio.to_thread(work); cache[sym] = hit
        except Exception as e:  # noqa: BLE001
            return JSONResponse({"status": "error", "detail": str(e)[:120]}, status_code=502)
        if sym in (snap.get("talk") or {}) and hit.get("talk"):          # keep the shared snapshot in step for everyone
            snap["talk"][sym] = hit["talk"]
            if hit.get("mood") and isinstance(snap.get("moods"), dict):
                snap["moods"][sym] = {**(snap["moods"].get(sym) or {}), **{k: v for k, v in hit["mood"].items() if v is not None}}
    return JSONResponse({"status": "ok", **hit}, headers={"Cache-Control": "no-store"})


# ---------------------------------------------------------------- TradingView: OneView Clean alerts and the Charts page
# TradingView runs pine/oneview_clean.pine on its own live data and posts each BUY, SELL, T1, T2, EXIT and STOP here
# (an alert on "Any alert() function call" with this webhook URL). TradingView does not sign webhooks, so the URL
# carries a secret key; the calls are also logged with their network address and checked against TradingView's
# published webhook addresses (a mismatch is logged, and refused when MU_TV_STRICT_IP=1).
TV_SIGNALS_PATH = DATA_DIR / "tv_signals.json"
TV_KEY_PATH = DATA_DIR / "tv_webhook.key"
TV_BASE_PATH = DATA_DIR / "tv_webhook_base.txt"
TV_IPS = {"52.89.214.238", "34.212.75.30", "54.218.53.128", "52.32.178.7"}
TV_EVENTS = {"buy", "sell", "target1", "target2", "exit", "stopped"}
_tv_lock = asyncio.Lock()


def _tv_key() -> str:
    env = os.environ.get("MU_TV_WEBHOOK_KEY", "").strip()
    if env:
        return env
    if TV_KEY_PATH.exists():
        return TV_KEY_PATH.read_text().strip()
    import secrets as _s
    k = _s.token_urlsafe(24)
    TV_KEY_PATH.write_text(k)
    os.chmod(TV_KEY_PATH, 0o600)
    return k


def _tv_load() -> dict[str, Any]:
    try:
        return json.loads(TV_SIGNALS_PATH.read_text())
    except Exception:  # noqa: BLE001
        return {"trades": {}, "events": [], "received": 0, "rejected": 0}


def _tv_apply(st: dict[str, Any], ev: dict[str, Any]) -> None:
    """One alert -> the trade it belongs to. Same rules as the Pine script: T1 moves the stop to entry."""
    key = f"{ev['ticker']}|{ev['tf']}"
    t = st["trades"].get(key)
    kind = ev["signal"]
    now = ev["at"]
    if kind in ("buy", "sell"):
        st["trades"][key] = {"ticker": ev["ticker"], "tf": ev["tf"], "side": kind, "entry": ev.get("price"), "stop": ev.get("stop"),
                             "t1": ev.get("t1"), "t2": ev.get("t2"), "t1_hit": False, "open": True, "result": "", "score": ev.get("score"),
                             "opened_at": now, "updated_at": now, "last_price": ev.get("price"), "exit": None}
        return
    if not t:
        return
    t["updated_at"], t["last_price"] = now, ev.get("price")
    if kind == "target1":
        t["t1_hit"], t["stop"] = True, t.get("entry")
    elif kind == "target2":
        t.update(open=False, result="Target 2 reached, trade done", exit=t.get("t2"))
    elif kind == "stopped":
        t.update(open=False, result="Stopped out", exit=t.get("stop"))
    elif kind == "exit":
        t.update(open=False, result="Closed at entry after target 1" if t.get("t1_hit") else "Exited: the trend turned", exit=ev.get("price"))


@app.post("/api/tv/webhook")
async def tv_webhook(request: Request, key: str = "") -> JSONResponse:
    import secrets as _s
    ip = _client_ip(request)
    if not key or not _s.compare_digest(key, _tv_key()):
        log.warning("tv webhook: bad key from %s", ip)
        raise HTTPException(status_code=403, detail="bad key")
    if ip not in TV_IPS:
        log.warning("tv webhook from %s, not a TradingView webhook address", ip)
        if os.environ.get("MU_TV_STRICT_IP", "0") in ("1", "true", "yes"):
            raise HTTPException(status_code=403, detail="not a TradingView address")
    raw = (await request.body())[:4000]
    try:
        p = json.loads(raw.decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="the alert message must be the JSON the OneView script sends")
    if not isinstance(p, dict):
        raise HTTPException(status_code=400, detail="the alert message must be the JSON the OneView script sends")
    sig = str(p.get("signal", "")).lower()
    ticker = re.sub(r"[^A-Z0-9.!:_-]", "", str(p.get("ticker", "")).upper())[:24]
    if sig not in TV_EVENTS or not ticker:
        raise HTTPException(status_code=400, detail="unknown signal")
    num = lambda k: float(p[k]) if isinstance(p.get(k), (int, float)) or (isinstance(p.get(k), str) and re.fullmatch(r"-?\d+(\.\d+)?", p.get(k) or "")) else None  # noqa: E731
    ev = {"at": time.time(), "ticker": ticker, "tf": str(p.get("tf", ""))[:8], "signal": sig, "price": num("price"), "stop": num("stop"),
          "t1": num("t1"), "t2": num("t2"), "score": int(p["score"]) if isinstance(p.get("score"), (int, float)) else None, "ip": ip}
    async with _tv_lock:
        st = _tv_load()
        st["events"] = (st.get("events") or [])[-499:] + [ev]
        st["received"] = int(st.get("received") or 0) + 1
        _tv_apply(st, ev)
        TV_SIGNALS_PATH.write_text(json.dumps(st))
    log.info("tv webhook: %s %s %s at %s", ticker, ev["tf"], sig, ev["price"])
    return JSONResponse({"ok": True})


@app.get("/api/tv/signals")
async def tv_signals(request: Request) -> JSONResponse:
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    st = _tv_load()
    trades = sorted(st.get("trades", {}).values(), key=lambda t: t.get("updated_at") or 0, reverse=True)
    ev = [{k: v for k, v in e.items() if k != "ip"} for e in (st.get("events") or [])[-60:]][::-1]
    return JSONResponse({"trades": trades, "events": ev, "received": st.get("received", 0)}, headers={"Cache-Control": "no-store"})


@app.get("/api/tv/setup")
async def tv_setup(request: Request) -> JSONResponse:
    """Admin only: the webhook URL to paste into TradingView alerts (it holds the secret key)."""
    _require_admin(request)
    base = TV_BASE_PATH.read_text().strip() if TV_BASE_PATH.exists() else os.environ.get("MU_WEBHOOK_BASE", "").strip()
    st = _tv_load()
    last = (st.get("events") or [None])[-1]
    return JSONResponse({"url": f"{base.rstrip('/')}/api/tv/webhook?key={_tv_key()}" if base else None, "base": base or None,
                         "received": st.get("received", 0), "last": {k: v for k, v in last.items() if k != "ip"} if last else None},
                        headers={"Cache-Control": "no-store"})


@app.get("/api/oneview-clean/{sym}")
async def api_oneview_clean(sym: str, request: Request, tf: str = "60") -> JSONResponse:
    """OneView Clean on OneView's own data, for names without a TradingView alert."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import oneview_clean
    sym = re.sub(r"[^A-Z0-9.^=-]", "", sym.upper())[:12]
    try:
        out = await asyncio.to_thread(oneview_clean.evaluate, sym, tf)
    except Exception as e:  # noqa: BLE001
        log.warning("oneview clean %s %s: %s", sym, tf, e)
        return JSONResponse({"status": "error", "symbol": sym}, status_code=502)
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/api/oneview-chart/{sym}")
async def api_oneview_chart(sym: str, request: Request, tf: str = "60") -> JSONResponse:
    """Candles plus what the Charts page can draw on them: key levels, fair value gaps, volume imbalances,
    support and resistance, and the OneView Clean signals and trade."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import oneview_clean
    sym = re.sub(r"[^A-Z0-9.^=-]", "", sym.upper())[:12]
    try:
        out = await asyncio.to_thread(oneview_clean.chart_data, sym, tf)
    except Exception as e:  # noqa: BLE001
        log.warning("oneview chart %s %s: %s", sym, tf, e)
        return JSONResponse({"status": "error", "symbol": sym}, status_code=502)
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


# One-use bridge from the public dashboard's verified bearer session to the
# owner-only page on the API host. Never put a reusable session token in a URL.
_QUANT_TICKETS: dict[str, tuple[float, str]] = {}

@app.post("/api/quant-desk/session")
async def api_quant_desk_session(request: Request) -> JSONResponse:
    import secrets

    _require_admin(request)
    raw = _raw_session(request)
    if not raw:
        raise HTTPException(status_code=403, detail="admin only")
    now = time.monotonic()
    for k, (deadline, _) in list(_QUANT_TICKETS.items()):
        if deadline <= now:
            _QUANT_TICKETS.pop(k, None)
    if len(_QUANT_TICKETS) >= 128:
        raise HTTPException(status_code=429, detail="try again in a minute")
    code = secrets.token_urlsafe(24)
    _QUANT_TICKETS[code] = (now + 45, raw)
    return JSONResponse({"ticket": code}, headers={"Cache-Control": "no-store"})


@app.post("/quant-desk/open")
async def open_quant_desk(request: Request) -> RedirectResponse:
    from urllib.parse import parse_qs

    if request.headers.get("content-type", "").split(";", 1)[0] != "application/x-www-form-urlencoded":
        raise HTTPException(status_code=415, detail="form required")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 512:
            raise HTTPException(status_code=413, detail="ticket is too large")
        body.extend(chunk)
    try:
        code = parse_qs(body.decode("ascii"), max_num_fields=1).get("ticket", [""])[0]
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="invalid ticket") from None
    if not re.fullmatch(r"[A-Za-z0-9_-]{32}", code):
        raise HTTPException(status_code=403, detail="reopen Day Trader Zone from your dashboard")
    ticket = _QUANT_TICKETS.pop(code, None)
    if ticket is None or ticket[0] <= time.monotonic() or not db.session_verified(ticket[1]):
        raise HTTPException(status_code=403, detail="reopen Day Trader Zone from your dashboard")
    resp = RedirectResponse("/day-trader-zone", status_code=303, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    resp.set_cookie(SESSION_COOKIE, ticket[1], max_age=3600, httponly=True,
                    secure=_public_url(request).startswith("https://"), samesite="lax")
    return resp


@app.get("/quant-desk", include_in_schema=False)
async def quant_desk_alias() -> RedirectResponse:
    return RedirectResponse("/day-trader-zone", status_code=307)


@app.get("/day-trader-zone", response_class=HTMLResponse)
async def quant_desk_page(request: Request) -> HTMLResponse:
    """Private research UI; no market data is embedded in the server asset."""
    _require_admin(request)
    path = config.STATIC_DIR / "quant-desk.html"
    return HTMLResponse(path.read_text().replace("connect-src 'none'", "connect-src 'self'"),
                        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


@app.get("/api/quant-desk-data/{symbol}")
async def quant_desk_data(symbol: str, request: Request) -> JSONResponse:
    _require_admin(request)
    from . import quant_desk_data as feed
    symbol = symbol.upper()
    if symbol not in feed.SYMBOLS:
        raise HTTPException(status_code=400, detail="Choose SPY, QQQ, ES, or NQ")
    data = await asyncio.to_thread(feed.load, symbol)
    return JSONResponse(data, headers={"Cache-Control": "no-store"})


@app.get("/api/day-trader-zone/{sym}")
async def api_day_trader_zone(sym: str, request: Request, tf: str = "5") -> JSONResponse:
    """Regular-session equity candles and descriptive price action for Charts."""
    _require_admin(request)
    from . import day_trader_zone
    sym = sym.upper()
    if tf not in day_trader_zone.PERIODS:
        raise HTTPException(status_code=400, detail="Choose 5m or 15m")
    if not re.fullmatch(r"[A-Z][A-Z0-9]{0,9}(?:-[AB])?|\^(?:GSPC|NDX|DJI|RUT|VIX)", sym):
        return JSONResponse({"status": "unsupported"}, headers={"Cache-Control": "no-store"})
    try:
        out = await asyncio.to_thread(day_trader_zone.read, sym, tf)
    except Exception as e:  # noqa: BLE001
        log.warning("day trader zone %s %s: %s", sym, tf, e)
        return JSONResponse({"status": "error"}, status_code=502)
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/api/dayzone-market")
async def api_dayzone_market(request: Request) -> JSONResponse:
    """The backdrop for the Day Trader Zone: index funds on four charts, the sectors, the VIX and the day's data releases."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import dayzone
    try:
        out = await asyncio.to_thread(dayzone.market, state.get("gamma"))
    except Exception as e:  # noqa: BLE001
        log.warning("day zone market: %s", e)
        return JSONResponse({"status": "error"}, status_code=502)
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


# ---------------------------------------------------------------- Crypto Flux: the live crypto terminal (market_update/flux.py)
def _flux_allowed(raw: str | None) -> bool:
    """Same test as _session_email, for a WebSocket: a signed, unexpired session that is still logged in."""
    payload = _unsign(raw) if raw else None
    if not payload:
        return False
    email, _, exp = payload.partition("|")
    try:
        if float(exp) <= time.time():
            return False
    except ValueError:
        return False
    sess = db.session(raw)
    return bool(sess and sess["email"] == email)


from . import flux as _flux  # noqa: E402

_flux.mount(app, _flux_allowed, SESSION_COOKIE, config.STATIC_DIR)


@app.get("/order-blocks", response_class=HTMLResponse)
async def order_blocks_page() -> HTMLResponse:
    """Order Blocks board: a standalone, brand-styled page. Market data loads from /api/order-blocks."""
    path = config.STATIC_DIR / "order-blocks.html"
    return HTMLResponse(path.read_text().replace("__PUBLIC_URL__", config.PUBLIC_URL), headers={"Cache-Control": "no-store"})


@app.get("/api/order-blocks")
async def api_order_blocks(request: Request) -> JSONResponse:
    """Bullish/Bearish boards: US names ranked by one-directional intraday strength, each with its order-block zone."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import orderblocks
    try:
        market = request.query_params.get("market", "us").lower()
        out = await asyncio.to_thread(orderblocks.board, market if market in orderblocks.MARKETS else "us")
    except Exception as e:  # noqa: BLE001
        log.warning("order blocks board: %s", e)
        return JSONResponse({"status": "error"}, status_code=502)
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/api/order-blocks/{sym}")
async def api_order_blocks_symbol(sym: str, request: Request) -> JSONResponse:
    """5-minute candles and order-block levels for one name (the popup chart)."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import orderblocks
    sym = re.sub(r"[^A-Z0-9.\-]", "", sym.upper())[:16]
    market = request.query_params.get("market", "us").lower()
    try:
        out = await asyncio.to_thread(orderblocks.symbol_detail, sym, market if market in orderblocks.MARKETS else "us")
    except Exception as e:  # noqa: BLE001
        log.warning("order blocks %s: %s", sym, e)
        return JSONResponse({"status": "error"}, status_code=502)
    if out is None:
        return JSONResponse({"status": "unavailable"}, status_code=404)
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/api/gexmap/{sym}")
async def api_gexmap(sym: str, request: Request) -> JSONResponse:
    """Gamma map for one name: option positions by strike and expiry beside the price. Yahoo's delayed chains, no model calls."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import gexmap
    sym = re.sub(r"[^A-Z0-9.\-]", "", sym.upper())[:12]
    try:
        out = await asyncio.to_thread(gexmap.read, sym)
    except Exception as e:  # noqa: BLE001
        log.warning("gamma map %s: %s", sym, e)
        return JSONResponse({"status": "error", "symbol": sym}, status_code=502)
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/api/dayzone/{sym}")
async def api_dayzone(sym: str, request: Request) -> JSONResponse:
    """One name read for 30-minute, 1-hour and 4-hour trades: session, four charts, levels, usual moves, checklist."""
    if not _session_email(request):
        raise HTTPException(status_code=401, detail="sign in first")
    from . import dayzone
    sym = re.sub(r"[^A-Z0-9.\-]", "", sym.upper())[:12]
    try:
        out = await asyncio.to_thread(dayzone.read, sym, state.get("gamma"))
    except Exception as e:  # noqa: BLE001
        log.warning("day zone %s: %s", sym, e)
        return JSONResponse({"status": "error", "symbol": sym}, status_code=502)
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/api/stocktwits/status")
async def st_status(request: Request) -> dict[str, Any]:
    _require_admin(request)
    d = _st_load()
    return {"connected": bool(d.get("access_token")), "expires_at": d.get("expires_at"), "callback": _st_callback_url(), "scope": d.get("scope")}


@app.get("/api/stocktwits/connect")
async def st_connect(request: Request, json_out: int = 0) -> Any:
    """Admin clicks: register this server as an OAuth client (once), then go sign in at StockTwits.
    With json_out=1 the page fetches this with its bearer token and follows the returned URL itself."""
    import base64 as b64, hashlib as hl, secrets
    _require_admin(request)
    d = _st_load()
    redirect = _st_callback_url()
    if not d.get("client_id") or d.get("redirect_uri") != redirect:
        reg = await asyncio.to_thread(_st_register, redirect)
        d = {"client_id": reg["client_id"], "client_secret": reg.get("client_secret"), "redirect_uri": redirect}
        _st_save(d)
    verifier = b64.urlsafe_b64encode(secrets.token_bytes(48)).decode().rstrip("=")
    challenge = b64.urlsafe_b64encode(hl.sha256(verifier.encode()).digest()).decode().rstrip("=")
    st = secrets.token_urlsafe(16)
    _st_pending[st] = {"verifier": verifier, "at": time.time()}
    from urllib.parse import urlencode
    q = urlencode({"response_type": "code", "client_id": d["client_id"], "redirect_uri": redirect, "scope": "read", "state": st,
                   "code_challenge": challenge, "code_challenge_method": "S256"})
    url = f"{ST_AUTH}/authorize?{q}"
    if json_out:
        return JSONResponse({"url": url})
    return RedirectResponse(url)


@app.get("/api/stocktwits/callback")
async def st_callback(code: str = "", state: str = "", error: str = "") -> HTMLResponse:
    pend = _st_pending.pop(state, None)
    if error or not code or not pend:
        return HTMLResponse(_PAGE.format(eyebrow="StockTwits", title="Connection did not complete", body=error or "The sign-in was cancelled or the link expired. Try again from the Admin page.", action="", foot="OneView"), status_code=400)
    d = _st_load()
    try:
        t = await asyncio.to_thread(_st_token_request, {"grant_type": "authorization_code", "code": code, "redirect_uri": d["redirect_uri"], "client_id": d["client_id"], "code_verifier": pend["verifier"]})
    except Exception as e:  # noqa: BLE001
        return HTMLResponse(_PAGE.format(eyebrow="StockTwits", title="Token exchange failed", body=str(e)[:300], action="", foot="OneView"), status_code=400)
    d.update(access_token=t["access_token"], refresh_token=t.get("refresh_token"), expires_at=time.time() + int(t.get("expires_in", 3600)), scope=t.get("scope"))
    _st_save(d)
    return HTMLResponse(_PAGE.format(eyebrow="StockTwits", title="Connected", body="OneView can now read StockTwits through its connector. Close this tab and return to the desk.", action=f'<a class="pill" href="{config.PUBLIC_URL}/#view=admin">Back to OneView</a>', foot="Information, not advice."))


@app.get("/api/stocktwits/tools")
async def st_tools_api(request: Request) -> Any:
    _require_admin(request)
    return await asyncio.to_thread(st_tools)


@app.post("/api/stocktwits/call")
async def st_call_api(request: Request, payload: dict[str, Any] = Body(...)) -> Any:
    _require_admin(request)
    return await asyncio.to_thread(st_call, str(payload.get("tool")), dict(payload.get("arguments") or {}))


@app.get("/favicon.ico", include_in_schema=False)
async def favicon() -> FileResponse:
    return FileResponse(config.STATIC_DIR / "brand" / "favicon.png", media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})
