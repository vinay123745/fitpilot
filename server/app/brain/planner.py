"""Workout and meal plans: a training week, single workouts by body part, exercise swaps, and a day of meals whose
portions are tuned (coordinate descent) until calories and protein land on the person's targets."""
from __future__ import annotations

import hashlib
import re

from . import data
from .calc import bmi, bmi_label, num, r0

WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MEAL_NAMES = {"B": "Breakfast", "L": "Lunch", "S": "Snacks", "D": "Dinner"}
COMPOUND = {"squat", "hinge", "push", "pull", "row", "press", "lunge"}


def _seed(*parts) -> int:
    return int(hashlib.md5("|".join(map(str, parts)).encode()).hexdigest()[:8], 16)


# ---------------- coaching numbers ----------------
def level_of(pr: dict) -> str:
    y = num(pr.get("training_years"))
    if y is None:
        return pr.get("level") if pr.get("level") in ("beginner", "intermediate", "advanced") else "beginner"
    return "beginner" if y < 1 else "intermediate" if y < 3 else "advanced"


def params(pr: dict) -> dict:
    w, h, age = num(pr.get("weight_kg"), 70), num(pr.get("height_cm"), 170), num(pr.get("age"), 30)
    level, b = level_of(pr), bmi(w, h)
    it = pr.get("intensity") or "standard"
    sets = {"beginner": "2-3", "intermediate": "3-4", "advanced": "4-5"}[level]
    if it == "hardcore":
        sets = {"beginner": "3", "intermediate": "4-5", "advanced": "5-6"}[level]
    elif it == "hard":
        sets = {"beginner": "3", "intermediate": "4", "advanced": "5"}[level]
    R = {"beginner": {"Squat": .5, "Deadlift": .6, "Bench press": .4, "Row": .35, "Overhead press": .25},
         "intermediate": {"Squat": .9, "Deadlift": 1.1, "Bench press": .7, "Row": .6, "Overhead press": .45},
         "advanced": {"Squat": 1.3, "Deadlift": 1.6, "Bench press": 1.0, "Row": .8, "Overhead press": .6}}[level]
    f = (0.85 if age >= 50 else 1) * (0.7 if pr.get("sex") == "female" else 1)
    per_hand = pr.get("equipment") == "home_dumbbells"
    step = 1 if per_hand else 2.5
    loads = {} if pr.get("equipment") == "bodyweight" else {k: max(step, round(w * v * f * (0.35 if per_hand else 1) / step) * step) for k, v in R.items()}
    low_impact = b >= 30 or age >= 55 or bool(pr.get("injuries"))
    goal = pr.get("goal")
    cardio = ("25-35 min low-impact cardio (cycling, incline walking) on 3 days, plus a daily walk" if low_impact else "20-30 min cardio on 3 days and 8,000-10,000 steps a day") \
        if goal == "lose_fat" else "2 easy 15-20 min cardio sessions a week for heart health" if goal == "build_muscle" else "15-20 min cardio on 2-3 days"
    return {"level": level, "sets": sets, "loads": loads, "per_hand": per_hand, "step": step, "low_impact": low_impact, "cardio": cardio, "bmi": b, "bmi_label": bmi_label(b)}


def exercise(slot: str, pr: dict, c: dict, alt: int = 0) -> dict:
    A = data.app()
    eq = 2 if pr.get("equipment") == "bodyweight" else 1 if pr.get("equipment") == "home_dumbbells" else 0
    inj = str(pr.get("injuries") or "").lower()
    if "knee" in inj and slot == "lunge":
        slot = "legcurl"
    if "shoulder" in inj and slot == "press":
        slot = "lateral"
    opts = A["EX_LIB"][slot][eq]
    name, key, k = (opts[alt % len(opts)] + [None, None])[:3]
    if "knee" in inj and slot == "squat":
        name = "Box squat to a chair" if eq == 2 else "Leg press" if opts[0][0] == "Barbell squat" else name
        if name == "Leg press":
            key, k = "Squat", 1.2
    if "back" in inj and slot == "hinge" and eq != 2:
        name, key, k = ("Hip thrust" if eq == 0 else "Dumbbell hip thrust"), "Deadlift", 0.8
    comp = slot in COMPOUND
    sn = [int(x) for x in str(c["sets"]).split("-")]
    rp = {"lose_fat": ["8-12", "12-15"], "build_muscle": ["6-10", "10-15"], "recomp": ["6-10", "10-15"], "maintain": ["8-12", "10-12"],
          "performance": ["3-6", "8-12"]}.get(pr.get("goal"), ["8-12", "10-12"])
    timed = re.search(r"plank|hold|dead bug|walkout", name, re.I)
    base = c["loads"].get(key) if key else None
    kg = max(c["step"], round(base * (k or 1) / c["step"]) * c["step"]) if base else 0
    kg = int(kg) if kg == int(kg) else kg
    each = c["per_hand"] or re.search(r"dumbbell|lateral raise|hammer|arnold|rear delt|kickback", name, re.I)
    return {"name": name, "sets": sn[-1] if comp else sn[0],
            "reps": ("30 s" if re.search(r"plank|hold", name, re.I) else "10") if timed else rp[0 if comp else 1],
            "load": (f"{kg} kg each hand" if each else f"{kg} kg") if kg else "bodyweight",
            "rest_sec": 75 if c["level"] == "beginner" else 120 if comp else 75}


