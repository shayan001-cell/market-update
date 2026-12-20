# OneView — Order Blocks: WhatsApp feature update (DRAFT)

Nothing here has been sent. Approve the text, then run the send step yourself.

## WhatsApp caption

> 🟢 *New in OneView: Order Blocks*
>
> See which US names are actually moving at the open — and where the zone is — on one screen.
>
> • *Bullish & Bearish boards* ranking ~70 liquid names by one-directional intraday strength, refreshed every minute
> • *Top picks per side* (one-per-sector cap), each marked with its order-block zone
> • *Tap any name* for the 5-minute chart: zone, invalidation, targets, VWAP and reward-to-risk
> • *Breadth and sector flow* to read the whole tape at a glance
>
> Stop scanning 20 charts at 9:30. Open the board and see where the move is.
>
> Open OneView → *Order Blocks* in the top menu: {APP_URL}/order-blocks
>
> Information and entertainment only. Not financial advice; nothing here is a recommendation to buy, sell or hold.

Replace `{APP_URL}` with your live app URL (env `MU_APP_URL`). The daily cards use the
GitHub Pages mirror, but `/order-blocks` is a server route, so this link must be the app, not the mirror.

## Card image

`marketing/order-blocks-card.html` renders the announcement card (1080×1350), styled with the
OneView brand tokens — the same size the daily morning/midday cards use.

Render it to PNG exactly like the daily cards do:

```bash
"<chrome>" --headless=new --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1080,1350 --virtual-time-budget=6000 \
  --screenshot=marketing/order-blocks-card.png \
  "file://$PWD/marketing/order-blocks-card.html"
```

(`<chrome>` is the same Chrome binary `scripts/whatsapp_daily.py` uses, `C.CHROME`.)

## Send step (run only after you approve)

Posts the card + caption to each group in `output/wa-daily-groups.tsv`, through the linked
WhatsApp account, using the existing bridge. Test with one group first via `--only`.

```bash
# 1) write the caption to a file (edit the text first)
#    then, per group id you want:
node tools/whatsapp/wab.js send "<group-id>" marketing/order-blocks-card.png /path/to/caption.txt
```

Guardrails to mirror the daily job: post to one group as a test first, then space the rest 20–40s
apart so WhatsApp doesn't see a burst. This is a one-time announcement, not a scheduled slot.

## Email variant (optional)

The same copy can go out by email with `scripts/send_announcement.py` (it already broadcasts to
signed-in users and links the WhatsApp group). That path is also opt-in (`--really`) and marks
`announcement.sent` so it never double-sends.
