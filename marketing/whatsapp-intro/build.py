"""OneView introduction for the WhatsApp groups: three pictures in the look of the participants' email, plus a caption.

    python marketing/whatsapp-intro/build.py     writes card-1.png, card-2.png, card-3.png and caption.txt next to this file

Each card is 1080 x 1350 (WhatsApp's portrait size), drawn as a web page and photographed with the installed Chrome.
Every claim describes something on the site today. The figures on the Day Trader Zone card are the real SPY reading
at the close of Friday, December 4, 2026, and the card says they are an example.
"""
from __future__ import annotations

import html as html_mod
import subprocess
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parents[1]
LOGO = (ROOT / "market_update" / "static" / "brand" / "oneview-logo-email.png").as_uri()
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SITE = "https://shayan001-cell.github.io/market-update/"
SHORT = "shayan001-cell.github.io/market-update"

INSIDE = [
    ("Overview", "The market in one look: the big indexes, the mood and the vital signs."),
    ("Watchlist", "Your own stocks, each read for a day trade, a swing trade and the long term."),
    ("Markets", "Themes and sectors, a volume scanner and the earnings calendar."),
    ("Research", "Who owns a company, who is buying it, and how it connects to others."),
    ("Intraday", "A fresh read of the session every 15 minutes while the market is open."),
]
STEPS = [
    ("1", "Is it a good time?", "Where the session is, how much of a normal day’s move is used, volume against normal.", "78% of a normal day’s range used"),
    ("2", "Which way is it leaning?", "Three charts side by side: the bigger picture, your trade and the timing chart.", "4-hour sideways · 1-hour down · 15-minute down"),
    ("3", "How far can it go?", "The usual move for your trade length, in dollars, with the next ceiling and floor.", "Usual 1-hour move: ±$1.86"),
]
WHY = [
    ("Plain words", "Every number comes with what it means. No jargon to decode."),
    ("One screen", "The company, the money behind it and how it is trading, without ten open tabs."),
    ("It shows its working", "Each read sits beside the figures it comes from, so you can check it yourself."),
    ("For every level", "Three simple steps if you are new; volume, levels and option data if you are not."),
]
START = ["Open the link and enter your email. No password.", "Choose Watchlist and type a ticker or a company name.", "Open Day Trader Zone and pick how long you hold."]

CSS = """
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px;height:1350px;background:#080E1D;color:#C3CCDB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.page{width:1080px;height:1350px;padding:44px 54px 38px;display:flex;flex-direction:column;gap:24px;overflow:hidden}
.top{display:flex;align-items:center;justify-content:space-between}
.top img{height:66px;width:auto;display:block}
.top span{font-size:22px;letter-spacing:.16em;font-weight:700;text-transform:uppercase;color:#8E9BB4}
.eyebrow{font-size:24px;letter-spacing:.24em;font-weight:800;text-transform:uppercase;color:#85A7FF}
.eyebrow.hot{color:#FFB27A}
h1{font-size:76px;line-height:1.04;letter-spacing:-.035em;font-weight:800;color:#FFFFFF}
h1.mid{font-size:62px}
.lede{font-size:32px;line-height:1.36;color:#DCE6FF}
.hero{border-radius:36px;background:#0E1A33;border:2px solid #24406F;padding:38px 44px;display:flex;flex-direction:column;gap:18px}
.hero.hot{background:#111B2E;border-color:#6B4A2E}
.card{border-radius:30px;background:#101A2B;border:2px solid #29364C;padding:8px 38px;flex:1;min-height:0;display:flex;flex-direction:column;justify-content:space-around}
.row{display:grid;grid-template-columns:220px 1fr;gap:24px;align-items:baseline;padding:15px 0;border-top:2px solid #1F2A3D}
.row:first-child{border-top:0}
.row b{font-size:31px;font-weight:800;color:#F5F7FC}
.row span{font-size:28px;line-height:1.34;color:#A8B4C8}
.row.why{grid-template-columns:310px 1fr}
.steps{flex:1;min-height:0;display:flex;flex-direction:column;gap:16px}
.step{flex:1;min-height:0;border-radius:26px;background:#0B1424;border:2px solid #223150;padding:18px 30px;display:grid;grid-template-columns:70px 1fr;gap:4px 22px;align-content:center}
.step i{grid-row:1/4;width:58px;height:58px;border-radius:29px;background:#FFB27A;color:#111318;font-style:normal;font-size:31px;font-weight:800;display:grid;place-items:center;align-self:start;margin-top:2px}
.step b{font-size:36px;font-weight:800;color:#FFFFFF;letter-spacing:-.01em}
.step span{font-size:27px;line-height:1.32;color:#A8B4C8}
.step em{font-style:normal;justify-self:start;margin-top:8px;font-size:23px;color:#DCE6FF;padding:6px 18px;border-radius:999px;background:#16233D;border:2px solid #2B4170}
.note{font-size:21px;line-height:1.35;color:#8E9BB4}
.go{border-radius:28px;background:#245BFF;padding:22px 36px;display:flex;flex-direction:column;gap:4px}
.go b{font-size:38px;font-weight:800;color:#FFFFFF;letter-spacing:-.01em;white-space:nowrap}
.go span{font-size:26px;color:#DCE6FF}
.start{display:flex;flex-direction:column;gap:12px}
.start div{display:grid;grid-template-columns:58px 1fr;gap:18px;align-items:center;font-size:29px;line-height:1.3;color:#C3CCDB}
.start i{width:50px;height:50px;border-radius:25px;border:2px solid #3B5CA8;color:#85A7FF;font-style:normal;font-size:25px;font-weight:800;display:grid;place-items:center}
.foot{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:20px;font-size:21px;color:#8E9BB4;white-space:nowrap}
.foot b{font-size:23px;font-weight:700;color:#85A7FF}
"""