def _fill(slots: list[str], pr: dict, c: dict, seen: dict, per: int) -> list[dict]:
    used, out = set(), []
    for slot in slots[:per]:
        for sl in [slot, "calf", "core", "lateral", "curl"]:
            hit = None
            for kk in range(2):
                a = seen.get(sl, 0) + kk
                x = exercise(sl, pr, c, a)
                if x["name"] not in used:
                    hit, seen[sl] = x, a + 1
                    break
            if hit:
                used.add(hit["name"])
                out.append(hit)
                break
    return out


def week_plan(pr: dict, t: dict, days: int | None = None) -> dict:
    A, c = data.app(), params(pr)
    n = int(min(6, max(2, days or num(pr.get("days_per_week"), 3) or 3)))
    mins = num(pr.get("session_minutes"), 45) or 45
    per = 4 if mins <= 30 else 5 if mins <= 45 else 6
    seen = {}
    plan_days = [{"day": d, "title": title, "focus": A["DAY_FOCUS"][key], "exercises": _fill(A["DAY_SLOTS"][key], pr, c, seen, per)} for d, title, key in A["SPLITS"][str(n)]]
    split = "Full body split" if n <= 3 else "Upper and lower split" if n == 4 else "Push, pull, legs plus upper and lower" if n == 5 else "Push, pull, legs twice a week"
    m = meals(pr, t)
    goal = {"lose_fat": "lose fat while keeping your muscle", "build_muscle": "build muscle and strength", "recomp": "lose fat and build muscle together",
            "performance": "get stronger and fitter for your sport"}.get(pr.get("goal"), "stay strong and healthy")
    return {"summary": f"You train {n} days a week with a {split.lower()} built for a {c['level']} with your equipment. Your meals land on {t.get('kcal')} kcal and {t.get('protein')} g protein a day to help you {goal}.",
            "split": split, "days": plan_days,
            "progression": "When you reach the top of the rep range on every set, add the smallest weight step next time. If a lift stalls for two weeks, drop the weight by 10% and build back up.",
            "meals": m["meals"], "tips": [f"Cardio: {c['cardio']}."] + m["tips"][:2]}


# single sessions by body part (the coach's "give me a chest workout")
FOCUS = {
    "chest": (["push", "push", "press", "triceps", "core"], "Chest workout", "Chest, shoulders and triceps"),
    "back": (["pull", "row", "row", "hinge", "curl"], "Back workout", "Lats, upper back and biceps"),
    "shoulder": (["press", "lateral", "row", "lateral", "core"], "Shoulder workout", "All three heads of the shoulder"),
    "arm": (["curl", "triceps", "curl", "triceps", "push"], "Arm workout", "Biceps and triceps"),
    "leg": (["squat", "hinge", "lunge", "legcurl", "calf"], "Leg workout", "Quads, hamstrings, glutes and calves"),
    "glute": (["hinge", "lunge", "squat", "legcurl", "core"], "Glute workout", "Glutes and hamstrings"),
    "core": (["core", "core", "core", "core"], "Core workout", "Abs and deep core"),
    "full": (["squat", "push", "row", "hinge", "press", "core"], "Full body workout", "Every major muscle"),
    "upper": (["push", "row", "press", "pull", "curl", "triceps"], "Upper body workout", "Chest, back, shoulders and arms"),
    "lower": (["squat", "hinge", "lunge", "legcurl", "calf", "core"], "Lower body workout", "Quads, hamstrings, glutes and calves"),
    "push": (["push", "press", "lateral", "triceps", "core"], "Push workout", "Chest, shoulders and triceps"),
    "pull": (["pull", "row", "hinge", "curl", "lateral"], "Pull workout", "Back and biceps"),
}
CORE_MOVES = [("Plank", "30-45 s"), ("Dead bug", "10 each side"), ("Crunch", "15"), ("Leg raise", "12"), ("Russian twist", "20"), ("Mountain climbers", "30 s"),
              ("Side plank", "20-30 s each side"), ("Bicycle crunch", "20")]


