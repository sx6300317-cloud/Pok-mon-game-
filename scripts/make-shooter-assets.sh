#!/usr/bin/env bash
# শুটিং গেম APK-এর জন্য আলাদা অ্যাসেট: শুধু Pistol Arena, সরাসরি গেম খোলে (হাব/অন্য গেম নেই)
set -euo pipefail
OUT=shooter-assets
rm -rf "$OUT"
mkdir -p "$OUT/games"
cp app/src/main/assets/games/pistol-arena.html "$OUT/games/"
cat > "$OUT/games/games.json" <<'JSON'
[{"file": "pistol-arena.html", "title": "Pistol Arena", "sub": "First-person shooter", "icon": "🔫"}]
JSON
# entry page: Android bridge (same code as the hub, copied from index.html) + full-screen game
python3 - <<'PY'
src = open('app/src/main/assets/index.html', encoding='utf-8').read()
start = src.index('function createHub(o){')
end_marker = 'window.AppHost=AppHost;AppHost.nrOK=true;'
end = src.index(end_marker) + len(end_marker)
bridge = src[start:end]
head = '''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Shooting Game</title>
<style>
html,body{margin:0;height:100%;background:#000;overflow:hidden}
#gf{position:fixed;inset:0;width:100%;height:100%;border:0;display:block}
</style>
</head>
<body>
<script>
/* Android bridge (host/join on the same router or hotspot), same code as the all-games hub */
'''
tail = '''</script>
<iframe id="gf" src="games/pistol-arena.html" allow="autoplay; fullscreen; microphone; xr-spatial-tracking"></iframe>
</body>
</html>
'''
open('shooter-assets/index.html', 'w', encoding='utf-8').write(head + bridge + '\n' + tail)
PY
ls -R "$OUT"
