"""Tests for the Crypto Flux analysis engine (market_update/flux_intel.py). Pure functions only; no network.

Run:  .venv/bin/python -m unittest tests.test_flux tests.test_flux_intel
"""
import json
import random
import tempfile
import unittest
from pathlib import Path

from market_update import flux_intel as I


def bar(i, o, h, l, c, v=100.0, step=300):
    return {"t": i * step, "o": o, "h": h, "l": l, "c": c, "v": v}


def flat(n=30):
    return [bar(i, 100, 100.5, 99.5, 100) for i in range(n)]


class Aggressor(unittest.TestCase):
    """Each exchange reports the side differently. Getting this wrong would flip buying and selling."""

    def test_coinbase_side_is_the_maker_so_taker_is_opposite(self):
        m = {"type": "match", "product_id": "BTC-USD", "side": "buy", "price": "100", "size": "2", "time": "2026-12-21T05:00:00.123456789Z"}
        base, ts, side, price, qty = I.parse_coinbase(m)
        self.assertEqual((base, side, price, qty), ("BTC", -1, 100.0, 2.0))      # maker bought -> the aggressor sold
        self.assertEqual(I.parse_coinbase({**m, "side": "sell"})[2], 1)
        self.assertIsNone(I.parse_coinbase({"type": "subscriptions"}))

    def test_binance_m_true_means_aggressor_sold(self):
        d = {"e": "aggTrade", "s": "ETHUSDT", "p": "10", "q": "3", "T": 1_000_000, "m": True}
        self.assertEqual(I.parse_binance(d), ("ETH", 1000.0, -1, 10.0, 3.0))
        self.assertEqual(I.parse_binance({**d, "m": False})[2], 1)

    def test_okx_and_bybit_report_the_taker_side(self):
        self.assertEqual(I.parse_okx({"instId": "SOL-USDT", "ts": "2000", "side": "sell", "px": "5", "sz": "1"}), ("SOL", 2.0, -1, 5.0, 1.0))
        self.assertEqual(I.parse_bybit_trade({"s": "XRPUSDT", "T": 3000, "S": "Buy", "p": "0.5", "v": "10"}), ("XRP", 3.0, 1, 0.5, 10.0))


class FlowMinutes(unittest.TestCase):
    def test_sums_only_minutes_inside_the_window(self):
        now = 100 * 60 + 30
        mins = {100: [10.0, 5.0], 99: [1.0, 1.0], 41: [7.0, 0.0], 40: [1000.0, 0.0]}      # minute 40 is older than 1h
        f = I.flow_minutes(mins, now, 3600, covered_from=0.0)
        self.assertEqual((f["buy"], f["sell"], f["delta"]), (18.0, 6.0, 12.0))
        self.assertTrue(f["complete"])

    def test_partial_coverage_is_flagged_and_not_usable(self):
        now = 100 * 60
        f = I.flow_minutes({100: [10.0, 0.0]}, now, 3600, covered_from=now - 600)
        self.assertFalse(f["complete"])
        self.assertEqual(f["coverage_s"], 600.0)
        self.assertFalse(I.usable(f, 3600))               # under half the window: not evidence
        self.assertTrue(I.usable(f, 900))

    def test_no_trades_gives_no_pressure_rather_than_zero(self):
        f = I.flow_minutes({}, 6000.0, 300, covered_from=0.0)
        self.assertIsNone(f["pressure"])
        self.assertFalse(I.usable(f, 300))


