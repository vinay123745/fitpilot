"""Body maths: BMI, BMR, daily calories, protein ranges, calories burned, one-rep max, water."""
from __future__ import annotations

ACTIVITY = {"sedentary": 1.2, "light": 1.375, "moderate": 1.55, "very": 1.725}
GOAL_ADJ = {"lose_fat": -0.2, "build_muscle": 0.1, "recomp": -0.05, "maintain": 0.0, "performance": 0.05}


def r0(x) -> int:
    try:
        return int(round(float(x)))
    except (TypeError, ValueError):
        return 0


def num(x, default=None):
    try:
        v = float(x)
        return v if v == v else default
    except (TypeError, ValueError):
        return default


def bmi(w: float, h_cm: float) -> float:
    return round(w / ((h_cm / 100) ** 2), 1) if w and h_cm else 0.0


def bmi_label(b: float) -> str:
    return "below the usual range" if b < 18.5 else "in the usual range" if b < 25 else "a little above the usual range" if b < 30 else "above the usual range"


def bmr(sex: str | None, w: float, h: float, age: float) -> float:
    """Mifflin-St Jeor."""
    return 10 * w + 6.25 * h - 5 * age + (5 if sex == "male" else -161 if sex == "female" else -78)


def katch_mcardle(w: float, body_fat_pct: float) -> float:
    """BMR from lean mass, used when body fat is known."""
    return 370 + 21.6 * w * (1 - body_fat_pct / 100)


def bmr_best(pr: dict) -> tuple[float, str]:
    """Katch-McArdle when a believable body-fat % is known, otherwise Mifflin-St Jeor."""
    w, h, age = num(pr.get("weight_kg"), 70), num(pr.get("height_cm"), 170), num(pr.get("age"), 30)
    bf = num(pr.get("body_fat_pct"))
    if bf and 3 <= bf <= 60:
        return katch_mcardle(w, bf), "Katch-McArdle"
    return bmr(pr.get("sex"), w, h, age), "Mifflin-St Jeor"


def kcal_floor(pr: dict) -> int:
    """Lowest daily calories Calros will ever suggest: 1,200 for women, 1,500 for men, and never below BMR."""
    base = 1200 if pr.get("sex") == "female" else 1500 if pr.get("sex") == "male" else 1350
    return int(max(base, bmr_best(pr)[0]))


def targets(pr: dict) -> dict:
    """Daily calories and macros, the same way the server's nutrition module does it."""
    w, h, age = num(pr.get("weight_kg"), 70), num(pr.get("height_cm"), 170), num(pr.get("age"), 30)
    b = bmr_best(pr)[0]
    tdee = b * ACTIVITY.get(pr.get("activity") or "light", 1.375)
    adj = GOAL_ADJ.get(pr.get("goal"), 0.0)
    if age < 18:
        adj = max(adj, 0.0)
    kcal = tdee * (1 + adj)
    if pr.get("goal") == "lose_fat":
        kcal = max(kcal, tdee - 600, 1300 if pr.get("sex") == "female" else 1500)
    kcal = max(kcal, min(kcal_floor(pr), tdee))   # never below the safe floor (unless maintenance itself is lower)
    protein = w * (2.0 if pr.get("goal") in ("lose_fat", "recomp", "build_muscle") else 1.6)
    fat = kcal * 0.27 / 9
    carbs = max(0.0, (kcal - protein * 4 - fat * 9) / 4)
    return {"kcal": r0(kcal / 10) * 10, "protein": r0(protein), "carbs": r0(carbs), "fat": r0(fat), "tdee": r0(tdee), "bmr": r0(b)}


def burn(met: float, kg: float, minutes: float) -> int:
    return r0(met * 3.5 * kg / 200 * minutes)


def e1rm(kg: float, reps: int) -> float:
    """Epley one-rep max."""
    return round(kg * (1 + reps / 30), 1) if reps > 1 else kg


def brzycki(kg: float, reps: int) -> float:
    """Brzycki one-rep max (most accurate at low reps; not used past 12 reps)."""
    if reps <= 1:
        return kg
    return round(kg * 36 / (37 - min(reps, 12)), 1)


def e1rm_avg(kg: float, reps: int) -> float:
    """The mean of Epley and Brzycki; sets of more than 12 reps are too far from a max to estimate well."""
    return round((e1rm(kg, reps) + brzycki(kg, reps)) / 2, 1)


def load_for(one_rm: float, pct: float, step: float = 2.5) -> float:
    return round(one_rm * pct / step) * step


def max_hr(age: float) -> int:
    """Tanaka: 208 - 0.7 × age."""
    return r0(208 - 0.7 * age)


def hr_zones(age: float, resting: float | None = None) -> list[tuple[str, int, int]]:
    """Five training zones by the Karvonen (heart-rate reserve) method; resting 70 bpm if unknown."""
    mx, rest = max_hr(age), resting if resting and 35 <= resting <= 110 else 70
    res = mx - rest
    bands = [("Zone 1 · recovery", .50, .60), ("Zone 2 · easy / fat-burning", .60, .70), ("Zone 3 · steady", .70, .80),
             ("Zone 4 · threshold", .80, .90), ("Zone 5 · max effort", .90, 1.0)]
    return [(n, r0(rest + lo * res), r0(rest + hi * res)) for n, lo, hi in bands]


def capped_increase(last: float, proposed: float, share: float = 0.10) -> float:
    """Weekly load (weight, volume, distance or steps) never jumps more than 10% over last week."""
    if not last or last <= 0:
        return proposed
    return min(proposed, round(last * (1 + share), 1))


def ema(values: list[float], alpha: float = 0.1) -> list[float]:
    """Exponential moving average: the weight trend without daily water swings."""
    out: list[float] = []
    for v in values:
        out.append(v if not out else round(out[-1] + alpha * (v - out[-1]), 2))
    return out


def water_litres(kg: float) -> float:
    return round(max(2.0, kg * 0.033), 1)
