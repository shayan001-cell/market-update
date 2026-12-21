#!/bin/zsh
# Renders each narration line to its own file with a macOS "say" voice. No paid service is used.
# Usage: ./make_voice.sh [voice] [rate]     (defaults: "Ava (Premium)", 205 words a minute)
# Ava (Premium) is a free download: System Settings > Accessibility > Read & Speak > System voice > Manage Voices.
cd "$(dirname "$0")"; V="${1:-Ava (Premium)}"; R="${2:-205}"; mkdir -p vo
line() { say -v "$V" -r "$R" -o "vo/$1.wav" --data-format=LEI16@44100 "$2"; }
line 01 "This is OneView Crypto."
line 02 "Live order flow for the top five coins, built right into OneView."
line 03 "To open it, sign in, and tap Crypto in the menu. That's it."
line 04 "Up top, the top five coins: live price, and who's pushing harder, buyers or sellers."
line 05 "On the left, the live order book. Orders waiting to buy and sell, with the big walls marked."
line 06 "In the middle, the chart, with a heatmap of where the big orders sit."
line 07 "On the right, live intelligence: a dial for direction, buyers versus sellers, and the price levels to watch."
line 08 "Short term, intraday, or swing. And when the signals don't agree, it tells you."
line 09 "Next: where is the money moving? Real trades from five exchanges run into the flow hub, then out to each coin. Green is buying. Red is selling."
line 10 "Below that, the news moving the market, big whale trades, and liquidations."
line 11 "OneView Crypto. Live, twenty-four seven."
line 12 "Information and education only. Not financial advice."
