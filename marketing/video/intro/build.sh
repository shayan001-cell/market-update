#!/bin/zsh
# Builds the film end to end. Run from anywhere:  marketing/video/intro/build.sh [python-with-playwright] [frames-dir]
# 1 data from the latest report  2 narration (macOS voice)  3 score + mix  4 frames  5 mp4 + poster
set -e; cd "$(dirname "$0")"; ROOT="$(cd ../../.. && pwd)"
PW="${1:-python3}"; FR="${2:-$(mktemp -d)}"
"$ROOT/.venv/bin/python" build_data.py
./make_voice.sh Daniel 168
"$ROOT/.venv/bin/python" make_audio.py
"$PW" capture.py "$FR"
ffmpeg -y -hide_banner -loglevel error -framerate 30 -i "$FR/f%05d.jpg" -i intro-audio.wav -t 40 -vf "scale=in_range=full:out_range=tv,format=yuv420p" -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:v libx264 -preset slow -crf 22 -profile:v high -r 30 -g 60 \
  -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -shortest oneview-intro-1920x1080.mp4
ffmpeg -y -hide_banner -loglevel error -ss 39.8 -i oneview-intro-1920x1080.mp4 -frames:v 1 -q:v 2 oneview-intro-poster.jpg
ls -la oneview-intro-1920x1080.mp4 oneview-intro-poster.jpg
