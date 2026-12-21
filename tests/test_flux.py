import unittest
from decimal import Decimal

from market_update import flux as F


def bar(t, o, h, l, c, v=100.0):
    return {"t": t * 900, "o": o, "h": h, "l": l, "c": c, "v": v}


def base_series():
    """25 quiet bars around 100 with a clear swing high at bar 20 (high 102) and a swing low at bar 16 (low 98)."""
    rows = [bar(i, 100, 100.5, 99.5, 100) for i in range(25)]
    rows[16] = bar(16, 100, 100.5, 98, 99.8)
    rows[20] = bar(20, 100, 102, 99.6, 100.2)
    rows[24] = bar(24, 100.4, 100.6, 99.7, 99.9)          # the last bearish candle before the break
    return rows


class Flow(unittest.TestCase):
    def test_two_million_bought_five_million_sold(self):
        trades = [(1000.0, 1, 2_000_000.0), (1001.0, -1, 5_000_000.0)]
        w = F.flow_window(trades, 1010.0, 60, 900.0)
        self.assertEqual(w["delta"], -3_000_000.0)
        self.assertAlmostEqual(w["pressure"] * 100, 42.86, places=2)
        self.assertEqual(w["sell_excess"], 3_000_000.0)
        self.assertTrue(w["complete"])

    def test_no_trades_is_insufficient_not_zero(self):
        w = F.flow_window([], 1010.0, 60, 900.0)
        self.assertIsNone(w["pressure"])

    def test_missing_history_is_reported_as_coverage(self):
        w = F.flow_window([(1000.0, 1, 10.0)], 1010.0, 3600, 995.0)      # we only hold 15 seconds of the hour
        self.assertEqual(w["coverage_s"], 15.0)
        self.assertFalse(w["complete"])
        self.assertEqual(F.flow_window([], 1010.0, 60, None)["coverage_s"], 0.0)

    def test_trades_outside_the_window_are_left_out(self):
        w = F.flow_window([(900.0, -1, 99.0), (1005.0, 1, 1.0)], 1010.0, 60, 0.0)
        self.assertEqual((w["buy"], w["sell"], w["n"]), (1.0, 0.0, 1))


class Candles(unittest.TestCase):
    def test_forming_candle_is_not_closed(self):
        rows = [{"t": 0}, {"t": 900}]
        self.assertEqual(len(F.closed_candles(rows, 1799, 15)), 1)
        self.assertEqual(len(F.closed_candles(rows, 1800, 15)), 2)


class OrderBlocks(unittest.TestCase):
    def test_bullish_break_marks_last_bearish_candle(self):
        rows = base_series() + [bar(25, 100, 104.2, 99.9, 104, v=300)]
        z = F.detect_order_blocks(rows, 15)
        self.assertEqual(len(z), 1)
        self.assertEqual((z[0]["side"], z[0]["low"], z[0]["high"], z[0]["status"]), ("bullish", 99.7, 100.6, "fresh"))
        self.assertEqual(z[0]["origin_t"], 24 * 900)
        self.assertEqual(z[0]["confirmed_at"], 26 * 900)            # drawn from the break candle's close, not before
        self.assertGreaterEqual(z[0]["volume_multiple"], 1.5)

    def test_no_zone_without_volume_or_body(self):
        self.assertEqual(F.detect_order_blocks(base_series() + [bar(25, 100, 104.2, 99.9, 104, v=100)], 15), [])
        self.assertEqual(F.detect_order_blocks(base_series() + [bar(25, 101.9, 102.3, 101.8, 102.1, v=300)], 15), [])

    def test_no_lookahead(self):
        rows = base_series() + [bar(25, 100, 104.2, 99.9, 104, v=300), bar(26, 104, 104.5, 103.5, 104.2), bar(27, 104.2, 104.4, 100.3, 103)]
        full = F.detect_order_blocks(rows, 15)
        early = F.detect_order_blocks(rows[:26], 15)
        self.assertEqual({k: early[0][k] for k in ("id", "low", "high", "confirmed_at")}, {k: full[0][k] for k in ("id", "low", "high", "confirmed_at")})
        self.assertEqual(F.detect_order_blocks(rows[:25], 15), [])    # before the break closes there is nothing to show

    def test_retest_then_invalidation(self):
        rows = base_series() + [bar(25, 100, 104.2, 99.9, 104, v=300), bar(26, 104, 104.5, 103.5, 104.2)]
        self.assertEqual(F.detect_order_blocks(rows, 15)[0]["status"], "fresh")
        rows.append(bar(27, 104.2, 104.4, 100.3, 103))                # dips into 99.7-100.6
        z = F.detect_order_blocks(rows, 15)[0]
        self.assertEqual((z["status"], z["retested_at"]), ("retested", 28 * 900))
        rows.append(bar(28, 103, 103.1, 99.0, 99.2))                  # closes below the zone's low
        z = F.detect_order_blocks(rows, 15)[0]
        self.assertEqual((z["status"], z["invalidated_at"]), ("invalidated", 29 * 900))

    def test_invalidation_wins_over_retest_on_the_same_bar(self):
        rows = base_series() + [bar(25, 100, 104.2, 99.9, 104, v=300), bar(26, 104, 104.1, 99.0, 99.1)]
        z = F.detect_order_blocks(rows, 15)[0]
        self.assertEqual(z["status"], "invalidated")
        self.assertIsNone(z["retested_at"])

    def test_bearish_mirror(self):
        rows = base_series()
        rows[24] = bar(24, 99.9, 100.6, 99.7, 100.4)                  # last bullish candle
        rows.append(bar(25, 100, 100.1, 95.8, 96, v=300))             # closes below the swing low at 98
        z = F.detect_order_blocks(rows, 15)
        self.assertEqual([(x["side"], x["low"], x["high"]) for x in z], [("bearish", 99.7, 100.6)])


