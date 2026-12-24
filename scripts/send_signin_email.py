#!/usr/bin/env python3
"""OneView upgrade notice: sign-in is now email and password. One email per member, in random order, 4 to 14 minutes apart, a different gap each time (about a day and a half in all).

   .venv/bin/python scripts/send_signin_email.py                  dry run: counts only, nothing is sent
   .venv/bin/python scripts/send_signin_email.py --test ADDRESS   one copy to ADDRESS, not recorded
   .venv/bin/python scripts/send_signin_email.py --really         send to every member who has not had it yet

Who gets it: every member who has not opted out of OneView email and has not created a password yet, except the
owner's own accounts and test addresses. Each address is written to output/signin_email_sent.json the moment it is
sent, so an interrupted run carries on where it stopped and nobody gets it twice. Opt-outs and new passwords are
read again before every send.

Nothing is sent between 22:00 and 07:00, and the run stands aside on weekdays from 07:50 to 08:30 so it never
overlaps the morning email on the same mail account. A refusal for unusual sending activity stops the run at once.
"""
import datetime as dt
import json
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import os
from market_update import config, db, mail, server  # noqa: E402

REPLY_TO = "shayan001@live.ca"
GAP_MIN, GAP_MAX = 240, 840    # seconds between two emails: 4 to 14 minutes, a different gap each time, order shuffled (owner's rule, 2026-12-21: spread over 1 to 2 days)
LEDGER = server.DATA_DIR / "signin_email_sent.json"
LOG = server.DATA_DIR / "signin_email.log"


def skip(email: str) -> bool:
    e = email.lower()
    return e.startswith("shayan001@") or e.startswith("zz-test") or e.endswith("@test.com") or e.endswith("@example.com")


def mask(email: str) -> str:
    name, _, dom = email.partition("@")
    return f"{name[:2]}***@{dom}"


def log(line: str) -> None:
    with LOG.open("a") as f:
        f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {line}\n")
    print(line, flush=True)


def hold() -> None:
    """Wait out the night and the morning-email window (this Mac keeps Toronto time)."""
    while True:
        now = dt.datetime.now()
        if now.hour >= 22 or now.hour < 7:
            until = (now + dt.timedelta(days=1) if now.hour >= 22 else now).replace(hour=7, minute=random.randint(2, 12), second=0)
            why = "night"
        elif now.weekday() < 5 and dt.time(7, 50) <= now.time() < dt.time(8, 30):
            until = now.replace(hour=8, minute=random.randint(31, 38), second=0)
            why = "morning email window"
        else:
            return
        log(f"paused for the {why} until {until:%a %H:%M}")
        time.sleep(max(1, (until - dt.datetime.now()).total_seconds()))


def send_one(email: str) -> None:
    unsub = f"{server._api_root()}/brief/unsubscribe?t={server._sign(email)}"
    site = os.environ.get("MU_SITE_URL", "").rstrip("/") or config.PUBLIC_URL
    subject, text, html = mail.upgrade_email(site, unsub)
    mail.send(email, subject, text, html, unsubscribe_url=unsub, reply_to=REPLY_TO)


def main() -> None:
    if "--test" in sys.argv:
        to = sys.argv[sys.argv.index("--test") + 1]
        send_one(to)
        print("test sent to", mask(to))
        return
    sent = json.loads(LEDGER.read_text()) if LEDGER.exists() else {}
    todo = [u["email"] for u in db.brief_recipients() if not skip(u["email"]) and u["email"] not in sent and not db.credential(u["email"])]
    random.shuffle(todo)
    if "--really" not in sys.argv:
        print(f"dry run: {len(todo)} to send, {len(sent)} already sent, about {len(todo) * (GAP_MIN + GAP_MAX) / 2 / 3600:.1f} hours of sending at 4 to 14 minutes apart, in random order (nights excluded). Add --really to send.")
        return
    log(f"run started: {len(todo)} to send, {len(sent)} already sent")
    failures = 0
    for i, email in enumerate(todo):
        hold()
        if email not in {u["email"] for u in db.brief_recipients()}:
            log(f"skipped {mask(email)}: opted out during the run")
            continue
        if db.credential(email):
            log(f"skipped {mask(email)}: already created a password")
            continue
        try:
            send_one(email)
            sent[email] = time.strftime("%Y-%m-%d %H:%M:%S")
            LEDGER.write_text(json.dumps(sent, indent=1))
            failures = 0
            log(f"sent {len(sent)} ({i + 1} of {len(todo)} this run) to {mask(email)}")
        except Exception as e:  # noqa: BLE001
            failures += 1
            log(f"FAILED {mask(email)}: {str(e)[:160]}")
            if "5.4.6" in str(e) or "nusual sending" in str(e):
                log("the mail service refused for unusual sending activity: stopped at once. Unblock the account, then run again to carry on.")
                sys.exit(2)
            if failures >= 3:
                log("three failures in a row: stopped, so the mail service is not pushed further. Run again later to carry on.")
                sys.exit(1)
        if i < len(todo) - 1:
            gap = random.uniform(GAP_MIN, GAP_MAX)
            log(f"next in {gap / 60:.1f} min")
            time.sleep(gap)
    log(f"run finished: {len(sent)} sent in total")


if __name__ == "__main__":
    main()