def session(focus: str, pr: dict, minutes: int | None = None) -> dict:
    slots, title, what = FOCUS.get(focus, FOCUS["full"])
    c = params(pr)
    per = 4 if (minutes or 45) <= 30 else 5 if (minutes or 45) <= 45 else 6
    if focus == "core":
        k = _seed(pr.get("level"), focus) % len(CORE_MOVES)
        ex = [{"name": n, "sets": 3, "reps": r, "load": "bodyweight", "rest_sec": 45} for n, r in (CORE_MOVES[k:] + CORE_MOVES[:k])[:per]]
    else:
        ex = _fill(slots + ["core"], pr, c, {}, per)
    return {"day": "Extra", "title": title, "focus": what, "exercises": ex}


def crunch(day: dict, minutes: int) -> dict:
    """A shorter version of any workout: 30 minutes keeps the main lifts, 20 pairs them as supersets, 10 is a circuit."""
    ex = [dict(x) for x in (day.get("exercises") or [])]
    m = 30 if minutes >= 25 else 20 if minutes >= 15 else 10
    if m == 30:
        keep, note = ex[:4], "Main lifts only, 3 sets each, 75 s rest."
        for x in keep:
            x["sets"], x["rest_sec"] = min(int(x.get("sets") or 3), 3), min(int(x.get("rest_sec") or 75), 75)
    elif m == 20:
        keep, note = ex[:4], "Two supersets: do A1 then A2 back to back, rest 60 s, 3 rounds; then B1 and B2 the same way."
        for i, x in enumerate(keep):
            x["sets"], x["rest_sec"], x["pair"] = 3, 0 if i % 2 == 0 else 60, ("A" if i < 2 else "B") + str(i % 2 + 1)
    else:
        keep, note = ex[:3], "A circuit: each move for 40 s, 20 s rest, 3 rounds. Lighter weights, good form."
        for x in keep:
            x["sets"], x["reps"], x["rest_sec"] = 3, "40 s", 20
    return {"day": day.get("day", "Today"), "title": f"{day.get('title') or 'Workout'} · {m} min", "focus": day.get("focus", ""), "minutes": m, "note": note, "exercises": keep}


def swap(v: dict, pr: dict) -> dict:
    A, c = data.app(), params(pr)
    name = str(v.get("name") or "")
    slot = next((s for rx, s in A["EX_SLOT_RE"] if rx.search(name)), "core")
    eq = 2 if pr.get("equipment") == "bodyweight" else 1 if pr.get("equipment") == "home_dumbbells" else 0
    opts = A["EX_LIB"][slot][eq]
    i = next((j for j, o in enumerate(opts) if o[0].lower() != name.lower()), 0)
    x = exercise(slot, pr, c, i)
    if x["name"].lower() == name.lower():   # the injury rule picked the same move: use the other option
        x = exercise(slot, pr, c, i + 1)
    return {"name": x["name"], "sets": v.get("sets") or x["sets"], "reps": v.get("reps") or x["reps"], "load": x["load"], "rest_sec": v.get("rest_sec") or x["rest_sec"],
            "why": "It trains the same muscles with the equipment you have" + (", and it is kinder to your " + str(pr.get("injuries")) if pr.get("injuries") else "") + "."}


