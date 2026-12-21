#!/bin/zsh
# Builds the OneView Crypto promo end to end:  marketing/video/crypto/build.sh [frames-dir]
# Needs the crypto dev runner (.venv/bin/python -m market_update.flux, port 8771) and a local preview of the app shell (see capture.mjs).
# 1 narration (macOS voice)  2 timeline, score and mix  3 frames from the real page  4 mp4 and poster
set -e; cd "$(dirname "$0")"; ROOT="$(cd ../../.. && pwd)"; FR="${1:-$(mktemp -d)}"
./make_voice.sh "Ava (Premium)" 205
"$ROOT/.venv/bin/python" make_audio.py
node capture.mjs "$FR"
ffmpeg -y -hide_banner -loglevel error -framerate 30 -i "$FR/f%05d.jpg" -i film-audio.wav -vf "scale=in_range=full:out_range=tv,format=yuv420p" -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:v libx264 -preset slow -crf 20 -profile:v high -r 30 -g 60 \
  -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -shortest oneview-crypto-1080p.mp4
ffmpeg -y -hide_banner -loglevel error -ss 0 -i oneview-crypto-1080p.mp4 -frames:v 1 -q:v 2 oneview-crypto-poster.jpg
ls -la oneview-crypto-1080p.mp4 oneview-crypto-poster.jpg
