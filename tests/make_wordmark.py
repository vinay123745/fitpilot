# FitPilot wordmark: "Fit" + "Pilot" in Outfit Bold, outlined to SVG paths (no font needed), with a brass take-off line under "Pilot"
import sys, json
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
F = "/root/.claude/skills/synced/eda55029-6846-4655-93c9-37f4c4a5a197_f2a62cd0-34a1-4cf9-b9ce-0589fa99f37f/canvas-design/canvas-fonts/Outfit-Bold.ttf"
f = TTFont(F); gs = f.getGlyphSet(); cmap = f.getBestCmap(); upm = f["head"].unitsPerEm; hm = f["hmtx"]
asc = f["hhea"].ascent
def run(text, x0, track=14):
    paths, x = [], x0
    for ch in text:
        g = cmap[ord(ch)]; pen = SVGPathPen(gs)
        gs[g].draw(TransformPen(pen, (1, 0, 0, -1, x, asc)))
        paths.append(pen.getCommands()); x += hm[g][0] + track
    return " ".join(paths), x
fit, x1 = run("Fit", 0); pilot, x2 = run("Pilot", x1 + 34)
capH = f["OS/2"].sCapHeight if hasattr(f["OS/2"], "sCapHeight") else 700
base = asc
json.dump({"fit": fit, "pilot": pilot, "w": x2, "asc": asc, "base": base, "x1": x1, "cap": capH, "desc": -f["hhea"].descent}, open("/tmp/claude-0/-home-claude/6f5b7fae-ba55-5919-a4b0-13e9f63547ff/scratchpad/wm.json", "w"))
print(x1, x2, asc, capH, f["hhea"].descent)
