#!/bin/sh
# Assemble the demo video: six recorded clips + six narration tracks.
#   sh tools/build_video.sh
set -eu
cd "$(dirname "$0")/../docs/video"
mkdir -p segments
LIST=segments/list.txt
: > "$LIST"
for n in 1 2 3 4 5 6; do
  adur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "narration/s${n}.mp3")
  dur=$(awk -v a="$adur" 'BEGIN { printf "%.2f", a + 1.1 }')
  ffmpeg -y -v error -i "clips/s${n}.webm" -i "narration/s${n}.mp3" \
    -filter_complex "[0:v]scale=1280:800:flags=lanczos,fps=30,tpad=stop_mode=clone:stop_duration=${dur},trim=duration=${dur},setpts=PTS-STARTPTS,format=yuv420p[v];[1:a]aresample=48000,apad[a]" \
    -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 20 -c:a aac -b:a 160k -ar 48000 -shortest \
    "segments/seg${n}.mp4"
  echo "file 'seg${n}.mp4'" >> "$LIST"
done
ffmpeg -y -v error -f concat -safe 0 -i "$LIST" -c copy ../skyline-demo.mp4
ffprobe -v error -show_entries format=duration,size -of default=nw=1 ../skyline-demo.mp4