def page(body: str, n: int) -> str:
    return (f"<!doctype html><html lang='en'><head><meta charset='utf-8'><style>{CSS}</style></head><body><div class='page'>"
            f"<div class='top'><img src='{LOGO}' alt='OneView'><span>{n} of 3</span></div>{body}"
            f"<div class='foot'><b>{SHORT}</b><span>Information, not financial advice.</span></div></div></body></html>")


def cards() -> list[str]:
    e = html_mod.escape
    one = (f"<div class='hero'><div class='eyebrow'>Free market desk</div><h1>One screen for your daily stock work</h1>"
           f"<p class='lede'>The company, the money behind it, and how it is trading right now. Read in plain words.</p></div>"
           f"<div class='card'>" + "".join(f"<div class='row'><b>{e(t)}</b><span>{e(d)}</span></div>" for t, d in INSIDE) + "</div>")
    two = (f"<div class='hero hot' style='padding:30px 40px;gap:12px'><div class='eyebrow hot'>New · Day Trader Zone</div><h1 class='mid'>Three questions before every trade</h1>"
           f"<p class='lede' style='font-size:29px'>Pick a stock and how long you hold: 30 minutes, 1 hour or 4 hours.</p></div>"
           f"<div class='steps'>" + "".join(f"<div class='step'><i>{n}</i><b>{e(q)}</b><span>{e(d)}</span><em>{e(x)}</em></div>" for n, q, d, x in STEPS) + "</div>"
           f"<p class='note'>The figures in the pills are an example: SPY at the close on Friday, December 4. The page shows today’s.</p>")
    three = (f"<div class='eyebrow'>Why use it</div><h1 class='mid' style='margin-top:-12px'>Less hunting for data. More time to think.</h1>"
             f"<div class='card' style='flex:0 0 auto;padding:2px 38px'>" + "".join(f"<div class='row why'><b>{e(t)}</b><span>{e(d)}</span></div>" for t, d in WHY) + "</div>"
             f"<div class='eyebrow'>Start in a minute</div>"
             f"<div class='start'>" + "".join(f"<div><i>{i}</i><span>{e(s)}</span></div>" for i, s in enumerate(START, 1)) + "</div>"
             f"<div class='go'><b>{SHORT}</b><span>Free · sign in with your email</span></div>")
    return [page(one, 1), page(two, 2), page(three, 3)]


CAPTION = f"""*OneView: a free market desk for your daily stock work*

One screen that shows the company, the money behind it and how it is trading right now, in plain words.

*What is inside*
• Overview: the market in one look
• Watchlist: your stocks, read for a day trade, a swing trade and the long term
• Markets: themes, sectors, a volume scanner, earnings
• Research: who owns a company and who is buying it

*New: Day Trader Zone*
Pick a stock and how long you hold (30 min, 1 hour, 4 hours). It answers three questions: is it a good time, which way is it leaning, how far can it go.

*Start in a minute*
{SITE}
Enter your email. No password, nothing to install, free.

Information and education, not financial advice."""


def main() -> None:
    for i, doc in enumerate(cards(), 1):
        src, out = HERE / f"card-{i}.html", HERE / f"card-{i}.png"
        src.write_text(doc)
        subprocess.run([CHROME, "--headless=new", "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1080,1350",
                        "--virtual-time-budget=4000", f"--screenshot={out}", src.as_uri()], check=True, capture_output=True)
        print(out.name, out.stat().st_size, "bytes")
    (HERE / "caption.txt").write_text(CAPTION + "\n")


if __name__ == "__main__":
    main()
