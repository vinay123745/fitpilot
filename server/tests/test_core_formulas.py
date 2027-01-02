"""Calros Core formulas: BMR, calorie floor, 1RM, heart-rate zones, load cap, weight trend, short workouts, coach routing."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app.brain import calc, planner, coach  # noqa: E402
from app import brain  # noqa: E402

M = {"age": 30, "weight_kg": 80, "height_cm": 180, "sex": "male", "goal": "lose_fat", "activity": "light"}
F = {"age": 30, "weight_kg": 50, "height_cm": 155, "sex": "female", "goal": "lose_fat", "activity": "sedentary"}


def test_mifflin():
    assert calc.bmr("male", 80, 180, 30) == 10 * 80 + 6.25 * 180 - 5 * 30 + 5 == 1780
    assert calc.bmr("female", 60, 165, 25) == 600 + 1031.25 - 125 - 161


def test_katch_used_with_body_fat():
    b, name = calc.bmr_best(dict(M, body_fat_pct=20))
    assert name == "Katch-McArdle" and round(b) == round(370 + 21.6 * 64)
    assert calc.bmr_best(M)[1] == "Mifflin-St Jeor"
    assert calc.bmr_best(dict(M, body_fat_pct=90))[1] == "Mifflin-St Jeor"   # not believable: ignored


def test_calorie_floor():
    t = calc.targets(F)
    assert t["kcal"] >= 1200 or t["kcal"] >= t["tdee"] - 10
    assert calc.kcal_floor({"sex": "male", "weight_kg": 60, "height_cm": 170, "age": 30}) >= 1500


def test_one_rep_max():
    assert calc.e1rm(100, 5) == round(100 * (1 + 5 / 30), 1)
    assert calc.brzycki(100, 5) == round(100 * 36 / 32, 1)
    assert calc.e1rm_avg(100, 1) == 100
    assert calc.e1rm_avg(100, 5) == round((calc.e1rm(100, 5) + calc.brzycki(100, 5)) / 2, 1)
    assert calc.load_for(100, .85) == 85.0 and calc.load_for(101, .85) == 85.0


def test_hr_zones():
    assert calc.max_hr(30) == 187
    z = calc.hr_zones(30, 60)
    assert z[1][1] == round(60 + .6 * 127) and z[-1][2] == 187
    assert all(a[2] == b[1] for a, b in zip(z, z[1:]))   # zones meet without gaps
    assert calc.hr_zones(30, 5)[0][1] == round(70 + .5 * 117)   # impossible resting HR → 70


def test_load_cap_and_ema():
    assert calc.capped_increase(100, 130) == 110 and calc.capped_increase(100, 105) == 105 and calc.capped_increase(0, 50) == 50
    e = calc.ema([80, 82, 79, 80], 0.5)
    assert e[0] == 80 and e[1] == 81 and abs(e[-1] - 80) < 1


def test_crunch():
    day = planner.session("full", {"level": "beginner", "equipment": "gym"})
    for m, n in ((30, 4), (20, 4), (10, 3)):
        c = planner.crunch(day, m)
        assert c["minutes"] == m and len(c["exercises"]) <= n and c["note"]
    assert planner.crunch(day, 10)["exercises"][0]["reps"] == "40 s"


def test_coach_routes_new_topics():
    ctx = {"profile": dict(M, level="beginner", days_per_week=4)}
    for q, want in (("what are my heart rate zones", "Karvonen"), ("I only have 20 minutes, quick workout", "20 min"),
                    ("80 kg for 5 reps, what's my 1rm", "Brzycki"), ("I get chest pain while running", "doctor")):
        r = brain.run("coach", {"q": q, "ctx": ctx}, [{"role": "user", "content": q}], "en", force=True)
        assert r and want in r["text"], (q, r)
