"""An introduction to OneView for the workshop participants, from Shayan's own mailbox.

    python marketing/participants-email/build.py        writes preview.html and preview.txt next to this file

build(name) returns (subject, plain text, html). Layout is tables with inline styles so it holds up in Outlook,
Gmail and Apple Mail, in light or dark mode. The only image is the logo, served from the public site.
Every claim describes something that exists on the site today; the SPY figures in the example card are the real
reading at the close of Friday, December 4, 2026, and are labelled as an example.
"""
from __future__ import annotations

import html as html_mod
from pathlib import Path

SUBJECT = "Your market desk: OneView, and the new Day Trader Zone"
SITE = "https://shayan001-cell.github.io/market-update/"
LOGO = "https://shayan001-cell.github.io/market-update/static/brand/oneview-logo-email.png"

LEDE = ("OneView is the market desk I built for my own trading, and I’d like you to use it alongside what we practise in class. "
        "It puts the things I check every day on one screen, in plain words, so the time goes into thinking and not into hunting for data.")
FUND = ("It was designed for the fundamentals first: what a company does and who it depends on, who is buying or selling it, "
        "when it reports, and what the wider market is doing around it. The reads sit beside the numbers they come from, so you can always see why.")
FEATURES = [
    ("Overview", "The market in one look: the four big indexes, the mood, the vital signs and a map of the largest companies."),
    ("Watchlist", "Your own names in one table, each read three ways: for a day trade, a swing trade and the long term. Chart, levels and your notes sit beside it."),
    ("Markets", "The bigger picture, ten US themes split into sectors, every analysed stock, a volume scanner, and the earnings calendar."),
    ("Research", "A company map built from SEC filings, insider and big-holder activity, hedge funds’ option bets, and an honest report card for any StockTwits trader you follow."),
    ("Intraday", "A fresh read of the session every 15 minutes while the market is open."),
]
ZONE_LEDE = ("This is new, and it is the part I most want you to try. The Day Trader Zone answers the questions a trader asks before every "
             "trade, in the order they should be asked. Pick a stock, pick how long you hold (30 minutes, 1 hour or 4 hours), and the whole page reads it for that length of trade.")
STEPS = [
    ("1", "Is it a good time?", "Where the session is, how much of a normal day’s move is used, volume against normal, the next data release.",
     "78% of a normal day’s range used"),
    ("2", "Which way is it leaning?", "Three charts side by side: the bigger picture, your trade, and the timing chart. You see at once whether they agree.",
     "4-hour sideways · 1-hour down · 15-minute down"),
    ("3", "How far can it go?", "The usual move for your trade length in dollars, measured on the stock’s own history, with the next ceiling and floor.",
     "Usual 1-hour move: ±$1.86"),
]
LEVELS = [
    ("New to trading", "Stay on the Trade plan tab. Three steps, plain sentences, and a checklist that shows what lines up and what does not."),
    ("Getting comfortable", "Open the Chart tab: candles sized to your trade, with every level named and marked in reach, a stretch or far."),
    ("Experienced", "Volume by price, the day’s average with its bands, option levels on the index funds, sector strength and time-of-day statistics."),
]
WATCH = [
    "Open OneView and enter your email. There is no password and nothing to install.",
    "Choose Watchlist in the menu.",
    "Type a ticker or a company name in the box and press Enter. Stocks, ETFs and crypto all work.",
    "Click any name to see its chart, its levels and the three reads. Add a note so you remember what you were watching for.",
]
ROUTINE = [
    ("Before the open", "Overview for the market’s mood, then your Watchlist for what changed overnight."),
    ("During the session", "Day Trader Zone on the one or two names you are working on."),
    ("After the close", "Research on anything that caught your eye: who owns it, who is buying, when it reports."),
]
CLOSE = ("Use it every day for a week and bring your questions to class. Tell me what is confusing or missing: I am still building it, "
         "and what you find hard is exactly what I want to fix.")
FOOT = ("OneView describes the market; it does not tell anyone what to buy or sell. It is information and education, not financial advice. "
        "You are getting this note because you are part of my Trading Framework workshop. Reply “stop” and I will not email you about OneView again.")


