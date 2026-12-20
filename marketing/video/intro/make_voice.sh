#!/bin/zsh
# Renders each narration line to its own file with the macOS "say" voice. No paid service is used.
# Usage: ./make_voice.sh [voice] [rate]     (defaults: Daniel, 168 words a minute)
cd "$(dirname "$0")"; V="${1:-Daniel}"; R="${2:-168}"; mkdir -p vo
line() { say -v "$V" -r "$R" -o "vo/$1.wav" --data-format=LEI16@44100 "$2"; }
line 01 "Markets move fast."
line 02 "Before you enter the market, understand what you're entering."
line 03 "OneView brings the trend, the mood, the risk and the money into one view."
line 04 "See how big the swings are,"
line 05 "what is moving, and how broadly,"
line 06 "and the levels that matter."
line 07 "From scattered signals,"
line 08 "to one clear picture."
line 09 "OneView gives you the bigger picture."
line 10 "OneView."
line 11 "See the market."
line 12 "Understand the risk."
line 13 "Trade with clarity."
