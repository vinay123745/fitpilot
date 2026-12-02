#!/usr/bin/env python3
"""Turns the renders from make_exercise_art.js into the app's pictures: web/exercise-images/<move>-<start|finish|front|back>.webp
(480 px, see-through background, trimmed evenly so the person fills the frame). Usage: pack_exercise_art.py RENDER_DIR"""
import os, sys
from PIL import Image
src, out = sys.argv[1], os.path.join(os.path.dirname(__file__), "..", "web", "exercise-images")
os.makedirs(out, exist_ok=True)
n = total = 0
for f in sorted(os.listdir(src)):
    if not f.endswith(".png"):
        continue
    im = Image.open(os.path.join(src, f)).convert("RGBA")
    box = im.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox()
    if box:   # crop to a square around the figure with a margin, so every picture is framed the same way
        cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        side = min(max(box[2] - box[0], box[3] - box[1]) * 1.12, im.width)
        l, t = max(0, min(im.width - side, cx - side / 2)), max(0, min(im.height - side, cy - side / 2))
        im = im.crop((int(l), int(t), int(l + side), int(t + side)))
    im = im.resize((480, 480), Image.LANCZOS)
    p = os.path.join(out, f[:-4] + ".webp")
    im.save(p, "WEBP", quality=80, method=6)
    n += 1; total += os.path.getsize(p)
print(f"{n} pictures, {total / 1e6:.1f} MB")