def build(name: str = "") -> tuple[str, str, str]:
    e = lambda x: html_mod.escape(str(x))  # noqa: E731
    hi = f"Hi {name.strip()}," if name and name.strip() else "Hi,"
    text = "\n".join(
        ["ONEVIEW", "One screen for your daily stock work", "", hi, "", LEDE, "", FUND, "", f"Open OneView: {SITE}", "(Sign in with your email. No password.)", "",
         "WHAT IS INSIDE"] + [f"- {t}: {d}" for t, d in FEATURES]
        + ["", "NEW: DAY TRADER ZONE", ZONE_LEDE, ""] + [f"{n}. {q} {d}" for n, q, d, _ in STEPS]
        + ["", "It works at every level:"] + [f"- {t}: {d}" for t, d in LEVELS]
        + ["", "SET UP YOUR WATCHLIST IN A MINUTE"] + [f"{i}. {s}" for i, s in enumerate(WATCH, 1)]
        + ["", "A SIMPLE DAILY ROUTINE"] + [f"- {t}: {d}" for t, d in ROUTINE]
        + ["", CLOSE, "", "Shayan", "", f"Open OneView: {SITE}", "", FOOT])

    F = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
    P = 'style="margin:0 0 14px;font-size:15px;line-height:1.62;color:#C3CCDB"'
    LABEL = 'style="font-size:11px;letter-spacing:.18em;color:#85A7FF;font-weight:800;text-transform:uppercase"'
    CARD = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:16px;background:#101A2B;background-color:#101A2B;border:1px solid #29364C"'
    BTN = "display:inline-block;background:#245BFF;background-color:#245BFF;color:#FFFFFF;text-decoration:none;font-weight:800;padding:14px 26px;border-radius:10px;font-size:15px"
    feats = "".join(
        f'<tr><td width="112" valign="top" style="padding:13px 0;border-top:1px solid #1F2A3D;font-size:14px;font-weight:800;color:#F5F7FC">{e(t)}</td>'
        f'<td valign="top" style="padding:13px 0 13px 12px;border-top:1px solid #1F2A3D;font-size:14px;line-height:1.55;color:#A8B4C8">{e(d)}</td></tr>' for t, d in FEATURES)
    steps = "".join(
        f'<tr><td style="padding:0 0 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:12px;background:#0B1424;background-color:#0B1424;border:1px solid #223150"><tr>'
        f'<td width="46" valign="top" style="padding:16px 0 16px 16px"><div style="width:30px;height:30px;line-height:30px;border-radius:15px;background:#FFB27A;background-color:#FFB27A;color:#111318;text-align:center;font-size:14px;font-weight:800">{n}</div></td>'
        f'<td valign="top" style="padding:14px 16px 15px 8px"><div style="font-size:16px;font-weight:800;color:#FFFFFF">{e(q)}</div>'
        f'<div style="font-size:13.5px;line-height:1.55;color:#A8B4C8;margin-top:4px">{e(d)}</div>'
        f'<div style="margin-top:9px;font-size:12.5px;color:#DCE6FF"><span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#16233D;background-color:#16233D;border:1px solid #2B4170">{e(x)}</span></div></td></tr></table></td></tr>'
        for n, q, d, x in STEPS)
    levels = "".join(
        f'<tr><td width="150" valign="top" style="padding:11px 0;border-top:1px solid #223150;font-size:13.5px;font-weight:800;color:#FFB27A">{e(t)}</td>'
        f'<td valign="top" style="padding:11px 0 11px 12px;border-top:1px solid #223150;font-size:13.5px;line-height:1.55;color:#C3CCDB">{e(d)}</td></tr>' for t, d in LEVELS)
    watch = "".join(
        f'<tr><td width="34" valign="top" style="padding:9px 0"><div style="width:24px;height:24px;line-height:24px;border-radius:12px;border:1px solid #3B5CA8;color:#85A7FF;text-align:center;font-size:12.5px;font-weight:800">{i}</div></td>'
        f'<td valign="top" style="padding:10px 0;font-size:14px;line-height:1.55;color:#C3CCDB">{e(s)}</td></tr>' for i, s in enumerate(WATCH, 1))
    routine = "".join(
        f'<tr><td width="150" valign="top" style="padding:11px 0;border-top:1px solid #1F2A3D;font-size:14px;font-weight:800;color:#F5F7FC">{e(t)}</td>'
        f'<td valign="top" style="padding:11px 0 11px 12px;border-top:1px solid #1F2A3D;font-size:14px;line-height:1.55;color:#A8B4C8">{e(d)}</td></tr>' for t, d in ROUTINE)
    html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>{e(SUBJECT)}</title>
<style>@media (max-width:520px){{ .px{{padding-left:18px!important;padding-right:18px!important}} .h1{{font-size:27px!important}} .col{{display:block!important;width:100%!important;padding-left:0!important;border-top:0!important;padding-top:0!important}} .colh{{display:block!important;width:100%!important;padding-bottom:2px!important}} }}</style></head>
<body style="margin:0;padding:0;background:#080E1D;background-color:#080E1D;{F}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#080E1D">One screen for your daily stock work, and a new zone that reads any stock for a 30-minute, 1-hour or 4-hour trade.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#080E1D" style="background:#080E1D"><tr><td align="center" style="padding:26px 12px 34px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;{F}">

