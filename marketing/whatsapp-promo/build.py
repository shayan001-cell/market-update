"""OneView promotion for the WhatsApp groups: two portrait cards plus a caption.

    python marketing/whatsapp-promo/build.py   writes card-1.png, card-2.png and caption.txt next to this file

Each card is 1080 x 1350 (WhatsApp's portrait size), drawn as a web page and photographed with the installed Chrome,
in the same look as the other OneView cards. Every feature named is something on the site today:
Order Blocks, Day Trader Zone, Live, Scan, option flow (GEX), Smart money, Big bets, Earnings, Macro & themes, the map.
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

# For the fast crowd — everything named is live on the site today.
DAY = [
    ("Order Blocks", "~70 US names ranked by one-directional intraday strength, each with its zone."),
    ("Day Trader Zone", "Pick a name and your hold (30m/1h/4h): plan, levels, volume profile, size calc."),
    ("Live", "A fresh read of the session every 15 minutes — SPY, QQQ and the runners."),
    ("Scan", "Unusual volume and low-float movers, every minute."),
    ("Option flow", "Option positions by strike (GEX), beside the price."),
]
# For the patient crowd.
LONG = [
    ("Smart money", "Insiders, institutions, Congress and options flow — who is actually buying."),
    ("Big bets", "Hedge funds' calls and puts, straight from their SEC 13F filings."),
    ("Earnings", "Who reports this week, and how the last one landed."),
    ("Macro & themes", "Trend, rates and rotation; ten US themes split into sectors."),
    ("Company map", "Type a company and see how it connects to the rest of the market."),
]

CSS = """
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px;height:1350px;background:#080E1D;color:#C3CCDB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.page{width:1080px;height:1350px;padding:44px 54px 38px;display:flex;flex-direction:column;gap:22px;overflow:hidden}
.top{display:flex;align-items:center;justify-content:space-between}
.top img{height:62px;width:auto;display:block}
.top span{font-size:22px;letter-spacing:.16em;font-weight:700;text-transform:uppercase;color:#8E9BB4}
.eyebrow{font-size:24px;letter-spacing:.24em;font-weight:800;text-transform:uppercase;color:#85A7FF}
.eyebrow.hot{color:#FFB27A}
h1{font-size:68px;line-height:1.05;letter-spacing:-.035em;font-weight:800;color:#FFFFFF}
h1.mid{font-size:56px}
.lede{font-size:30px;line-height:1.36;color:#DCE6FF}
.hero{border-radius:34px;background:#0E1A33;border:2px solid #24406F;padding:32px 40px;display:flex;flex-direction:column;gap:14px}
.cols{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:22px}
.col{border-radius:30px;background:#101A2B;border:2px solid #29364C;padding:26px 30px;display:flex;flex-direction:column;gap:2px;min-height:0}
.col.day{border-color:#6B4A2E;background:#111B2E}
.col h2{font-size:27px;letter-spacing:.14em;font-weight:800;text-transform:uppercase;color:#85A7FF;margin-bottom:12px}
.col.day h2{color:#FFB27A}
.feat{padding:14px 0;border-top:2px solid #1F2A3D;flex:1;display:flex;flex-direction:column;justify-content:center;gap:4px}
.feat:first-of-type{border-top:0}
.feat b{font-size:29px;font-weight:800;color:#F5F7FC;letter-spacing:-.01em}
.feat span{font-size:23px;line-height:1.28;color:#A8B4C8}
/* card 2 */
.spot{flex:1;min-height:0;display:flex;flex-direction:column;gap:22px}
.tool{flex:1;min-height:0;border-radius:30px;background:#0E1A33;border:2px solid #24406F;padding:30px 38px;display:flex;flex-direction:column;gap:12px;justify-content:center}
.tool.hot{background:#111B2E;border-color:#6B4A2E}
.tool .tag{font-size:23px;letter-spacing:.2em;font-weight:800;text-transform:uppercase;color:#85A7FF}
.tool.hot .tag{color:#FFB27A}
.tool b{font-size:46px;font-weight:800;color:#FFFFFF;letter-spacing:-.02em}
.tool span{font-size:28px;line-height:1.34;color:#C3CCDB}
.chips{display:flex;flex-wrap:wrap;gap:12px;margin-top:4px}
.chips em{font-style:normal;font-size:23px;color:#DCE6FF;padding:8px 20px;border-radius:999px;background:#16233D;border:2px solid #2B4170}
.col.day .chips em,.tool.hot .chips em{background:#1E1A14;border-color:#5A4327}
.go{border-radius:28px;background:#245BFF;padding:24px 36px;display:flex;flex-direction:column;gap:4px}
.go b{font-size:38px;font-weight:800;color:#FFFFFF;letter-spacing:-.01em;white-space:nowrap}
.go span{font-size:26px;color:#DCE6FF}
.foot{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:20px;font-size:21px;color:#8E9BB4;white-space:nowrap}
.foot b{font-size:23px;font-weight:700;color:#85A7FF}
"""


def page(body: str, n: int) -> str:
    return (f"<!doctype html><html lang='en'><head><meta charset='utf-8'><style>{CSS}</style></head><body><div class='page'>"
            f"<div class='top'><img src='{LOGO}' alt='OneView'><span>{n} of 2</span></div>{body}"
            f"<div class='foot'><b>{SHORT}</b><span>Information and education, not financial advice.</span></div></div></body></html>")


def feat_rows(items):
    e = html_mod.escape
    return "".join(f"<div class='feat'><b>{e(t)}</b><span>{e(d)}</span></div>" for t, d in items)


def cards() -> list[str]:
    one = ("<div class='hero'><div class='eyebrow'>Free market desk · one screen</div>"
           "<h1>One desk. Day traders and investors.</h1>"
           "<p class='lede'>The company, the money behind it and how it is trading right now — in plain words. "
           "Every name on your watchlist read for a day trade, a swing trade and the long term.</p></div>"
           "<div class='cols'>"
           "<div class='col day'><h2>For the day</h2>" + feat_rows(DAY) + "</div>"
           "<div class='col'><h2>For the long game</h2>" + feat_rows(LONG) + "</div>"
           "</div>")
    two = ("<div class='eyebrow hot'>The two you'll open first</div>"
           "<h1 class='mid'>Built for the trade in front of you.</h1>"
           "<div class='spot'>"
           "<div class='tool hot'><div class='tag'>New · Day Trader Zone</div>"
           "<b>A plan before every trade</b>"
           "<span>Pick a name and how long you hold. It answers three questions, with the levels and a size calculator.</span>"
           "<div class='chips'><em>Is it a good time?</em><em>Which way is it leaning?</em><em>How far can it go?</em></div></div>"
           "<div class='tool'><div class='tag'>New · Order Blocks</div>"
           "<b>See what's actually moving</b>"
           "<span>The US list sorted into bullish and bearish by how one-directional the move is — each with its order-block zone, updated through the day.</span>"
           "<div class='chips'><em>Ranked by strength</em><em>Top pick per sector</em><em>Zone · levels · R:R</em></div></div>"
           "</div>"
           f"<div class='go'><b>{SHORT}</b><span>Free · sign in with your email. No password, nothing to install.</span></div>")
    return [page(one, 1), page(two, 2)]


CAPTION = f"""*OneView — one market desk for day traders and investors*

The company, the money behind it, and how it is trading right now, all on one screen and in plain words. Free.

*If you trade the day*
• Order Blocks — the US list ranked by one-directional intraday strength, each with its zone
• Day Trader Zone — pick a name and your hold (30m / 1h / 4h): a 3-step plan, named levels, volume profile and a position-size calculator
• Live — a fresh read of the session every 15 minutes, with SPY, QQQ and the runners
• Scan — unusual volume and low-float movers, every minute

*If you hold for longer*
• Smart money — insiders, institutions, Congress and options flow
• Big bets — hedge funds' calls and puts from their 13F filings
• Earnings, macro, ten US themes by sector, and a map of how companies connect

Every name on your watchlist is read for a day trade, a swing trade and the long term.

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
    print("caption.txt", (HERE / "caption.txt").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
