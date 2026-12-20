#!/bin/zsh
# Renders each narration line to its own file with a macOS "say" voice. No paid service is used.
# Usage: ./make_voice.sh [voice] [rate]     (defaults: "Ava (Premium)", 190 words a minute)
# Ava (Premium) is a free download: System Settings > Accessibility > Read & Speak > System voice > Manage Voices.
cd "$(dirname "$0")"; V="${1:-Ava (Premium)}"; R="${2:-190}"; mkdir -p vo
line() { say -v "$V" -r "$R" -o "vo/$1.wav" --data-format=LEI16@44100 "$2"; }
line 01 "This is OneView."
line 02 "Meet Order Blocks."
line 03 "One live screen that shows you where the money's moving."
line 04 "You'll find it right in the OneView menu. One click, and you're in."
line 05 "On the left, you've got the companies trading the most money today."
line 06 "In the middle, every line is a stock. Green means buying, red means selling."
line 07 "They all meet at the flow hub, then split out by sector."
line 08 "From there, streams run into each sector's top stocks. The brighter it is, the more money's moving."
line 09 "Hover over any name for a quick look."
line 10 "Or click for the full picture: how strong the move is, the news behind it, and the zone to watch."
line 11 "So you can tell what's real, and what's just noise."
line 12 "Order Blocks. Live now in OneView, for the U.S., Canada, India and Pakistan."
line 13 "Information and education only. Not financial advice."
