#!/usr/bin/env bash
# শুটিং গেম APK-এর জন্য আলাদা অ্যাসেট তৈরি: শুধু Pistol Arena থাকবে
set -euo pipefail
OUT=shooter-assets
rm -rf "$OUT"
mkdir -p "$OUT"
cp -r app/src/main/assets/. "$OUT"/
cd "$OUT/games"
for f in *.html; do
  [ "$f" = "pistol-arena.html" ] || rm -f "$f"
done
rm -rf models nitro-rush-cover.jpg README.txt
cat > games.json <<'JSON'
[{"file": "pistol-arena.html", "title": "Pistol Arena", "sub": "First-person shooter · pistol, SMG or SCAR · online rooms · VR camera mode", "icon": "🔫"}]
JSON
ls -R ..
