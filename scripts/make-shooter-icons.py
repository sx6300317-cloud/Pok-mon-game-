#!/usr/bin/env python3
"""শুটিং গেম APK-এর লোগো: গাঢ় লাল-কালো ব্যাকগ্রাউন্ডে কমলা ক্রসহেয়ার। আউটপুট: shooter-res/"""
import os
from PIL import Image, ImageDraw

OUT = 'shooter-res'
ORANGE = (255, 159, 28, 255)
WHITE = (255, 255, 255, 255)

def reticle(size, bg):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    if bg:
        top, bot = (58, 12, 12), (10, 10, 14)
        g = Image.new('RGBA', (size, size))
        px = g.load()
        for y in range(size):
            t = y / (size - 1)
            c = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)) + (255,)
            for x in range(size):
                px[x, y] = c
        img = g
    d = ImageDraw.Draw(img)
    c = size / 2
    r = size * (0.30 if bg else 0.24)
    w = max(2, int(size * 0.045))
    d.ellipse([c - r, c - r, c + r, c + r], outline=ORANGE, width=w)
    # crosshair lines, gap in the middle
    gap = r * 0.45
    reach = r * 1.45
    for (x1, y1, x2, y2) in [(c, c - reach, c, c - gap), (c, c + gap, c, c + reach),
                              (c - reach, c, c - gap, c), (c + gap, c, c + reach, c)]:
        d.line([(x1, y1), (x2, y2)], fill=ORANGE, width=w)
    dr = size * 0.035
    d.ellipse([c - dr, c - dr, c + dr, c + dr], fill=WHITE)
    return img

def save(img, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, 'PNG')

# legacy launcher icons (Android 7.x)
for folder, px in [('mipmap-mdpi', 48), ('mipmap-hdpi', 72), ('mipmap-xhdpi', 96),
                   ('mipmap-xxhdpi', 144), ('mipmap-xxxhdpi', 192)]:
    save(reticle(px, True), f'{OUT}/{folder}/shooter_launcher.png')

# adaptive icon (Android 8+): background + foreground
save(reticle(432, True), f'{OUT}/drawable-nodpi/shooter_bg.png')
fg = reticle(432, False)
save(fg, f'{OUT}/drawable-nodpi/shooter_fg.png')

xml = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/shooter_bg" />
    <foreground android:drawable="@drawable/shooter_fg" />
</adaptive-icon>
'''
os.makedirs(f'{OUT}/mipmap-anydpi-v26', exist_ok=True)
open(f'{OUT}/mipmap-anydpi-v26/shooter_launcher.xml', 'w', encoding='utf-8').write(xml)
print('icons written to', OUT)