class Book(unittest.TestCase):
    def setUp(self):
        self.bids = [[100 - 0.1 * i, 1.0, 60] for i in range(1, 21)]
        self.asks = [[100 + 0.1 * i, 1.0, 60] for i in range(1, 21)]

    def test_imbalance_is_bid_minus_ask_over_total(self):
        bids = [[p, 3.0, a] for p, _, a in self.bids]
        m = I.book_metrics(bids, self.asks)
        b = m["bands"]["0.01"]
        self.assertAlmostEqual(b["imbalance"], 0.5, places=2)        # 3:1 -> (3-1)/(3+1)
        self.assertTrue(b["full"])
        self.assertIsNone(I.book_metrics([], self.asks))

    def test_band_is_marked_partial_when_the_book_does_not_reach_it(self):
        m = I.book_metrics(self.bids[:3], self.asks[:3])
        self.assertFalse(m["bands"]["0.01"]["full"])

    def test_wall_needs_size_and_age(self):
        lv = [list(x) for x in self.bids]
        lv[4][1] = 9.0                                   # 9x the median, old enough
        lv[7][1] = 9.0
        lv[7][2] = 2                                     # big but only just appeared
        w = I.walls(lv, mult=4, min_age=10)
        self.assertEqual([round(x["price"], 1) for x in w], [99.5])
        self.assertEqual(w[0]["x_median"], 9.0)
        self.assertEqual(I.walls(lv[:5]), [])            # too few levels to call anything typical

    def test_wording_never_prints_absurd_multiples(self):
        self.assertEqual(I.xtimes(4988.7), "over 100 times")
        self.assertEqual(I.xtimes(58.4), "58 times")
        self.assertEqual(I.xtimes(4.25), "4.2 times")

    def test_iceberg_needs_repeated_trades_far_beyond_what_is_shown(self):
        now = 1000.0
        trades = [(now - 10 - i, -1, 100.0, 99.9, 1.0) for i in range(6)]      # 6 sells hit the best bid: 6x its shown size
        out = I.icebergs(trades, self.bids, self.asks, now)
        self.assertEqual(len(out), 1)
        self.assertEqual((out[0]["side"], out[0]["price"], out[0]["trades"], out[0]["x_shown"]), ("bid", 99.9, 6, 6.0))
        self.assertEqual(I.icebergs(trades[:3], self.bids, self.asks, now), [])         # too few trades
        self.assertEqual(I.icebergs([(now - 900, -1, 100.0, 99.9, 1.0)] * 6, self.bids, self.asks, now), [])   # too old


class Absorption(unittest.TestCase):
    F = {"buy": 20.0, "sell": 80.0, "pressure": 0.6, "coverage_s": 300.0}

    def test_heavy_selling_that_fails_to_move_price(self):
        a = I.absorption(self.F, 300, 100.0, 100.01, 99.9, 100.2)
        self.assertEqual((a["who"], a["share"], a["usd"]), ("buyers", 0.8, 80.0))

    def test_not_flagged_when_price_did_fall_or_window_is_thin(self):
        self.assertIsNone(I.absorption(self.F, 300, 100.0, 99.0, 99.0, 100.0))
        self.assertIsNone(I.absorption({**self.F, "coverage_s": 60.0}, 300, 100.0, 100.0, 99.9, 100.1))
        self.assertIsNone(I.absorption({"buy": 50.0, "sell": 50.0, "pressure": 0.0, "coverage_s": 300.0}, 300, 100.0, 100.0, 99.9, 100.1))


class Structure(unittest.TestCase):
    def series(self):
        c = flat(30)
        c[10] = bar(10, 100, 103, 99.6, 100)             # swing high 103
        c[15] = bar(15, 100, 100.4, 97, 100)             # swing low 97
        return c

    def test_swings_and_unbroken_swings(self):
        c = self.series()
        hi, lo = I.swing_points(c)
        self.assertIn((10, 103), hi)
        self.assertIn((15, 97), lo)
        c[20] = bar(20, 100, 104, 100, 103.5)            # a close above 103 breaks it
        c[21] = bar(21, 103.5, 103.6, 99.8, 100)
        uh, _ = I.unbroken_swings(c)
        self.assertNotIn(103, [p for _, p in uh])

    def test_sweep_is_a_poke_beyond_the_level_that_closes_back_inside(self):
        c = self.series()
        c[25] = bar(25, 100, 103.4, 99.8, 100.2)         # wick above 103, close back below
        s = I.sweeps(c)
        self.assertEqual([(x["side"], x["level"], x["extreme"]) for x in s if x["side"] == "high"], [("high", 103, 103.4)])
        c[25] = bar(25, 100, 103.4, 99.8, 103.2)         # closes above: a break, not a sweep
        self.assertEqual([x for x in I.sweeps(c) if x["side"] == "high"], [])

    def test_vwap_needs_six_bars_today_and_weights_by_volume(self):
        day = 86400 * 20000
        c = [{"t": day + i * 300, "o": 10, "h": 10, "l": 10, "c": 10, "v": 1.0} for i in range(5)]
        self.assertIsNone(I.session_vwap(c, day + 3000))
        c.append({"t": day + 1500, "o": 20, "h": 20, "l": 20, "c": 20, "v": 5.0})
        self.assertAlmostEqual(I.session_vwap(c, day + 3000), 15.0)

    def test_volume_profile_finds_the_busiest_price(self):
        c = flat(30)
        for i in range(10, 20):
            c[i] = bar(i, 110, 110.5, 109.5, 110, v=1000.0)
        vp = I.volume_profile(c)
        self.assertLessEqual(abs(vp["poc"] - 110), 1.5 * vp["bin"])          # right to within the bin size

    def test_exhaustion_is_heavy_volume_with_a_rejection_after_a_run(self):
        c = flat(30)
        for i in (26, 27, 28):
            c[i] = bar(i, 100, 101, 99.9, 100.8)
        c[29] = bar(29, 100.8, 104, 100.6, 101.0, v=400.0)          # 4x volume, closes near its low
        e = I.exhaustion(c)
        self.assertEqual((e["side"], e["price"], e["volume_multiple"]), ("buyers", 104, 4.0))
        c[29] = bar(29, 100.8, 104, 100.6, 103.8, v=400.0)          # closes near its high: no rejection
        self.assertIsNone(I.exhaustion(c))


