import unittest
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from market_update.day_trader_zone import analyze

ET = ZoneInfo("America/New_York")

def start(day=3):
    return datetime(2026,12,day,9,30,tzinfo=ET)

def make(vals, day=3, step=5):
    return [dict(t=int((start(day) + timedelta(minutes=i*step)).timestamp()),
                 o=x,h=x+0.4,l=x-0.4,c=x,v=100) for i,x in enumerate(vals)]

def run(rows, minutes=100, tf="5"):
    return analyze(rows, tf, int((start()+timedelta(minutes=minutes)).timestamp()))

class ZoneTest(unittest.TestCase):
    def test_uptrend_and_wick_and_close(self):
        rows=make([100,101,104,101,99,102,106,103,101,103,104,106,108])
        rows[-2]["h"]=107
        result=run(rows)
        self.assertEqual("Uptrend",result["structure"])
        self.assertTrue(any("Wicked above" in e["label"] for e in result["events"]))
        self.assertTrue(any("Closed above" in e["label"] for e in result["events"]))
        self.assertEqual(["H","L","HH","HL"],[m["label"] for m in result["markers"]])
        self.assertAlmostEqual(sum((x["h"]+x["l"]+x["c"])/3 for x in rows)/len(rows),result["vwap"][-1]["value"])
    def test_condition_levels_and_unavailable_odds(self):
        rows=make([100,101,104,101,99,102,106,103,101,103,104])
        result=run(make([96,110,90],2)+rows,55)
        near, far = result["scenarios"]["1h"], result["scenarios"]["4h"]
        self.assertLess(result["bars"][-1]["c"],near[0]["trigger"])
        self.assertGreater(result["bars"][-1]["c"],near[1]["trigger"])
        self.assertEqual(110.4,far[0]["target"])
        self.assertNotIn("probability",near[0])
        self.assertEqual(335,result["minutes_remaining"])
    def test_downtrend(self):
        vals=[100,101,104,101,99,102,106,103,101,103,104,106,108]
        self.assertEqual("Downtrend",run(make([220-x for x in vals]))["structure"])
    def test_incomplete_and_opening_range(self):
        rows=make([100,101,104,150])
        r=run(rows,16)
        self.assertEqual(3,len(r["bars"]))
        self.assertEqual(104.4,r["levels"][1]["price"])
        self.assertIsNone(run(rows,14)["levels"][1]["price"])
        self.assertEqual([],r["markers"])
        self.assertEqual(110.4,run(make([110,120],step=15),22,"15")["levels"][1]["price"])
    def test_prior_and_premarket(self):
        old=make([95,96,97],2)
        r=run(old+make([100]),0)
        self.assertTrue(r["earlier_session"])
        self.assertEqual("2026-12-02",r["session"])
        r=run(old+make([100]),5)
        self.assertFalse(r["earlier_session"])
        self.assertEqual(97.4,r["levels"][3]["price"])
    def test_gap_missing_volume_no_data(self):
        rows=make([100,101,102,103,104,105])
        self.assertEqual([],run(rows[1:])["vwap"])
        self.assertEqual([],run(rows[:1]+rows[2:])["vwap"])
        self.assertIsNone(run(rows[:1]+rows[2:])["levels"][1]["price"])
        rows[0]["v"]=None
        self.assertEqual([],run(rows)["vwap"])
        self.assertEqual("no_data",run([])["status"])
        self.assertTrue(run(rows,100)["lagging"])
    def test_pivot_confirmation_requires_two_closed_candles(self):
        rows=make([100,101,104,101,99])
        self.assertEqual([],run(rows,24)["markers"])
        self.assertEqual("H",run(rows,25)["markers"][0]["label"])

if __name__=="__main__":
    unittest.main()
