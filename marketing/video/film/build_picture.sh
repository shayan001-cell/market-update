#!/bin/zsh
# Builds the silent picture of the film. Run:  marketing/video/film/build_picture.sh <python-with-playwright> <frames-dir>
# 1 data and logo from the latest report  2 film.html  3 960 frames at 3840x2160  4 mp4 + poster. Audio is added separately.
set -e; cd "$(dirname "$0")"; ROOT="$(cd ../../.. && pwd)"
PW="${1:?python with playwright}"; FR="${2:?frames dir}"
"$ROOT/.venv/bin/python" build_data.py
python3 assemble.py
"$PW" capture.py "$FR" all 2
ffmpeg -y -hide_banner -loglevel error -framerate 24 -i "$FR/f%05d.jpg" -t 40 -vf "scale=in_range=full:out_range=tv,format=yuv420p" -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
  -c:v libx264 -preset slow -crf 18 -profile:v high -r 24 -g 48 -an -movflags +faststart oneview-film-video-4k.mp4
ffmpeg -y -hide_banner -loglevel error -ss 38.5 -i oneview-film-video-4k.mp4 -frames:v 1 -q:v 2 oneview-film-poster.jpg
ls -la oneview-film-video-4k.mp4 oneview-film-poster.jpg
