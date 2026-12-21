# OneView Crypto

Real-time order flow intelligence as a view of OneView: the live order book, trade flow across five exchanges, a liquidity heatmap, plain-English readings with levels to watch, money-flow threads, whales, liquidations, open interest and news. It uses free public feeds only. No paid plan, API key, exchange account or wallet.

It was first built under the working name Crypto Flux, which is why the code files and the route are still called `flux`.

## Start it

Inside OneView (sign-in required), restart the server and choose **Crypto** in the menu. The page loads inside the app, under the OneView header and menu, in OneView's colours and type. The same page also answers on its own at `/crypto-flux`.

```bash
launchctl kickstart -k gui/$(id -u)/com.oneview.server
```

On its own, for development, with no sign-in, on this machine only (http://127.0.0.1:8771/crypto-flux):

```bash
.venv/bin/python -m market_update.flux
```

Tests (fixed fixtures, no network):

```bash
.venv/bin/python -m unittest tests.test_flux tests.test_flux_intel
```

Settings: `FLUX_PORT` changes the development port. `MU_FLUX_BYBIT=0` switches derivatives off. `MU_FLUX_VENUES=0` switches off the Coinbase, Binance and OKX trade feeds. Each panel then says why it is empty.

## What the page shows as pictures

The page leads with graphics and keeps the wording behind a tap:

- **Money flow** is drawn like the Order Blocks flow: every exchange's trading in every coin runs as a rippling line into one flow hub, and from the hub a green stream (buying) and a red stream (selling) run into each coin. Line weight, glow and the number of moving dots follow the USD traded. The hub's ring is the spot buy and sell split. Futures lines are dotted and are left out of the ring and of the streams into the coins. A drawn key sits under it; the full explanation opens from "How to read this".
- **Live intelligence** opens with a dial (how many signals lean up or down), a buyers-versus-sellers bar and a price ladder of the levels to watch. Where each level comes from is one tap away.
- **What should you watch** has a bar showing where price sits between support and resistance, and the ten questions are icon tiles that open on tap.
- Exchanges and news sources carry their site icon, loaded from Google's public icon service with the first letter as the fallback. That request tells Google which exchange or news site icon was asked for, nothing about the member.

## The promo video

`marketing/video/crypto/` holds the one-minute promo: `build.sh` runs the narration (macOS voice), the score and mix, the frame capture of the real page inside the OneView shell, and the encode. `whatsapp-caption.txt` is the text to post with it.

## Files

| File | What it is |
| --- | --- |
| `market_update/flux.py` | One shared feed hub for all viewers, the base calculations, and the page and WebSocket routes |
| `market_update/flux_intel.py` | The analysis engine: signals, levels, scenarios, the written explanation, target history, candle replay |
| `market_update/static/crypto-flux.html` | The page (plain JavaScript, no build step) |
| `tests/test_flux.py`, `tests/test_flux_intel.py`, `tests/fixtures_flux_book.json` | 51 tests; the book fixture is a real Kraken snapshot with Kraken's own checksum |
| `data/flux_targets.json` | The log of past readings and how they turned out (git-ignored; delete it to start the record again) |

The feeds start when the first viewer connects. Browsers talk only to the OneView server, never to the exchanges.

## Data sources

| Source | Used for | How fresh |
| --- | --- | --- |
| Kraken spot WebSocket v2: trade, book (500 levels), ticker, instrument | Prices, order book, trade flow, live candles, the heatmap | Live |
| Kraken REST OHLC | Candle history, up to 720 bars per timeframe | On request, one call a second at most |
| Coinbase Exchange WebSocket `matches` (USD) | Trade flow by aggressor side | Live |
| Binance spot WebSocket `aggTrade` (USDT) | Trade flow by aggressor side | Live |
| OKX public WebSocket `trades` (USDT) | Trade flow by aggressor side | Live |
| Bybit linear WebSocket: tickers, publicTrade, allLiquidation | Futures flow, open interest, funding, liquidations | Live; optional |
| CoinGecko `/coins/markets`, `/coins/categories` | The top five by market value (stablecoins left out), coin names, sector changes | Every 5 minutes |
| DefiLlama stablecoin charts | Total stablecoin supply and its 1-day and 7-day change | Every 30 minutes; the figure itself is daily |
| RSS: Federal Reserve, SEC, CoinDesk, Cointelegraph | Headlines and links only, never article text | Every 3 minutes with conditional requests |

Charts are TradingView Lightweight Charts (Apache 2.0) and the page carries the attribution link. The footer credits CoinGecko and DefiLlama. Coin logos come from the open-source `cryptocurrency-icons` set; a coin without one shows its first letter.

## Three kinds of evidence

Every figure is labelled as one of these and they are never blended:

- **● Executed trades.** Things that happened. Flow, cumulative delta, whale trades, liquidations.
- **○ Resting orders.** Orders waiting in Kraken's book. They can be cancelled at any moment. A wall that leaves is reported as "traded through" or "cancelled or moved"; the feed cannot tell those last two apart.
- **◇ Estimates.** A fixed rule applied to the above: absorption, exhaustion, hidden size, sweeps, stop areas, order blocks, accumulation and distribution. The rule is shown beside each one.

Spot and futures are separate markets and are never added together. USD and USDT venues are shown side by side, each labelled.

## How the numbers are made

- **Aggressor side.** Kraken, OKX and Bybit report the taker's side. Coinbase reports the maker's side, so it is flipped. Binance's `m` flag means the buyer was the maker, so the aggressor sold. All four are covered by tests.
- **Trade flow.** Delta is buys minus sells in USD. Pressure is (sells − buys) ÷ (sells + buys). Windows up to an hour use individual trades; 4 hours and 24 hours use one-minute totals. A window counts only what was received since the server connected, and says how much of itself is filled.
- **Order book.** Kraken's CRC32 checksum is verified on every update. Imbalance is (bids − asks) ÷ (bids + asks) in USD within a stated distance of price. A wall is a level at least N times the typical size on its side that has stayed M seconds.
- **Heatmap.** A snapshot of the book is stored every 15 seconds in price steps of about 0.05%, for about two hours. Only stored snapshots are drawn. Nothing is filled in for the time before the server started.
- **Signals.** For each view (short-term on 5-minute candles, intraday on 1-hour, swing on 4-hour) each signal votes up, down or neutral: aggressive trades over two windows, resting-order imbalance, trend against the 20 and 50-bar averages, the pattern of highs and lows, price against today's average price, agreement across the other exchanges, and futures positions against price. A signal with too little data does not vote.
- **Direction.** Fewer than three voting signals reads "Not enough data". A net lean under a third reads "Mixed" and no target is given. Strength is a word (Weak, Moderate, Strong) from how many signals agree. There is no confidence percentage anywhere.
- **Levels.** Candidates are earlier highs and lows price has not closed beyond, higher-timeframe ones, order-block edges, book walls, today's average price, the busiest traded price and the 24-hour high and low. Candidates close together are merged, and the page shows what each level is made of. The target is the nearest level in the direction of the lean; invalidation is the nearest opposite level plus a quarter of a typical bar. With no nearby level a typical-range projection is used and labelled as such.
- **Explanation.** The "What is happening right now?" text, the ten questions and the three scenarios are assembled from those measurements every few seconds. No language model writes them.
- **Track record.** When a reading changes direction, or its target moves by more than half a typical bar, a new line is logged with the reason. Open readings are later marked reached, invalidated or expired (after 2 hours, 1 day or 7 days) from live prices. That count is the only accuracy figure shown.
- **Candle replay.** The part of the method candles can reproduce (trend plus nearest earlier highs and lows) is replayed over the available history and shown as reached / invalidated / neither. Order-flow and book signals cannot be replayed, because free history for them does not exist.
- **Estimated order blocks.** Unchanged: the last opposite candle before a close beyond a confirmed swing with a body and volume of at least 1.5 times average. Fresh, retested or invalidated.
- **Derivatives.** Bybit `S = "Buy"` on a liquidation means a long was closed. USD is size × bankruptcy price, so it is an estimate.
- **Sector rotation.** CoinGecko's 24-hour change in each sector's market value. It is a price change, not a measured flow, and a sector's membership can change overnight, which occasionally produces an extreme figure.
- **News.** Tagged by keyword and given a potential-impact label from the kind of event (rate decisions, inflation and jobs data, hacks, ETF rulings and bans are High). Price change after 5 minutes, 15 minutes and 1 hour, and Kraken net flow 15 minutes before and after, appear once that time has passed. They show timing, not cause.

## Trading pressure is not capital flow

Every trade has a buyer and a seller, so "buying pressure" means buyers were the more urgent side. It does not mean money entered crypto. The closest free measure of new money is stablecoin supply, shown separately and updated daily. Exchange wallet inflows and outflows, ETF flows and on-chain transfers are not included: no free, verifiable live source was found for them.

## Free-tier limits

- Trade history from before the server connected is not available, so flow windows, cumulative delta, the heatmap and whale lists all start at connection time. The 4-hour and 24-hour windows take that long to fill.
- Kraken REST returns at most 720 candles per timeframe.
- Only Kraken's book is held. Other exchanges contribute trades, not depth.
- Cancelled orders are not reported as such by any free feed; a level leaving the book is the only evidence.
- Hidden orders, who is trading and why are never visible.
- Tracked markets: BTC, ETH, SOL, XRP, DOGE, ADA, LINK, AVAX, LTC, DOT, BCH, SUI, BNB, TRX against USD on Kraken. A coin in CoinGecko's top five with no Kraken USD book is skipped for the next one.
- CoinGecko's keyless tier and CoinDesk's feed rate-limit by IP. When one refuses, the data-sources panel shows it as down and the page carries on.

## What was checked (21 December 2026)

Verified live against the development server, in a headless browser at 1920, 1440, 1024, 820, 390 and 360 pixels wide:

- All 13 sources reporting; Kraken about 50 to 70 ms behind, book checksum verified
- Top-five strip, market search (Ctrl/Cmd+K), switching coin from the strip, the thread board and the tables
- Order book ladder, imbalance bar, wall flags, sweeps, stop areas, walls that left
- Chart: six candle sizes, heatmap, levels, order blocks, walls, VWAP, EMA, news markers, cumulative delta
- Intelligence table for all three views, signal explanations, story, scenarios, ten questions
- Thread board: 25 threads, moving dots, hover detail, six time windows
- Movers, sector rotation, stablecoin supply, news filters and price reaction, whale list and size filter, open interest table, order-block table, track record and candle replay
- Saved choices after reload, data-sources panel (the page is dark only, like the rest of OneView)
- No sideways scrolling and no text under 12 px at any size; no script errors
- Choosing Crypto in the menu shows the page inside the app at 1440, 820 and 390 pixels wide: the app's header, menu and phone tab bar stay, the page fills the rest, and a background refresh of the app does not reload it
- The OneView server serves the page and refuses a socket that is not signed in
- 51 unit tests pass

Seen only in part:

- CoinDesk answered 429 (too many requests) after repeated restarts during testing; it worked on a clean start
- The 1-hour, 4-hour and 24-hour windows were still filling; accumulation, distribution and absorption notes need a full hour

Not checked:

- The signed-in path in a real browser, and any real phone
- A liquidation row, an exhaustion flag and a hidden-size flag: none occurred during the run (each is covered by a unit test)
- A reading being marked reached or invalidated live (covered by unit tests)
- Reconnect after a real outage, the full-screen button, order-block alerts on a live event
- Runs longer than a few minutes

## Before showing this to members

Not yet confirmed, and needed first: each exchange's current API terms and whether they allow showing derived market data to members; regional access (Binance and Bybit refuse some countries, including the United States, so a server located there may lose those feeds); CoinGecko's attribution and rate terms for the keyless tier; and each news publisher's RSS terms. The page gives information and levels to watch. It does not give personal trading advice and says so.
