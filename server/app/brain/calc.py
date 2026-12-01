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
    return 10 * w + 6.25 * h - 5 * age + (5 if sex == "male" else -161 if sex == "female" else -78)


def targets(pr: dict) -> dict:
    """Daily calories and macros, the same way the server's nutrition module does it."""
    w, h, age = num(pr.get("weight_kg"), 70), num(pr.get("height_cm"), 170), num(pr.get("age"), 30)
    b = bmr(pr.get("sex"), w, h, age)
    tdee = b * ACTIVITY.get(pr.get("activity") or "light", 1.375)
    adj = GOAL_ADJ.get(pr.get("goal"), 0.0)
    if age < 18:
        adj = max(adj, 0.0)
    kcal = tdee * (1 + adj)
    if pr.get("goal") == "lose_fat":
        kcal = max(kcal, tdee - 600, 1300 if pr.get("sex") == "female" else 1500)
    protein = w * (2.0 if pr.get("goal") in ("lose_fat", "recomp", "build_muscle") else 1.6)
    fat = kcal * 0.27 / 9
    carbs = max(0.0, (kcal - protein * 4 - fat * 9) / 4)
    return {"kcal": r0(kcal / 10) * 10, "protein": r0(protein), "carbs": r0(carbs), "fat": r0(fat), "tdee": r0(tdee), "bmr": r0(b)}


def burn(met: float, kg: float, minutes: float) -> int:
    return r0(met * 3.5 * kg / 200 * minutes)


def e1rm(kg: float, reps: int) -> float:
    return round(kg * (1 + reps / 30), 1) if reps > 1 else kg


def water_litres(kg: float) -> float:
    return round(max(2.0, kg * 0.033), 1)