<tr><td style="padding:0 6px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  <td valign="middle"><img src="{LOGO}" width="150" height="43" alt="OneView" style="display:block;border:0;width:150px;height:auto"></td>
  <td valign="middle" align="right" style="font-size:12px;letter-spacing:.14em;color:#8E9BB4;font-weight:700;text-transform:uppercase">For the Trading Framework cohort</td></tr></table></td></tr>

<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0E1A33" style="border-radius:20px;background:#0E1A33;background-color:#0E1A33;border:1px solid #24406F"><tr><td class="px" style="padding:36px 32px 32px">
  <div style="font-size:12px;letter-spacing:.26em;color:#85A7FF;font-weight:800">YOUR MARKET DESK</div>
  <h1 class="h1" style="margin:14px 0 10px;font-size:33px;line-height:1.08;letter-spacing:-.03em;color:#FFFFFF;font-weight:800">One screen for your daily stock work</h1>
  <p style="margin:0;font-size:16px;line-height:1.55;color:#DCE6FF">The company, the money behind it, and how it is trading right now. Read in plain words.</p>
  <p style="margin:24px 0 0"><a href="{SITE}" style="{BTN}">Open OneView &rarr;</a></p>
  <p style="margin:12px 0 0;font-size:13px;color:#A8B4C8">Sign in with your email. No password, nothing to install, free.</p>
</td></tr></table></td></tr>

<tr><td class="px" style="padding:10px 8px 6px"><p {P}>{e(hi)}</p><p {P}>{e(LEDE)}</p><p style="margin:0 0 6px;font-size:15px;line-height:1.62;color:#C3CCDB">{e(FUND)}</p></td></tr>

<tr><td style="padding:14px 0 16px"><table {CARD}><tr><td class="px" style="padding:22px 24px 10px">
  <div {LABEL}>What is inside</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">{feats}</table>
</td></tr></table></td></tr>

<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#111B2E" style="border-radius:20px;background:#111B2E;background-color:#111B2E;border:1px solid #6B4A2E"><tr><td class="px" style="padding:26px 24px 22px">
  <div style="font-size:11px;letter-spacing:.18em;color:#FFB27A;font-weight:800;text-transform:uppercase">New &middot; Day Trader Zone</div>
  <h2 style="margin:10px 0 10px;font-size:24px;line-height:1.15;letter-spacing:-.02em;color:#FFFFFF;font-weight:800">Three questions before every trade</h2>
  <p style="margin:0 0 18px;font-size:14.5px;line-height:1.6;color:#C3CCDB">{e(ZONE_LEDE)}</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">{steps}</table>
  <p style="margin:2px 0 18px;font-size:12px;line-height:1.5;color:#8E9BB4">The figures in the pills are an example: SPY at the close on Friday, December 4. The page shows today’s.</p>
  <div style="font-size:14px;font-weight:800;color:#F5F7FC;margin:0 0 4px">It meets you where you are</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px">{levels}</table>
  <p style="margin:18px 0 0;font-size:13.5px;line-height:1.55;color:#A8B4C8">There is also a position-size calculator: enter your account size and the share of it you accept losing, and it works out the number of shares. You will find the zone in the menu, second from the left.</p>
</td></tr></table></td></tr>

<tr><td style="padding:0 0 16px"><table {CARD}><tr><td class="px" style="padding:22px 24px 14px">
  <div {LABEL}>Set up your watchlist in a minute</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px">{watch}</table>
</td></tr></table></td></tr>

<tr><td style="padding:0 0 16px"><table {CARD}><tr><td class="px" style="padding:22px 24px 10px">
  <div {LABEL}>A simple daily routine</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">{routine}</table>
</td></tr></table></td></tr>

<tr><td class="px" style="padding:10px 8px 0">
  <p {P}>{e(CLOSE)}</p>
  <p style="margin:0 0 22px;font-size:15px;line-height:1.5;color:#F5F7FC;font-weight:700">Shayan</p>
  <p style="margin:0 0 10px"><a href="{SITE}" style="{BTN}">Open OneView &rarr;</a></p>
  <p style="margin:0;font-size:12.5px;line-height:1.6;color:#8E9BB4;word-break:break-all"><a href="{SITE}" style="color:#85A7FF">{SITE}</a></p>
  <p style="margin:26px 0 0;padding-top:16px;border-top:1px solid #1F2A3D;font-size:11.5px;line-height:1.65;color:#8E9BB4">{e(FOOT)}</p>
</td></tr>
</table></td></tr></table></body></html>"""
    return SUBJECT, text, html


if __name__ == "__main__":
    here = Path(__file__).parent
    subject, text, html = build("")
    (here / "preview.html").write_text(html)
    (here / "preview.txt").write_text(f"Subject: {subject}\n\n{text}\n")
    print(subject, "|", len(html), "bytes html")
