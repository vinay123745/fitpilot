"""Reading "about you" text into the app's profile fields (the same rules as the app, plus Hinglish words)."""
from __future__ import annotations

import re


def _num(m, i=1):
    return float(m.group(i)) if m else None


def _kg(v: float, unit: str) -> float:
    return round(v / 2.20462, 1) if re.search(r"lb|pound", unit) else v


def read(text: str) -> tuple[dict, float]:
    s = " " + str(text or "").lower().replace(",", " ") + " "
    o = {"name": None, "sex": None, "age": None, "weight_kg": None, "height_cm": None, "target_weight_kg": None, "training_years": None, "level": "beginner",
         "days_per_week": 3, "session_minutes": 45, "equipment": "full_gym", "activity": None, "diet": "any", "cuisine": None, "injuries": None, "dislikes": None}
    tg = re.search(r"(?:reach|get (?:down |up |back )?to|target(?: weight)?(?: of| is)?|goal(?: weight)?(?: of| is)?|down to|up to|want to be|want to weigh)\D{0,14}(\d+(?:\.\d+)?)\s*(kgs?|kilos?|lbs?|pounds?)", s)
    if tg:
        o["target_weight_kg"] = _kg(float(tg.group(1)), tg.group(2))
        s = s.replace(tg.group(0), " ")
    age = re.search(r"(\d{2})\s*(?:-|\s)?\s*(?:years? old|yrs? old|year old|yo\b|y/o|saal|sal\b)", s) or re.search(r"\bage(?:d)?\s*(?:is|:)?\s*(\d{2})\b", s) \
        or re.search(r"\bi(?:'m| am)\s+(\d{2})\b(?!\s*(?:kg|cm|lb))", s)
    o["age"] = _num(age)
    w = re.search(r"(\d+(?:\.\d+)?)\s*(kgs?|kilos?|lbs?|pounds?)\b", s)
    if w:
        o["weight_kg"] = _kg(float(w.group(1)), w.group(2))
    cm, ft, mt = re.search(r"(\d{3})\s*cm\b", s), re.search(r"(\d)\s*(?:ft|feet|foot|')\s*(\d{1,2})?", s), re.search(r"\b(1\.\d{1,2})\s*m\b", s)
    o["height_cm"] = float(cm.group(1)) if cm else round((int(ft.group(1)) * 12 + int(ft.group(2) or 0)) * 2.54) if ft else round(float(mt.group(1)) * 100) if mt else None
    o["sex"] = "female" if re.search(r"\b(woman|female|girl|lady|mother|mom|mum|wife|ladki)\b", s) else "male" if re.search(r"\b(guy|man|male|boy|father|dad|husband|ladka)\b", s) else None
    dw = re.search(r"(\d)\s*(?:days?|x|times|din)\s*(?:a|per|each|every|/|ek)?\s*(?:week|hafte|hafta)", s)
    if dw:
        o["days_per_week"] = int(dw.group(1))
    mn = re.search(r"(\d{2,3})\s*(?:minutes?|mins?)\b", s)
    o["session_minutes"] = int(mn.group(1)) if mn else 60 if re.search(r"\b(an|one|1)\s*hour\b", s) else 90 if re.search(r"\b(two|2)\s*hours?\b", s) else 30 if "half an hour" in s else 45
    o["equipment"] = "bodyweight" if re.search(r"no equipment|body ?weight|no gym|without (?:a )?gym|at home with nothing", s) else "home_dumbbells" if re.search(r"dumb?bells?|home gym|at home|ghar", s) else "full_gym"
    o["diet"] = "vegan" if re.search(r"\bvegan\b", s) else "non_vegetarian" if re.search(r"non[- ]?veg|chicken|meat|fish|eat everything|everything", s) else \
        ("eggetarian" if re.search(r"\beggs?\b|anda", s) else "vegetarian") if re.search(r"vegetarian|\bveg\b|shakahari", s) else "eggetarian" if "eggetarian" in s else "any"
    ty = re.search(r"(\d+(?:\.\d+)?)\s*(years?|yrs?|months?)\s*(?:of\s*)?(?:training|lifting|gym|experience|working out)", s) or \
        re.search(r"(?:trained|training|lifted|lifting|gym|working out|worked out)\D{0,30}?(\d+(?:\.\d+)?)\s*(years?|yrs?|months?)", s)
    if ty:
        o["training_years"] = round(float(ty.group(1)) / 12, 1) if "month" in ty.group(2) else float(ty.group(1))
    elif re.search(r"(?:about|for|around)?\s*a year", s) and re.search(r"lift|train|gym", s):
        o["training_years"] = 1.0
    elif re.search(r"never (?:trained|lifted|been|worked)|complete beginner|new to (?:the )?(?:gym|training|lifting)|just starting", s):
        o["training_years"] = 0.0
    y = o["training_years"]
    o["level"] = "beginner" if y is None or y < 1 else "intermediate" if y < 3 else "advanced"
    o["activity"] = "sedentary" if re.search(r"desk job|sit all day|sedentary|office job", s) else "very" if re.search(r"on my feet|active job|manual work|labou?r", s) else None
    inj = re.search(r"(?:bad|sore|injured|weak|painful)\s+((?:left |right |lower |upper )?(?:knee|back|shoulder|elbow|wrist|ankle|hip|neck)s?)", s) or \
        re.search(r"((?:left |right |lower |upper )?(?:knee|back|shoulder|elbow|wrist|ankle|hip|neck))\s+(?:pain|injury|problem|issue)", s)
    if inj:
        o["injuries"] = inj.group(1).strip()
    cu = re.search(r"\b(south indian|north indian|indian|chinese|italian|mexican|mediterranean|japanese|thai|american|continental)\b", s)
    if cu:
        o["cuisine"] = cu.group(1)
    found = sum(1 for k in ("age", "weight_kg", "height_cm", "sex") if o[k] is not None)
    return o, found / 4