class Book(unittest.TestCase):
    def test_checksum_matches_a_snapshot_captured_from_kraken(self):
        import json, pathlib
        fx = json.loads((pathlib.Path(__file__).parent / "fixtures_flux_book.json").read_text())      # a real BTC/USD snapshot and Kraken's own checksum
        d = lambda rows: [(Decimal(p), Decimal(q)) for p, q in rows]
        self.assertEqual(F.book_checksum(d(fx["asks"]), d(fx["bids"]), fx["price_precision"], fx["qty_precision"]), fx["checksum"])

    def test_trailing_zeros_come_from_precision(self):
        a = F.book_checksum([(Decimal("0.5"), Decimal("2"))], [], 4, 8)
        b = F.book_checksum([(Decimal("0.5000"), Decimal("2.00000000"))], [], 4, 8)
        self.assertEqual(a, b)


class LiveCandles(unittest.TestCase):
    def test_trades_build_and_roll_the_forming_candle(self):
        h, rows = F.Hub(), [{"t": 900, "o": 10.0, "h": 11.0, "l": 9.0, "c": 10.5, "v": 2.0}]
        h._candle_trade(rows, 15, 1000.0, 12.0, 1.5)
        self.assertEqual(rows[-1], {"t": 900, "o": 10.0, "h": 12.0, "l": 9.0, "c": 12.0, "v": 3.5})
        h._candle_trade(rows, 15, 1800.0, 11.0, 0.25)                 # first trade of the next interval opens a new candle
        self.assertEqual(rows[-1], {"t": 1800, "o": 11.0, "h": 11.0, "l": 11.0, "c": 11.0, "v": 0.25})
        self.assertEqual(len(F.closed_candles(rows, 1801, 15)), 1)    # the new one is still forming

    def test_duplicate_trades_after_a_reconnect_are_counted_once(self):
        import datetime as dt
        h, now = F.Hub(), dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
        t = lambda i, side, px: {"symbol": "BTC/USD", "side": side, "price": px, "qty": 1.0, "trade_id": i, "timestamp": now}
        h._on_trades([t(1, "buy", 100.0), t(2, "sell", 100.0)], True)
        h._on_trades([t(2, "sell", 100.0), t(3, "sell", 100.0)], True)     # the snapshot after a reconnect overlaps
        st = h.pairs["BTC/USD"]
        self.assertEqual([x[5] for x in st.trades], [1, 2, 3])
        self.assertEqual(st.gaps, 0)
        h._on_trades([t(9, "buy", 100.0)], True)                           # ids 4 to 8 were missed
        self.assertEqual(st.gaps, 1)
        self.assertEqual([x[5] for x in st.trades], [9])                   # earlier coverage is dropped, not padded with zeros


class News(unittest.TestCase):
    def test_tags_and_reason(self):
        t = F.tag_news("SEC sues exchange over unregistered Bitcoin ETF product", "", "CoinDesk")
        self.assertEqual(t["category"], "Regulation")
        self.assertIn("BTC", t["assets"])
        self.assertIn("ETFs", t["topics"])
        self.assertEqual(F.tag_news("Bridge hacked, $40M drained", "", "Cointelegraph")["category"], "Security")
        self.assertEqual(F.tag_news("Federal Reserve issues FOMC statement", "", "Federal Reserve")["category"], "Macro")

    def test_duplicates_collapse_and_keep_the_earliest(self):
        items = [{"title": "Bitcoin falls below $45,000 as ETF outflows grow", "url": "https://a.example/1", "source": "A", "ts": 100},
                 {"title": "Bitcoin falls below $45,000 as ETF outflows grow again", "url": "https://b.example/2", "source": "B", "ts": 160},
                 {"title": "Same link twice", "url": "https://a.example/1", "source": "A", "ts": 170},
                 {"title": "Solana validators ship an upgrade", "url": "https://c.example/3", "source": "C", "ts": 120}]
        out = F.dedupe_news(items)
        self.assertEqual([o["url"] for o in out], ["https://c.example/3", "https://a.example/1"])
        self.assertEqual(out[1]["also"], ["B"])

    def test_feed_is_sanitised(self):
        xml = """<rss><channel><item><title>Ether &lt;b&gt;jumps&lt;/b&gt; <![CDATA[<script>x()</script>]]></title><link>https://x.example/a</link>
                 <pubDate>Mon, 21 Dec 2026 04:00:00 GMT</pubDate></item><item><title>Bad link</title><link>javascript:alert(1)</link></item></channel></rss>"""
        out = F.parse_feed(xml, "CoinDesk")
        self.assertEqual(len(out), 1)
        self.assertNotIn("<", out[0]["title"])
        with self.assertRaises(ValueError):
            F.parse_feed('<!DOCTYPE r [<!ENTITY a "b">]><rss/>', "X")

    def test_reaction_waits_for_the_interval(self):
        rows = [{"t": i * 300, "c": 100 + i} for i in range(4)]       # closes 100, 101, 102, 103
        r = F.reaction(rows, 5, 10, now=1200)                          # bar at 300 closed at 600, bar at 900 closed at 1200
        self.assertEqual(r["5m"], 1.0)
        self.assertEqual(r["15m"], 3.0)
        self.assertEqual(r["1h"], "pending")
        self.assertEqual(F.reaction(rows, 5, 10, now=599)["5m"], "pending")
        self.assertIsNone(F.reaction(rows[:1], 5, 10, now=5000)["15m"])   # elapsed, but we hold no candle for it


if __name__ == "__main__":
    unittest.main()
