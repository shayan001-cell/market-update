#!/bin/zsh
# Builds the Order Blocks demo film end to end. The OneView server must be running on 127.0.0.1:8000.
#   marketing/video/order-blocks/build.sh [frames-dir]
# 1 board snapshot  2 narration (macOS voice)  3 score + mix  4 frames from the real page  5 mp4 + poster
set -e; cd "$(dirname "$0")"; ROOT="$(cd ../../.. && pwd)"; FR="${1:-$(mktemp -d)}"
"$ROOT/.venv/bin/python" build_data.py
./make_voice.sh "Ava (Premium)" 190
"$ROOT/.venv/bin/python" make_audio.py
node capture.mjs "$FR"
ffmpeg -y -hide_banner -loglevel error -framerate 30 -i "$FR/f%05d.jpg" -i film-audio.wav -t 53.5 -vf "scale=in_range=full:out_range=tv,format=yuv420p" -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:v libx264 -preset slow -crf 20 -profile:v high -r 30 -g 60 \
  -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -shortest oneview-order-blocks-1080p.mp4
ffmpeg -y -hide_banner -loglevel error -ss 0 -i oneview-order-blocks-1080p.mp4 -frames:v 1 -q:v 2 oneview-order-blocks-poster.jpg
ls -la oneview-order-blocks-1080p.mp4 oneview-order-blocks-poster.jpg
