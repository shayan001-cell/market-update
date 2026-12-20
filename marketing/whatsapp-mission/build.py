"""OneView mission card for WhatsApp: one portrait picture that says what OneView is for, plus a caption.

    python marketing/whatsapp-mission/build.py   writes card.png and caption.txt next to this file

The card is 1080 x 1350 (WhatsApp's portrait size), drawn as a web page and photographed with the installed Chrome,
in the same look as the other OneView cards. It states OneView's goal; it makes no performance or advice claim.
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

MISSION = ("Give every trader and investor one clear view of the market \u2014 the company, the money behind it, "
           "and how it is trading right now \u2014 in plain words, free.")

PILLARS = [
    ("Plain words", "Every number comes with what it means. No jargon to decode, nothing to assume."),
    ("One screen", "The company, the money moving it, and the live tape \u2014 together, not in ten tabs."),
    ("For every style", "The same name read for a day trade, a swing trade and the long term, side by side."),
    ("Free & open", "The kind of read a desk pays for, open to the whole community \u2014 no cost, no install."),
]

CSS = """
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px;height:1350px;background:#080E1D;color:#C3CCDB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.page{width:1080px;height:1350px;padding:48px 56px 40px;display:flex;flex-direction:column;gap:22px;overflow:hidden;
  background:radial-gradient(1100px 620px at 30% 8%, rgba(37,91,255,.16), transparent 60%),radial-gradient(900px 600px at 95% 100%, rgba(20,70,60,.18), transparent 60%)}
.top{display:flex;align-items:center;justify-content:space-between}
.top img{height:64px;width:auto;display:block}
.top span{font-size:22px;letter-spacing:.18em;font-weight:700;text-transform:uppercase;color:#8E9BB4}
.eyebrow{font-size:24px;letter-spacing:.26em;font-weight:800;text-transform:uppercase;color:#85A7FF}
h1{font-size:78px;line-height:1.03;letter-spacing:-.04em;font-weight:800;color:#FFFFFF}
.mission{font-size:33px;line-height:1.32;color:#DCE6FF;font-weight:500}
.grid{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:16px}
.card{border-radius:28px;background:#0E1A33;border:2px solid #24406F;padding:24px 30px;display:flex;flex-direction:column;gap:9px;justify-content:center}
.card b{font-size:31px;font-weight:800;color:#FFFFFF;letter-spacing:-.01em}
.card span{font-size:24px;line-height:1.32;color:#A8B4C8}
.go{border-radius:26px;background:#245BFF;padding:22px 36px;display:flex;align-items:center;justify-content:space-between;gap:20px}
.go b{font-size:34px;font-weight:800;color:#FFFFFF;letter-spacing:-.01em;white-space:nowrap}
.go span{font-size:26px;color:#DCE6FF}
.foot{display:flex;align-items:center;justify-content:space-between;gap:20px;font-size:22px;color:#8E9BB4;white-space:nowrap}
.foot b{font-size:24px;font-weight:700;color:#85A7FF}
"""


def main() -> None:
    e = html_mod.escape
    cards = "".join(f"<div class='card'><b>{e(t)}</b><span>{e(d)}</span></div>" for t, d in PILLARS)
    body = (f"<div class='top'><img src='{LOGO}' alt='OneView'><span>Our goal</span></div>"
            f"<div class='eyebrow'>Why OneView exists</div>"
            f"<h1>A clear view of the market, for everyone.</h1>"
            f"<p class='mission'>{e(MISSION)}</p>"
            f"<div class='grid'>{cards}</div>"
            f"<div class='go'><b>{SHORT}</b><span>Free &middot; sign in with your email</span></div>"
            f"<div class='foot'><b>OneView</b><span>Information &amp; education, not financial advice.</span></div>")
    doc = (f"<!doctype html><html lang='en'><head><meta charset='utf-8'><style>{CSS}</style></head>"
           f"<body><div class='page'>{body}</div></body></html>")
    src, out = HERE / "card.html", HERE / "card.png"
    src.write_text(doc)
    subprocess.run([CHROME, "--headless=new", "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1080,1350",
                    "--virtual-time-budget=4000", f"--screenshot={out}", src.as_uri()], check=True, capture_output=True)
    print(out.name, out.stat().st_size, "bytes")

    caption = (
        "*What OneView is for*\n\n"
        "Our goal: give every trader and investor one clear view of the market \u2014 the company, the money behind it, "
        "and how it's trading right now \u2014 in plain words, and free.\n\n"
        "\u2022 *Plain words* \u2014 every number comes with what it means\n"
        "\u2022 *One screen* \u2014 the company, the money moving it, and the live tape together\n"
        "\u2022 *For every style* \u2014 read for a day trade, a swing trade and the long term\n"
        "\u2022 *Free & open* \u2014 the kind of read a desk pays for, open to everyone\n\n"
        f"{SITE}\n"
        "Sign in with your email. No password, nothing to install.\n\n"
        "Information and education, not financial advice."
    )
    (HERE / "caption.txt").write_text(caption + "\n")
    print("caption.txt", (HERE / "caption.txt").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
