"""OneView presents: Trading Framework with Shayan. One email, built per recipient.

    python marketing/workshop-email/build.py            writes preview.html and preview.txt next to this file

The wording is Shayan's own announcement; only the heading line, the footer and the layout are added here.
"""
from __future__ import annotations

import html as html_mod
from pathlib import Path

SUBJECT = "OneView presents: Trading Framework with Shayan (live workshop)"
LINK = "https://shayankhursheed.com/training/?share=workshop-v3"

INTRO = [
    "I’m sharing a strategy that works for me, developed through five years of studying and practising in the markets.",
    "I’ll walk you through how I read strong and weak market structure, understand price reactions, plan a trade and manage risk.",
    "Think of it like a carpenter’s workshop. Knowing the tools is one part; learning how to choose the right tool, measure carefully and "
    "build something takes practice. Trading is a skill in the same way. I’ll share the tools I use, what I look for, what I avoid, and the "
    "reasoning behind my decisions so you can practise and evaluate your own results.",
]
WHO = ("This workshop is for ", "day traders, swing traders and long-term investors",
       ". We’ll explore how the same structural questions apply across intraday, four-hour, weekly and monthly charts.")
FORMAT = ("3 classes — 2.5–3 hours per class", "Live online via Zoom, with ", "five participants per cohort", " for focused discussion and questions.")
COHORTS = ["November 28–30, 2026", "December 5–7, 2026", "December 12–14, 2026"]
TIMES = [("Saturday & Sunday", "9:30 AM–12:00 PM"), ("Monday", "6:00–8:30 PM")]
FOOT = "This workshop is education, not financial advice. You receive this because you signed in to OneView."


def build(name: str, unsubscribe_url: str) -> tuple[str, str, str]:
    """Returns (subject, plain text, html)."""
    e = lambda x: html_mod.escape(str(x))
    hi = f"Hi {name.strip()}," if name and name.strip() else "Hi,"
    text = "\n".join(
        ["ONEVIEW PRESENTS", "", "TRADING FRAMEWORK WITH SHAYAN", "A practical skill, built through experience.", "", hi, ""]
        + [p + "\n" for p in INTRO]
        + ["".join(WHO), "", FORMAT[0], "".join(FORMAT[1:]), "", "Upcoming cohorts:"] + [f"- {c}" for c in COHORTS]
        + ["", "Toronto time:"] + [f"{d}: {t}" for d, t in TIMES]
        + ["", "Explore the course, check available seats and register:", LINK, "", FOOT, f"Stop these emails: {unsubscribe_url}"])
    P = 'style="margin:0 0 14px;font-size:15px;line-height:1.62;color:#C3CCDB"'
    paras = "".join(f"<p {P}>{e(p)}</p>" for p in INTRO)
    cohorts = "".join(f'<tr><td style="padding:9px 0;border-top:1px solid #1F2A3D;font-size:15px;font-weight:700;color:#F5F7FC">{e(c)}</td></tr>' for c in COHORTS)
    times = "".join(f'<tr><td style="padding:5px 0;font-size:14px;color:#A8B4C8">{e(d)}</td><td align="right" style="padding:5px 0;font-size:14px;font-weight:700;color:#F5F7FC;white-space:nowrap">{e(t)}</td></tr>' for d, t in TIMES)
    label = 'style="font-size:11px;letter-spacing:.16em;color:#85A7FF;font-weight:800;text-transform:uppercase"'
    html = f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>{e(SUBJECT)}</title></head><body style="margin:0;background:#080E1D;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',Arial,sans-serif;color:#F5F7FC">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#080E1D"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="600" style="max-width:600px;width:100%" cellpadding="0" cellspacing="0">
<tr><td style="padding:0 0 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:18px;background:#0E1A33;background-color:#0E1A33;border:1px solid #24406F"><tr><td style="padding:32px 30px 30px">
  <div style="font-size:12px;letter-spacing:.28em;color:#85A7FF;font-weight:800">ONEVIEW PRESENTS</div>
  <h1 style="margin:14px 0 8px;font-size:31px;line-height:1.08;letter-spacing:-.03em;color:#FFFFFF">Trading Framework with Shayan</h1>
  <p style="margin:0;font-size:16px;line-height:1.5;color:#DCE6FF">A practical skill, built through experience.</p>
  <p style="margin:22px 0 0"><a href="{e(LINK)}" style="display:inline-block;background:#245BFF;background-color:#245BFF;color:#FFFFFF;text-decoration:none;font-weight:800;padding:13px 24px;border-radius:10px;font-size:15px">See the course and available seats &rarr;</a></p>
</td></tr></table></td></tr>
<tr><td style="padding:12px 6px 4px"><p {P}>{e(hi)}</p>{paras}
  <p {P}>{e(WHO[0])}<b style="color:#F5F7FC">{e(WHO[1])}</b>{e(WHO[2])}</p></td></tr>
<tr><td style="padding:4px 0 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:14px;background:#101A2B;border:1px solid #29364C"><tr><td style="padding:18px 20px">
  <div {label}>The format</div>
  <div style="font-size:17px;font-weight:800;color:#F5F7FC;margin-top:8px">{e(FORMAT[0])}</div>
  <div style="font-size:14px;line-height:1.55;color:#A8B4C8;margin-top:5px">{e(FORMAT[1])}<b style="color:#F5F7FC">{e(FORMAT[2])}</b>{e(FORMAT[3])}</div>
</td></tr></table></td></tr>
<tr><td style="padding:0 0 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:14px;background:#101A2B;border:1px solid #29364C"><tr><td style="padding:18px 20px 10px">
  <div {label}>Upcoming cohorts</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px">{cohorts}</table>
</td></tr></table></td></tr>
<tr><td style="padding:0 0 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:14px;background:#101A2B;border:1px solid #29364C"><tr><td style="padding:18px 20px 14px">
  <div {label}>Toronto time</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px">{times}</table>
</td></tr></table></td></tr>
<tr><td style="padding:10px 6px 0">
  <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#C3CCDB">Explore the course, check available seats and register:</p>
  <p style="margin:0 0 8px"><a href="{e(LINK)}" style="display:inline-block;background:#245BFF;background-color:#245BFF;color:#FFFFFF;text-decoration:none;font-weight:800;padding:13px 24px;border-radius:10px;font-size:15px">Register for a cohort &rarr;</a></p>
  <p style="margin:0;font-size:12.5px;line-height:1.6;color:#8E9BB4;word-break:break-all"><a href="{e(LINK)}" style="color:#85A7FF">{e(LINK)}</a></p>
  <p style="margin:22px 0 0;font-size:11.5px;line-height:1.6;color:#8E9BB4">{e(FOOT)} <a href="{e(unsubscribe_url)}" style="color:#8E9BB4">Stop these emails</a>.</p>
</td></tr>
</table></td></tr></table></body></html>"""
    return SUBJECT, text, html


if __name__ == "__main__":
    here = Path(__file__).parent
    subject, text, html = build("", "https://oneview.tail816da6.ts.net/brief/unsubscribe?t=PREVIEW")
    (here / "preview.html").write_text(html)
    (here / "preview.txt").write_text(f"Subject: {subject}\n\n{text}\n")
    print(subject, "|", len(html), "bytes html")