class Levels(unittest.TestCase):
    def test_nearby_candidates_merge_and_agreement_scores_higher(self):
        cands = [{"price": 100.0, "w": 2, "src": "swing low", "basis": "estimate"}, {"price": 100.2, "w": 1, "src": "buy wall", "basis": "resting"},
                 {"price": 105.0, "w": 1, "src": "swing high", "basis": "estimate"}]
        out = I.cluster_levels(cands, tol=0.5)
        self.assertEqual(len(out), 2)
        self.assertAlmostEqual(out[0]["price"], (100.0 * 2 + 100.2) / 3)
        self.assertEqual((out[0]["score"], out[0]["src"], out[0]["basis"]), (3, ["swing low", "buy wall"], ["estimate", "resting"]))

    def test_split_orders_nearest_first_and_keeps_levels_at_price_apart(self):
        lv = [{"price": p} for p in (90, 95, 99.95, 104, 110)]
        sup, res, at = I.split_levels(lv, 100.0, gap=0.1)
        self.assertEqual([l["price"] for l in sup], [95, 90])
        self.assertEqual([l["price"] for l in res], [104, 110])
        self.assertEqual([l["price"] for l in at], [99.95])


def votes(*v):
    return [{"k": f"s{i}", "name": f"Signal {i}", "vote": x} for i, x in enumerate(v)]


class Assess(unittest.TestCase):
    def test_fewer_than_three_signals_is_not_enough_data(self):
        a = I.assess(votes(1, 1, None, None, None))
        self.assertEqual((a["label"], a["setup"], a["missing"]), ("Not enough data", False, 3))

    def test_conflicting_signals_give_no_setup(self):
        a = I.assess(votes(1, 1, -1, -1, 0))
        self.assertEqual((a["label"], a["sign"], a["setup"], a["strength"]), ("Mixed", 0, False, "None"))

    def test_clear_agreement_is_directional_and_graded_in_words(self):
        a = I.assess(votes(1, 1, 1, 1, 0))
        self.assertEqual((a["label"], a["sign"], a["strength"], a["tone"]), ("Bullish", 1, "Strong", "buy"))
        b = I.assess(votes(-1, -1, 0, 0))
        self.assertEqual((b["label"], b["sign"], b["strength"]), ("Moderately bearish", -1, "Moderate"))

    def test_no_confidence_percentage_is_ever_returned(self):
        a = I.assess(votes(1, 1, 1, 0, -1))
        self.assertFalse(any("conf" in k or "prob" in k or "pct" in k for k in a))


def reading(sign, target, inval, label=None, src="swing low", vote=None):
    return {"key": "short", "atr": 1.0, "verdict": {"sign": sign, "label": label or {1: "Bullish", -1: "Bearish", 0: "Mixed"}[sign], "strength": "Moderate"},
            "table": {"target": {"price": target, "src": [src]} if target is not None else None, "invalidation": inval},
            "signals": [{"k": "trend", "name": "Trend", "vote": sign if vote is None else vote}]}