# ---------------- meals ----------------
# per serving [kcal, protein, carbs, fat], diet, serving (unit, amount), most servings, step, meals, role
EXTRA_FOODS = [
    ("idli", "Idli", [120, 4, 25, 0.5], "vegan", ("x", 2), 3, 0.5, "B", "carb"), ("dosa", "Plain dosa", [170, 4, 28, 4.5], "vegan", ("x", 1), 3, 1, "BD", "carb"),
    ("upma", "Upma", [230, 5, 35, 8], "vegan", ("bowl", 1), 2, 0.5, "B", "carb"), ("bread", "Whole wheat bread", [140, 6, 24, 2], "vegan", ("slices", 2), 3, 0.5, "BS", "carb"),
    ("pb", "Peanut butter", [95, 4, 3, 8], "vegan", ("tbsp", 1), 3, 1, "BS", "fat"), ("whey", "Whey protein", [120, 24, 3, 1.5], "veg", ("scoop", 1), 1.5, 0.5, "SB", "protein"),
    ("greek", "Greek yogurt", [145, 15, 6, 6], "veg", ("g", 150), 2, 0.5, "SB", "protein"), ("quinoa", "Quinoa (cooked)", [180, 6.6, 32, 2.9], "vegan", ("g", 150), 2, 0.5, "LD", "carb"),
    ("sweetpotato", "Sweet potato", [130, 2.4, 30, 0.2], "vegan", ("g", 150), 2, 0.5, "LD", "carb"), ("apple", "Apple", [95, 0.5, 25, 0.3], "vegan", ("x", 1), 2, 1, "S", "fruit"),
    ("almonds", "Almonds", [115, 4.2, 4.3, 10], "vegan", ("g", 20), 2, 0.5, "S", "fat"), ("eggwhite", "Egg whites", [68, 14, 1, 0.2], "egg", ("x", 4), 2, 0.5, "BS", "protein"),
    ("chilla", "Moong dal chilla", [200, 12, 28, 4], "vegan", ("x", 2), 2, 0.5, "B", "protein"), ("buttermilk", "Buttermilk", [40, 2, 5, 1], "veg", ("ml", 250), 2, 1, "LS", "veg"),
    ("plantprotein", "Plant protein powder", [120, 22, 4, 2], "vegan", ("scoop", 1), 1.5, 0.5, "SB", "protein"),
    ("tofuscramble", "Tofu scramble", [160, 16, 4, 9], "vegan", ("g", 150), 2, 0.5, "B", "protein"),
    ("soymilk", "Soy milk", [100, 7, 8, 4], "vegan", ("ml", 250), 2, 0.5, "BS", "protein"), ("hummus", "Hummus", [85, 4, 7, 5], "vegan", ("g", 50), 2, 0.5, "S", "fat"),
]
ROLE = {"oats": "carb", "poha": "carb", "rice": "carb", "roti": "carb", "potato": "carb", "banana": "fruit", "dal": "protein", "chana": "protein", "soya": "protein",
        "tofu": "protein", "sattu": "protein", "peanuts": "fat", "milk": "protein", "curd": "protein", "paneer": "protein", "eggs": "protein", "chicken": "protein",
        "fish": "protein", "veg": "veg", "oil": "fat"}
DIET_OK = {"vegan": {"vegan"}, "veg": {"vegan", "veg"}, "egg": {"vegan", "veg", "egg"}, "nonveg": {"vegan", "veg", "egg", "nonveg"}}
TYPE_RANK = {"vegan": 0, "veg": 1, "egg": 2, "nonveg": 3}


def diet_kind(diet: str | None) -> str:
    return {"vegan": "vegan", "vegetarian": "veg", "eggetarian": "egg"}.get(diet or "any", "nonveg")


def catalogue() -> list[dict]:
    rows = [{"id": f["id"], "name": f["name"], "n": f["n"], "diet": f["diet"], "unit": tuple(f["unit"]), "max": f["max"], "step": f["step"],
             "meals": "".join(f["meals"]), "role": ROLE.get(f["id"], "carb")} for f in data.app()["BUDGET_FOODS"]]
    for r in rows:
        if r["id"] == "oil":
            r["max"] = 2   # per meal: fat comes from the foods first, not from extra oil
    rows += [{"id": i, "name": n, "n": v, "diet": d, "unit": u, "max": mx, "step": st, "meals": ms, "role": ro} for i, n, v, d, u, mx, st, ms, ro in EXTRA_FOODS]
    return rows


def _qty(f: dict, s: float) -> str:
    u, a = f["unit"]
    amt = s * a
    amt_s = f"{amt:g}"
    if u == "x":
        return f"{amt_s} {'piece' if amt == 1 else 'pieces'}"
    if u in ("bowl", "scoop"):
        return f"{amt_s} {u}{'' if amt == 1 else 's'}"
    if u == "slices":
        return f"{amt_s} slice{'' if amt == 1 else 's'}"
    return f"{r0(amt)} {u}" if u.startswith(("g", "ml")) else f"{amt_s} {u}"


def _pick(pool: list[dict], role: str, meal: str, seed: int, avoid: set, prefer=None):
    c = [f for f in pool if f["role"] == role and meal in f["meals"] and f["id"] not in avoid]
    if prefer:
        c = sorted(c, key=lambda f: -prefer(f))[:3] or c
    return c[seed % len(c)] if c else None


