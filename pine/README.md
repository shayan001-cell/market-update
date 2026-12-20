# OneView TradingView toolkit (Pine Script v6)

## Start here: OneView Clean (`oneview_clean.pine`)
One indicator that does all the work in the background and keeps the chart clean: only BUY / SELL labels, a few trade marks and a side table in plain words.

- **BUY 4/5 or SELL 3/5**: the trend just turned and at least 3 of 5 checks agree. The five checks are:
  - the bigger trend (4-hour by default)
  - market structure
  - momentum
  - buyers versus sellers (order flow)
  - whether price is cheap or expensive in its range.
- **BUY? / SELL?** (faded): a signal is forming on the live candle. Wait for the candle to close; if the signal holds, it becomes a real one. Confirmed signals never repaint.
- **T1 ✓**: first target reached. The stop moves to your entry, so the trade can no longer lose.
- **T2 ✓ done**: second target reached, the trade is finished.
- **EXIT**: the trend turned against the trade, so get out.
- **STOP**: the stop was hit.
- **The line**: shows only while you are in a trade. It is where to get out.
- **The table**, top row first:
  - "What to do" (WAIT / BUY forming / HOLD / EXIT)
  - the trade: price in, stop, targets, profit or loss so far
  - the market, the trend on 15m / 1H / 4H / Daily and the five checks (✓/✗)
  - the nearest ceiling and floor, and whether price is cheap or expensive.
  - Choose "Compact" in the settings for the short version.

The four scripts below are the full toolkits, for when you want to see everything.

Four original indicators that cover the same ground as the LuxAlgo toolkits. They are written from scratch with public methods, not copied. They all compile on TradingView with no errors or warnings. Information only, not financial advice.

| File | Where it draws | What it covers |
|---|---|---|
| `oneview_signals_overlays.pine` | On the price chart | Presets, Normal and Strong confirmation signals, Normal and Strong contrarian signals, "x" exits, smart trail, reversal zones, trend catcher, trend tracer, Neo cloud, trend-strength candles, TP1–3 and SL levels, a dashboard (trend, strength, volatility, 15m/1H/4H/D trend, squeeze, volume sentiment, last signal) and webhook alerts |
| `oneview_price_action.pine` | On the price chart | Internal and swing structure (BOS / CHoCH, HH/HL/LH/LL), order blocks and breaker blocks, fair value gaps, equal highs/lows, liquidity sweeps, premium/discount zones, previous day/week/month highs and lows, a volume profile with POC and value area |
| `oneview_oscillator_matrix.pine` | In a panel below the chart | HyperWave momentum with a signal line, money flow with overflow marks, a confluence meter (−4 to +4), reversal dots, divergences, a read-out table |
| `oneview_order_flow.pine` | In a panel, with marks on the price chart | Delta per bar or cumulative delta candles, absorption, imbalance bars, delta divergence, stacked imbalances, each bar's POC, a footprint grid (sell x buy per price) |

## Add one to TradingView
1. Open a chart and click **Pine Editor** at the bottom.
2. Delete what is in the editor and paste the whole file.
3. Click **Save**, name it, then click **Add to chart**.
4. Open the indicator's settings (the gear icon) to choose a preset and switch features on or off.

## How the signals are built
- **Confirmation signals:** a buy or sell appears when an ATR trend line flips direction. It is **Strong (+)** when trend strength (ADX) is above 20, price is on the right side of its 200 EMA, and the higher timeframe (4H by default) agrees. The Sensitivity setting runs from 1 to 10; higher gives more and earlier signals.
- **Contrarian signals:** RSI turns back from above 70 or below 30 while price is outside the outer reversal band. They are **Strong** when price reached the second band or RSI went past 80 or below 20.
- **Exits (x):**
  - For trend trades: price closes through the smart trail, or RSI falls back from an extreme.
  - For contrarian trades: price returns to the middle of the bands.
- **Repainting:** by default signals only print when the bar closes, so they don't repaint.

## Alerts and webhooks
Each script has named alerts, for example "Strong buy" and "Swing CHoCH up". For a bot, create one alert on Signals & Overlays or Price Action and choose **Any alert() function call**. Paste your webhook URL in the Notifications tab. The alert sends JSON like this:

```json
{"source":"OneView","ticker":"NVDA","exchange":"NASDAQ","tf":"15","signal":"strong_buy","price":187.4,"sl":184.9}
```

Webhooks need a paid TradingView plan.

## Order flow: be clear about the data
- **Intrabar estimate** (the default, any plan): each 1-minute (or 5-minute) bar inside your candle counts as buying or selling by its direction. This is an estimate of aggressive buying and selling, not real bid/ask data.
- **TradingView footprint** (Premium or Ultimate plan): uses TradingView's own traded volume at each price, split into buy and sell (`request.footprint`). This mode turns on the per-bar POC, stacked imbalances and the footprint grid. On a plan or symbol without footprint data the table says so.
- Live CME futures data comes from a TradingView market-data subscription, not from a script.