class Targets(unittest.TestCase):
    def test_first_reading_then_reached(self):
        log = I.TargetLog()
        r = log.update("BTC/USD", reading(1, 105.0, 98.0), 100.0, now=1000.0)
        self.assertEqual((r["status"], r["reason"]), ("open", "First reading since tracking began."))
        log.evaluate("BTC/USD", 103.0, 1100.0)
        self.assertEqual(log.rows[0]["status"], "open")
        log.evaluate("BTC/USD", 105.2, 1200.0)
        self.assertEqual((log.rows[0]["status"], log.rows[0]["closed_price"]), ("reached", 105.2))

    def test_invalidated_and_expired(self):
        log = I.TargetLog()
        log.update("BTC/USD", reading(-1, 95.0, 102.0), 100.0, now=1000.0)
        log.evaluate("BTC/USD", 102.5, 1100.0)
        self.assertEqual(log.rows[0]["status"], "invalidated")
        log.update("ETH/USD", reading(1, 105.0, 98.0), 100.0, now=1000.0)
        log.evaluate("ETH/USD", 100.0, 1000.0 + I.HORIZONS["short"]["expire"] + 1)
        self.assertEqual(log.rows[1]["status"], "expired")

    def test_unchanged_reading_is_not_logged_again_and_changes_carry_a_reason(self):
        log = I.TargetLog()
        log.update("BTC/USD", reading(1, 105.0, 98.0), 100.0, now=1000.0)
        self.assertIsNone(log.update("BTC/USD", reading(1, 105.1, 98.0), 100.0, now=2000.0))            # same direction, target barely moved
        self.assertIsNone(log.update("BTC/USD", reading(-1, 95.0, 102.0), 100.0, now=1100.0))           # inside the minimum gap
        moved = log.update("BTC/USD", reading(1, 108.0, 98.0, src="4-hour high"), 100.0, now=2000.0)
        self.assertIn("moved from $105", moved["reason"])
        self.assertIn("4-hour high", moved["reason"])
        flip = log.update("BTC/USD", reading(-1, 95.0, 102.0), 100.0, now=3000.0)
        self.assertIn("Direction changed from Bullish to Bearish", flip["reason"])
        self.assertIn("Trend", flip["reason"])
        self.assertEqual(len(log.rows), 3)                                                              # earlier readings stay on record

    def test_no_setup_is_recorded_without_a_target_and_never_scored(self):
        log = I.TargetLog()
        r = log.update("BTC/USD", reading(0, None, None), 100.0, now=1000.0)
        self.assertEqual((r["status"], r["target"]), ("no setup", None))
        log.evaluate("BTC/USD", 500.0, 2000.0)
        self.assertEqual(log.rows[0]["status"], "no setup")
        self.assertIsNone(I.TargetLog().update("BTC/USD", reading(0, None, None, label="Not enough data"), 100.0, now=1.0))

    def test_history_survives_a_restart(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "sub" / "targets.json"
            log = I.TargetLog(p)
            log.update("BTC/USD", reading(1, 105.0, 98.0), 100.0, now=1000.0)
            log.evaluate("BTC/USD", 106.0, 1100.0)
            log.save(now=5000.0)
            self.assertEqual(json.loads(p.read_text())[0]["status"], "reached")
            again = I.TargetLog(p).view("BTC/USD")
            self.assertEqual(again["stats"]["short"]["reached"], 1)
            self.assertNotIn("votes", again["rows"][0])


class Backtest(unittest.TestCase):
    def walk(self, seed=7, n=400):
        rnd, p, out = random.Random(seed), 100.0, []
        for i in range(n):
            o = p
            p = max(1.0, p + rnd.uniform(-1, 1) + 0.6 * (1 if (i // 40) % 2 == 0 else -1) * 0.3)
            out.append(bar(i, o, max(o, p) + rnd.random() * 0.4, min(o, p) - rnd.random() * 0.4, p, 100 + rnd.random() * 50))
        return out

    def test_same_candles_always_give_the_same_counts_and_they_add_up(self):
        c = self.walk()
        a, b = I.backtest_structure(c), I.backtest_structure(c)
        self.assertEqual(a, b)
        self.assertEqual(a["reached"] + a["invalidated"] + a["neither"], a["n"])
        self.assertGreater(a["n"], 0)

    def test_too_little_history_gives_nothing_rather_than_a_guess(self):
        self.assertEqual(I.backtest_structure(flat(40))["n"], 0)


class News(unittest.TestCase):
    def test_impact_is_a_label_for_the_kind_of_news(self):
        self.assertEqual(I.news_impact("Fed announces rate decision after FOMC meeting", ["macro"], "Federal Reserve")["impact"], "High")
        self.assertEqual(I.news_impact("Exchange hacked, $40M stolen", [], "CoinDesk")["impact"], "High")
        self.assertEqual(I.news_impact("SEC names new commissioner", ["regulation"], "SEC")["impact"], "Medium")
        self.assertEqual(I.news_impact("Five charts to watch this week", [], "Cointelegraph")["impact"], "Low")


if __name__ == "__main__":
    unittest.main()
