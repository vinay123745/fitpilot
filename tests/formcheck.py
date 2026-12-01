#!/usr/bin/env python3
"""Reads formaudit.js output and prints PASS/FAIL per exercise. Usage: python3 formcheck.py audit.json
Rules (cm, degrees): no part of the body more than 1.5 cm into the floor; the lowest point on the floor (within 2.5 cm) unless
the move hangs from a bar, sits on a machine or bench, or is airborne by design; knees never bend backwards; elbows never bend past 158."""
import json, sys
OFF_FLOOR = {"legpress", "legcurl", "dip", "pullup", "kneeraise", "bike", "seatedrow", "jump", "cardio", "treadmill", "highknee", "stepup", "legext", "seatedcalf", "backext", "declinepush", "invrow"}
bad = 0
for mid, r in json.load(open(sys.argv[1])):
    issues = []
    lows = [x["low"] for x in r]
    if min(lows) < -1.5: issues.append(f"sinks {min(lows)} cm into the floor")
    if mid not in OFF_FLOOR and min(lows) > 2.5: issues.append(f"floats {min(lows)} cm above the floor")
    for x in r:
        for k in ("kL", "kR"):
            a = x[k]
            if a and a[0] > 10 and a[1] < -0.2: issues.append(f"{k} bends backwards {a[0]} deg at {x['at']}")
        for k in ("eL", "eR"):
            a = x[k]
            if a and a[0] > 158: issues.append(f"{k} over-bent {a[0]} deg at {x['at']}")
    issues = sorted(set(issues)); bad += bool(issues)
    print(("FAIL " if issues else "PASS ") + mid + ("  " + "; ".join(issues) if issues else ""))
print(f"{bad} exercises with faults")
sys.exit(1 if bad else 0)