def meals(pr: dict, t: dict, kind: str | None = None, seed_extra: str = "", exclude: set | None = None, carb_role: str = "carb") -> dict:
    """One day of meals that hits the targets. exclude: food ids to leave out (Jain, keto, budget...);
    carb_role="fat" puts nuts and seeds where the rice or roti would go (keto)."""
    kind = kind or diet_kind(pr.get("diet"))
    ok = DIET_OK.get(kind, DIET_OK["nonveg"])
    dislikes = str(pr.get("dislikes") or "").lower()
    ex = exclude or set()
    pool = [f for f in catalogue() if f["diet"] in ok and f["id"] not in ex and not (dislikes and any(w in f["name"].lower() for w in re.findall(r"[a-z]{3,}", dislikes)))]
    seed = _seed(kind, pr.get("goal"), pr.get("weight_kg"), seed_extra)
    dense = (lambda f: f["n"][1] / max(1, f["n"][0])) if kind != "vegan" else (lambda f: f["n"][1])
    plan, used = [], set()
    for i, m in enumerate("BLSD"):
        items = []
        if kind == "nonveg" and m in "LD":
            meat = [f for f in pool if f["diet"] == "nonveg" and m in f["meals"] and f["id"] not in used]
            p = meat[(seed + i) % len(meat)] if meat else None
        else:
            p = _pick(pool, "protein", m, seed + i, used, dense)
        for f in [p, _pick(pool, carb_role, m, seed // 7 + i, used) if carb_role == "carb" else _pick([dict(x, meals="BLSD") for x in pool], carb_role, m, seed // 7 + i, used), _pick(pool, "veg" if m in "LD" else "fruit", m, seed // 13 + i, set())]:
            if f and f not in items:
                items.append(f)
        if m in "LD":
            oil = next((f for f in pool if f["id"] == "oil"), None)
            if oil:
                items.append(oil)
        used.update(f["id"] for f in items if f["role"] == "protein")
        plan.append((m, items))
    flat = [(m, f) for m, items in plan for f in items]
    s = [1.0] * len(flat)
    T = [max(1, t.get("kcal") or 2000), max(1, t.get("protein") or 100), max(1, t.get("carbs") or 200), max(1, t.get("fat") or 60)]
    W = [1.0, 1.8, 0.4, 0.5]

    share = {"B": 0.25, "L": 0.32, "S": 0.13, "D": 0.30}

    def err(sv):
        tot = [sum(sv[j] * flat[j][1]["n"][k] for j in range(len(flat))) for k in range(4)]
        e = sum(W[k] * ((tot[k] - T[k]) / T[k]) ** 2 for k in range(4))
        for m in "BLSD":   # keep each meal near its usual share of the day
            mk = sum(sv[j] * flat[j][1]["n"][0] for j in range(len(flat)) if flat[j][0] == m)
            e += 0.35 * ((mk - share[m] * T[0]) / (share[m] * T[0])) ** 2
        return e

    cur = err(s)
    for _ in range(300):   # coordinate descent over servings, in each food's own step size
        best = None
        for j, (_, f) in enumerate(flat):
            for d in (f["step"], -f["step"]):
                v = round(s[j] + d, 2)
                if v < f["step"] or v > f["max"]:
                    continue
                s2 = s[:]
                s2[j] = v
                e = err(s2)
                if e < cur - 1e-6 and (best is None or e < best[0]):
                    best = (e, j, v)
        if not best:
            break
        cur, s[best[1]] = best[0], best[2]
    out = []
    for m, items in plan:
        rows = [(f, s[j]) for j, (mm, f) in enumerate(flat) if mm == m and f in items]
        tot = [sum(f["n"][k] * sv for f, sv in rows) for k in range(4)]
        typ = max((f["diet"] for f, _ in rows), key=lambda d: TYPE_RANK[d])
        names = [f["name"] for f, _ in rows if f["id"] != "oil"] or [rows[0][0]["name"]]
        title = names[0] + (" with " + " and ".join(n.lower() for n in names[1:]) if len(names) > 1 else "")
        out.append({"meal": MEAL_NAMES[m], "title": title[:80], "type": typ, "items": [{"food": f["name"], "qty": _qty(f, sv), "type": f["diet"], "id": f["id"], "amt": sv * f["unit"][1], "unit": f["unit"][0]} for f, sv in rows],
                    "kcal": r0(tot[0]), "p": r0(tot[1]), "c": r0(tot[2]), "f": r0(tot[3])})
    minor = (num(pr.get("age"), 30) or 30) < 18
    tips = ["Eat protein at every meal: it is the hardest target to hit.", "Drink water through the day and keep meals at regular times.",
            "Eat balanced meals at maintenance. Talk to a parent or doctor before changing your weight." if minor else
            "Lose slowly: about half a kilo a week keeps your muscle." if pr.get("goal") == "lose_fat" else
            "Add weight to the bar a little each week and eat enough to recover." if pr.get("goal") == "build_muscle" else "Keep portions steady and adjust by the weekly weight trend."]
    return {"meals": out, "tips": tips}
