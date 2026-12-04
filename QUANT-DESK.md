# Quant Desk: prices and direction counts

Open **Admin → Charts → Quant Desk** as the OneView owner. The endpoint uses OneView's existing Yahoo/yfinance connection; no API key is required for this research implementation. It is not a guaranteed real-time feed, and is not licensed here for redistribution. Do not make this owner-only service or its data public.

SPY and QQQ use completed 5-minute US regular-session closes. ES and NQ use Yahoo's continuous ES=F and NQ=F series, not an exact delivery contract. Futures sessions are grouped from 6 p.m. ET on the preceding day to 5 p.m. ET on the session date, with missing bars excluded; the built-in countdown is indicative and not a holiday calendar. Funds and futures are separate instruments, not interchangeable.

Each outlook counts up, flat (within 0.15% inclusive), or down closes at the end of the same horizon in prior sessions at the same Eastern time. Requires at least 20 complete comparable windows. It excludes the target date, skips windows with missing five-minute bars, and never crosses the session boundary. Percentages are rounded so that they sum to 100.0%. These are empirical frequencies, not calibrated forecasts or entry signals. If bars are stale or a provider refresh fails, the latest-mode estimate is suppressed; date/time replay remains possible from available history.

The downloadable preview contains only historical SPY and QQQ and makes no network requests. The hosted private page has the same layout and polls only its own server. A new build and coordinated release are required to enable hosted use.

Validation: node tests/test_quant_desk.cjs market_update/static/quant-desk.html. The actual owner-only API was also exercised with SPY, QQQ, ES and NQ and an isolated FastAPI client.
