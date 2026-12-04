# Day Trader Zone
In OneView, open Admin → Charts → Day Trader Zone. The new mode keeps Charts' existing owner-only access. It supports 5-minute and 15-minute Yahoo candles during the US regular session; prior-session candles are explicitly historical. No alerts or orders are sent.

## Reading it
- Swing highs and lows need two completed candles on each side. A close beyond a confirmed swing differs from a wick that closes back inside. The plotted swing marker is retrospective, not a signal at that earlier candle.
- Opening range uses the first 15 minutes. VWAP is estimated from candle typical prices and cumulative volume; it is withheld when the opening candle, bars, or volume are missing. Relative volume compares matching elapsed-session bars from at least three prior sessions with coverage.
- The next-hour map uses nearby swing and session levels; the four-hour map uses prior-session and opening-range levels. Triggers, next reference levels and invalidations are conditional, not price forecasts. They are only applicable within regular trading hours.
- The ten checks implement a data-driven scorecard and clearly label missing inputs. No simulated agent votes, statistical edge, odds, or expected ranges are represented as verified. Futures, FX, crypto, dedicated tape, derivatives and live events are not part of this version.

## Verification
From project root:
```sh
python3 -m unittest discover -s tests -p test_day_trader_zone.py
node --check market_update/static/app.js
node tests/test_day_trader_zone.cjs market_update/static/app.js
```
The API was also checked with an isolated test client for denied unauthenticated access, invalid timeframe, an unsupported ticker and actual Yahoo SPY 5m and QQQ 15m candles. The browser preview exercised the Charts mode, ticker, timeframe and expandable scenario/scorecard panels.

## Release
Deploy the backend and matching frontend together. The public GitHub Pages build and the separately running OneView API need the same feature revision. Keep unrelated local modifications out of the release. Verify the signed-in Charts screen and production health after deploy; revert the feature commit and redeploy both sides if needed.
