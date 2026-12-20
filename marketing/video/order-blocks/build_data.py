"""Snapshot of the live Order Blocks board for the demo film: the same payloads the page fetches.
  ../../../.venv/bin/python build_data.py     writes data.json (board + one name's detail) beside this file"""
import json, pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parents[3]; sys.path.insert(0, str(ROOT))
from market_update import orderblocks as ob

board = ob.board()
pick = next((s for s in board["bull"] if s.get("block")), board["bull"][0])["symbol"]
detail = ob.symbol_detail(pick)
out = pathlib.Path(__file__).with_name("data.json")
out.write_text(json.dumps({"board": board, "detailSymbol": pick, "detail": detail}))
print("board", board["date"], board["asOf"], "names", board["universeSize"], "paths", len(board["paths"]), "detail", pick,
      "news", len(detail.get("news", [])), "bytes", out.stat().st_size)
