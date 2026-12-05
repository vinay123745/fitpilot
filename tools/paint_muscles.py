#!/usr/bin/env python3
"""Paints the worked muscles onto the real exercise photos: web/exercise-photos/<set>/m0.jpg and m1.jpg (start and finish).

Finds the person's joints and outline with MediaPipe's pose model, lays each muscle out along the bone it sits on (front or
back of the thigh, upper arm and so on, worked out from which way the person faces), keeps the colour inside the person's
outline, and tints those areas the way an anatomy book marks them: main muscles deep red, helpers a paler red. The photo's
own light and shade stay, so it still reads as the same person.

Usage: paint_muscles.py POSE_MODEL.task [set ...]      (needs tools/exercise_info.json from exercise_info.js)
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision

HERE = os.path.dirname(os.path.abspath(__file__))
PHOTOS = os.path.join(HERE, "..", "web", "exercise-photos")

# where each muscle sits: (segment, t from, t to, s from, s to, kind)
#   segment: thigh, shin, upper, fore (both sides), torso (mid shoulder to mid hip), neck (shoulder to ear, both sides)
#   t runs along the bone (0 at its top joint), s across it: +1 the front edge of the body, -1 the back edge
#   kind says what shows when the camera faces the person ("front") or their back ("back"): "a" front muscles, "p" back, "m" both
R = {
    "Quads": [("thigh", .1, .9, 0, 1.25, "a")],
    "Hamstrings": [("thigh", .1, .9, -1.25, 0, "p")],
    "Glutes": [("thigh", -.22, .25, -1.35, -.05, "p")],
    "Hip flexors": [("thigh", -.08, .22, .15, 1.15, "a")],
    "Calves": [("shin", .06, .62, -1.25, .05, "p")],
    "Abs": [("torso", .4, .97, .3, 1.35, "a")],
    "Lower abs": [("torso", .68, .98, .3, 1.35, "a")],
    "Core": [("torso", .4, .97, .3, 1.35, "a"), ("torso", .5, .97, -.2, .45, "m")],
    "Obliques": [("torso", .45, .97, -.3, .6, "m")],
    "Lower back": [("torso", .55, 1.0, -1.35, -.35, "p")],
    "Upper back": [("torso", .04, .45, -1.35, -.4, "p")],
    "Lats": [("torso", .16, .64, -1.15, -.05, "p")],
    "Chest": [("torso", .08, .42, .3, 1.35, "a")],
    "Upper chest": [("torso", .06, .26, .3, 1.35, "a")],
    "Upper traps": [("neck", 0, .65, -1.2, .1, "m")],
    "Shoulders": [("upper", -.14, .3, -1.2, 1.2, "m")],
    "Front shoulders": [("upper", -.14, .3, 0, 1.2, "a")],
    "Side shoulders": [("upper", -.14, .3, -.6, .6, "m")],
    "Rear shoulders": [("upper", -.14, .3, -1.2, 0, "p")],
    "Rotator cuff": [("upper", -.14, .22, -1.2, 0, "p")],
    "Biceps": [("upper", .22, .86, 0, 1.15, "a")],
    "Triceps": [("upper", .2, .88, -1.15, 0, "m")],
    "Forearms": [("fore", .04, .72, -1.2, 1.2, "m")],
    "Grip": [("fore", .04, .6, -1.2, 1.2, "m")],
}
R["Legs"] = R["Quads"] + R["Hamstrings"] + R["Calves"]
R["Full body"] = R["Quads"] + R["Glutes"] + R["Core"] + R["Shoulders"]
HALF = {"thigh": .21, "shin": .14, "upper": .19, "fore": .14, "torso": .3, "neck": .45}   # half-width as a share of the bone's length


def segments(L, W, H):
    P = lambda i: np.array([L[i].x * W, L[i].y * H])
    mid = lambda a, b: (P(a) + P(b)) / 2
    out = {"torso": [(mid(11, 12), mid(23, 24))]}
    out["thigh"] = [(P(23), P(25)), (P(24), P(26))]
    out["shin"] = [(P(25), P(27)), (P(26), P(28))]
    out["upper"] = [(P(11), P(13)), (P(12), P(14))]
    out["fore"] = [(P(13), P(15)), (P(14), P(16))]
    out["neck"] = [(P(11), P(7)), (P(12), P(8))]
    return out, P, mid


def view(L, P, mid):
    """'side' (and which way is front), or 'front' / 'back' when the camera sees the chest or the back."""
    sh = np.linalg.norm(P(11) - P(12)); tl = np.linalg.norm(mid(11, 12) - mid(23, 24)) or 1
    f = P(0) - mid(7, 8)
    if sh / tl > 0.42:
        return ("front" if P(11)[0] > P(12)[0] else "back"), f   # facing the camera, the left shoulder is on the picture's right
    return "side", f


def paint(det, path, main, also):
    im = Image.open(path).convert("RGB"); W, H = im.size
    r = det.detect(mp.Image.create_from_file(path))
    if not r.pose_landmarks:
        return None
    L = r.pose_landmarks[0]
    seg, P, mid = segments(L, W, H)
    # a skeleton that can't be right (a foreshortened lifter on a bench, a hidden face) paints nothing: the map stays instead
    tl = np.linalg.norm(mid(11, 12) - mid(23, 24)); th = (np.linalg.norm(P(23) - P(25)) + np.linalg.norm(P(24) - P(26))) / 2
    if tl < 0.55 * th or np.linalg.norm(P(0) - mid(11, 12)) > 0.8 * tl or min(L[i].visibility for i in (11, 12, 23, 24)) < 0.4:
        return None
    kind, f = view(L, P, mid)
    tv = mid(23, 24) - mid(11, 12)
    cross = tv[0] * f[1] - tv[1] * f[0]
    masks = []
    for groups, in ((main,), (also,)):
        m = Image.new("L", (W, H), 0); d = ImageDraw.Draw(m)
        for g in groups:
            for (sg, t0, t1, s0, s1, k) in R.get(g, []):
                if kind == "front" and k == "p" or kind == "back" and k == "a":
                    continue
                if kind != "side":
                    s0, s1 = (-.9, .9) if k != "m" else (s0, s1)
                for a, b in seg[sg]:
                    v = b - a; ln = np.linalg.norm(v) or 1
                    n = np.array([v[1], -v[0]]) if cross < 0 else np.array([-v[1], v[0]])
                    n = n / ln * ln * HALF[sg]
                    pts = [a + v * t + n * s for t, s in ((t0, s0), (t1, s0), (t1, s1), (t0, s1))]
                    d.polygon([tuple(p) for p in pts], fill=255)
        masks.append(np.asarray(m.filter(ImageFilter.GaussianBlur(max(W, H) * 0.01)), np.float32) / 255)
    body = np.ones((H, W), np.float32)
    if r.segmentation_masks:
        body = Image.fromarray((r.segmentation_masks[0].numpy_view().squeeze() * 255).astype(np.uint8)).resize((W, H))
        body = np.asarray(body.filter(ImageFilter.GaussianBlur(1.2)), np.float32) / 255
    mm, ma = masks[0] * body, np.clip(masks[1] - masks[0], 0, 1) * body
    if (mm > .3).mean() < .0015:   # the main muscles hardly show in this photo: the map says it better
        return None
    px = np.asarray(im, np.float32)
    lum = (px @ np.array([.3, .59, .11], np.float32))[..., None]
    grey = lum * .92 + 12                                                                                 # everything else: the photo in soft grey, so the muscles stand out
    base = px * .22 + grey * .78
    red = np.concatenate([np.clip(lum * .9 + 120, 0, 255), lum * .22 + 18, lum * .2 + 16], -1)           # main: a vivid red that keeps the photo's light and shade
    pale = np.concatenate([np.clip(lum * .8 + 150, 0, 255), lum * .55 + 70, lum * .45 + 58], -1)        # helpers: a paler red
    a1, a2 = (.85 * mm)[..., None], (.7 * ma)[..., None]
    out = base * (1 - a1 - a2) + red * a1 + pale * a2
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)), kind


def main():
    info = json.load(open(os.path.join(HERE, "exercise_info.json")))
    want = {}   # photo set -> the muscles of the first move that uses it
    for mv, ps in info["moves"].items():
        want.setdefault(ps, info["i"].get(mv))
    for nm, ps in info["names"].items():
        want.setdefault(ps, info["i"].get(info["nm"].get(nm)))
    only = set(sys.argv[2:])
    det = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
        base_options=mpt.BaseOptions(model_asset_path=sys.argv[1]), running_mode=vision.RunningMode.IMAGE, output_segmentation_masks=True))
    done = []
    for ps in want:   # start clean, so a set that no longer paints falls back to the map
        for n in (0, 1):
            f = os.path.join(PHOTOS, ps, f"m{n}.jpg")
            if os.path.exists(f): os.remove(f)
    for ps, mi in sorted(want.items()):
        if only and ps not in only or not mi:
            continue
        for n in (0, 1):
            src = os.path.join(PHOTOS, ps, f"{n}.jpg")
            if not os.path.exists(src):
                continue
            res = paint(det, src, mi["main"], mi["also"])
            if res:
                res[0].save(os.path.join(PHOTOS, ps, f"m{n}.jpg"), quality=82, optimize=True); done.append(f"{ps}/{n}:{res[1]}")
            else:
                print("no person found:", ps, n)
    print(len(done), "painted")
    both = sorted(ps for ps in want if all(os.path.exists(os.path.join(PHOTOS, ps, f"m{n}.jpg")) for n in (0, 1)))
    for ps in want:   # only whole pairs are used
        if ps not in both:
            for n in (0, 1):
                f = os.path.join(PHOTOS, ps, f"m{n}.jpg")
                if os.path.exists(f): os.remove(f)
    json.dump(both, open(os.path.join(HERE, "painted_sets.json"), "w")); print(len(both), "sets with both photos painted")


if __name__ == "__main__":
    main()
