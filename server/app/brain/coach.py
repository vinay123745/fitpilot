"""Calros's coach chat without outside AI.

Order: safety first, then what the person is asking (intent model + clear phrases), then an answer built from their
own numbers, the plan generators, the food table, the exercise library or the knowledge base. Follow-ups such as
"make it 3 days" reuse the last request with the new detail.
"""
from __future__ import annotations

import re

from . import calc, data, foodlog, kb, planner
from .nlp import IntentModel, TfIdf, char_grams, first_number, norm, tokens

SEEDS = {
    "greet": ["hi", "hello", "hey coach", "good morning", "namaste", "hii", "good evening", "yo", "hello coach how are you"],
    "thanks": ["thanks", "thank you", "thanks a lot", "great thanks", "awesome", "ok thanks", "shukriya", "dhanyavad", "nice", "cool got it"],
    "identity": ["who are you", "what can you do", "are you a real person", "are you ai", "help me", "what can i ask you", "how does this coach work"],
    "calories": ["how many calories left", "calories remaining today", "how much can i eat today", "am i over my calories", "my calorie target", "kcal left",
                 "kitni calorie bachi", "how many calories should i eat", "daily calorie need", "calories for weight loss"],
    "protein": ["how much protein do i need", "protein left today", "did i hit my protein", "am i eating enough protein", "my protein target", "protein kitna chahiye",
                "how to hit protein goal", "protein per day", "protein for muscle gain"],
    "meal": ["what should i eat now", "what to eat for dinner", "meal idea", "suggest a dinner", "what should i eat for lunch", "kya khau", "dinner ideas",
             "what to eat tonight", "lunch ideas", "suggest something to eat", "i am hungry what to eat"],
    "food_info": ["calories in banana", "how many calories in roti", "protein in paneer", "nutrition of dal", "how much protein in egg", "is rice healthy",
                  "calories in 2 roti", "how many calories in a dosa", "kcal in samosa", "macros of chicken breast"],
    "workout_today": ["what is my workout today", "todays workout", "what should i train today", "is today a rest day", "aaj ka workout", "which exercises today",
                      "what do i do at gym today", "my training today"],
    "workout_plan": ["make me a workout plan", "give me a gym routine", "4 day workout split", "weekly workout plan", "push pull legs plan", "beginner workout plan",
                     "home workout plan for 3 days", "create a training program", "workout schedule", "gym plan for weight loss", "5 day split", "full body routine 3 days a week",
                     "workout plan for muscle gain", "exercise plan", "mujhe workout plan do"],
    "body_workout": ["chest workout", "back workout", "leg day exercises", "arm workout", "shoulder workout", "abs workout", "glute workout", "best exercises for biceps",
                     "triceps exercises", "workout for legs at home", "core exercises", "full body workout", "exercises for bigger chest", "upper body workout"],
    "howto": ["how to do squats", "deadlift form", "bench press technique", "muscles worked by lunges", "how do i do a push up", "proper form for rows",
              "what muscles does plank work", "how to do pull ups", "squat kaise kare"],
    "swap": ["alternative to squats", "replace bench press", "substitute for deadlift", "i cant do pull ups what instead", "swap lunges", "instead of leg press",
             "exercise to replace", "replacement for overhead press"],
    "diet_plan": ["diet plan for weight loss", "meal plan", "diet chart", "vegetarian diet plan", "diet plan to gain weight", "give me a diet plan", "full day meal plan",
                  "what should i eat in a day", "indian diet plan", "vegan meal plan", "keto diet plan", "diet plan for muscle gain"],
    "budget": ["cheap diet", "budget meal plan", "low cost protein", "diet on a budget", "cheap high protein foods", "student diet", "affordable diet plan"],
    "pr": ["my personal records", "how strong am i", "my best lifts", "am i getting stronger", "strength progress", "my prs"],
    "sleep": ["how is my sleep", "how much did i sleep", "my sleep average", "am i sleeping enough"],
    "water": ["how much water today", "did i drink enough water", "my water intake today", "water left"],
    "progress": ["how am i doing", "review my week", "am i on track", "my progress", "how is my week going", "weekly summary", "how is my weight"],
    "calc_1rm": ["what is my one rep max", "i lifted 80 kg for 5 reps", "calculate my max", "1rm calculator", "estimate my max bench"],
    "calc_burn": ["calories burned running 30 minutes", "how many calories does walking burn", "calories burned in cycling", "how much do i burn in gym"],
    "bmi": ["what is my bmi", "calculate my bmi", "am i overweight", "is my weight healthy", "my bmr", "my tdee", "maintenance calories"],
}
FIT_WORDS = re.compile(r"\b(gym|workout|exercis|train|lift|squat|deadlift|bench|push|pull|run|walk|cardio|steps|muscle|fat|weight|kg|calori|kcal|protein|carb|diet|meal|eat|food|"
                       r"breakfast|lunch|dinner|snack|sleep|water|abs|belly|chest|back|leg|arm|shoulder|bicep|tricep|glute|core|plank|yoga|stretch|supplement|whey|creatine|"
                       r"vitamin|bmi|bulk|cut|lean|tone|health|fit|body|sore|rest|rep|set|plan|routine|split|roti|rice|dal|paneer|egg|chicken|veg|vegan|khana|wajan|neend|paani|"
                       r"fast|sugar|macro|grocery|kirana|shopping|prep|jaggery|gur|tired|energy|fatigue|posture|stamina|endurance|weak|nutri|recipe|cook|milk|curd|fruit|snack|drink|tea|coffee|bmr|tdee|metabol)", re.I)
CRISIS = re.compile(r"\b(kill myself|suicid|end my life|want to die|self[- ]?harm|hurt myself|cut myself)\b", re.I)
ED = re.compile(r"\b(starv|stop eating|not eat(ing)? for days|throw(ing)? up after|purg|make myself (sick|vomit)|laxative|anorexi|bulimi|binge and purge|eat (under|less than) [0-9]{3} ?(kcal|cal))\b", re.I)
MEDICAL = re.compile(r"\b(chest pain|faint|dizz|heart (problem|condition|disease|attack|racing|pain)|palpitation|blood pressure|bp\b|diabet|sugar level|thyroid|pregnan|breastfeed|surgery|medicin|tablet|asthma|kidney|liver|injur|"
                     r"fracture|sprain|swollen|swelling|numb|tingl|pain|hurts?|dard|chot)", re.I)
DIET_COND = re.compile(r"diabet|sugar (patient|problem|level)|blood sugar|\bpco[sd]\b|thyroid|blood pressure|\bbp\b|hypertension|cholesterol|pregnan|breastfeed|expecting", re.I)
FOODY = re.compile(r"\b(diet|eat|eating|food|foods|meal|meals|khana|khaye|nutrition|breakfast|lunch|dinner|snack|rice|roti|fruit|sugar|salt)\b", re.I)
BODY = {"chest": r"chest|pec", "back": r"\bback\b|lats?\b", "shoulder": r"shoulder|delt", "arm": r"\barms?\b|bicep|tricep", "leg": r"\blegs?\b|quad|hamstring|calf|calves",
        "glute": r"glute|butt|hips?\b", "core": r"\babs\b|\bcore\b|six pack|belly", "upper": r"upper body", "lower": r"lower body", "push": r"\bpush day\b", "pull": r"\bpull day\b",
        "full": r"full body|whole body"}
_model = _kb = _ex = None


def _models():
    global _model, _kb, _ex
    if _model is None:
        _model = IntentModel(SEEDS)
        _kb = TfIdf().fit([" ".join(q) for _, q, _ in kb.KB])
        ex = data.exercises()
        _ex = (ex, TfIdf(char_grams).fit([e["n"] for e in ex]))
    return _model, _kb, _ex


# ---------------- the person's numbers ----------------
class Person:
    def __init__(self, ctx: dict):
        self.ctx = ctx if isinstance(ctx, dict) else {}
        self.pr = dict(self.ctx.get("profile") or {})
        t = self.ctx.get("targets") or {}
        auto = calc.targets(self.pr)
        self.t = {k: t.get(k) or auto[k] for k in ("kcal", "protein", "carbs", "fat")}
        self.t.update({"tdee": auto["tdee"], "bmr": auto["bmr"]})
        self.today = self.ctx.get("today") or {}
        self.age = calc.num(self.pr.get("age"), 30) or 30
        self.minor = self.age < 18
        self.w = calc.num(self.pr.get("weight_kg"), 70) or 70

    def fill(self, s: str) -> str:
        b = calc.bmi(self.w, calc.num(self.pr.get("height_cm"), 0) or 0)
        vals = {"kcal": f"{calc.r0(self.t['kcal']):,}", "protein": calc.r0(self.t["protein"]), "carbs": calc.r0(self.t["carbs"]), "fat": calc.r0(self.t["fat"]),
                "tdee": f"{self.t['tdee']:,}", "bmr": f"{self.t['bmr']:,}", "water": calc.water_litres(self.w), "bmi": b or "not known yet",
                "bmi_label": calc.bmi_label(b) if b else "add your height in Settings"}
        return re.sub(r"\{(\w+)\}", lambda m: str(vals.get(m.group(1), m.group(0))), s)


def _params(text: str, p: Person) -> dict:
    """Plan details asked for in the message, layered over the person's profile."""
    pr, s = dict(p.pr), norm(text)
    d = first_number(s, r"(?:day|days|din)\b")
    if d:
        pr["days_per_week"] = int(min(6, max(2, d)))
    m = first_number(s, r"(?:min|mins|minute|minutes)\b")
    if m:
        pr["session_minutes"] = int(m)
    if re.search(r"no equipment|without equipment|body ?weight|no gym|without gym|at home(?! with dumbbells)|home workout|ghar", s):
        pr["equipment"] = "bodyweight" if not re.search(r"dumbbell", s) else "home_dumbbells"
    elif re.search(r"dumbbell", s):
        pr["equipment"] = "home_dumbbells"
    elif re.search(r"\bgym\b", s):
        pr["equipment"] = "full_gym"
    if re.search(r"lose|loss|fat|cut|slim|lean|patla|belly", s):
        pr["goal"] = "lose_fat"
    elif re.search(r"gain weight|weight gain|gain|bulk|mass|size|bigger|skinny|thin|muscle gain|build muscle|gain muscle|motapa badhana", s):
        pr["goal"] = "build_muscle"
    if re.search(r"\bbeginner|new to|first time|starting", s):
        pr["training_years"], pr["level"] = 0.3, "beginner"
    elif re.search(r"\badvanced\b", s):
        pr["training_years"], pr["level"] = 5, "advanced"
    elif re.search(r"\bintermediate\b", s):
        pr["training_years"], pr["level"] = 2, "intermediate"
    if re.search(r"\bvegan\b", s):
        pr["diet"] = "vegan"
    elif re.search(r"non ?veg|chicken|fish|meat", s):
        pr["diet"] = "non_vegetarian"
    elif re.search(r"egg", s) and re.search(r"veg", s):
        pr["diet"] = "eggetarian"
    elif re.search(r"\bveg\b|vegetarian|shakahari", s):
        pr["diet"] = "vegetarian"
    inj = re.search(r"(knee|back|shoulder|wrist|elbow|ankle|hip|neck)\s*(?:pain|injury|problem|issue)|(?:bad|sore|injured)\s+(knee|back|shoulder|wrist|elbow|ankle|hip|neck)", s)
    if inj:
        pr["injuries"] = inj.group(1) or inj.group(2)
    if p.minor and pr.get("goal") == "lose_fat":
        pr["goal"] = "maintain"
    return pr


def _ex_line(x: dict) -> str:
    load = "" if not x.get("load") or x["load"] == "bodyweight" else f", {x['load']}"
    return f"- {x['name']}: {x['sets']} × {x['reps']}{load}, rest {x['rest_sec']} s"


# ---------------- answers ----------------
def a_workout_plan(text, p):
    pr = _params(text, p)
    t = calc.targets(pr) if pr != p.pr else p.t
    w = planner.week_plan(pr, t)
    eq = {"full_gym": "gym", "home_dumbbells": "home with dumbbells", "bodyweight": "home, no equipment"}.get(pr.get("equipment"), "gym")
    L = [f"**Your {len(w['days'])}-day plan: {w['split'].lower()}** ({eq}, {planner.level_of(pr)})", ""]
    for d in w["days"]:
        L.append(f"**{d['day']}: {d['title']}** ({d['focus']})")
        L += [_ex_line(x) for x in d["exercises"]]
        L.append("")
    c = planner.params(pr)
    L += [f"Warm up for 5-10 minutes first. Stop each set with 1-3 reps left.", f"Cardio: {c['cardio']}.", w["progression"],
          "Your saved plan, with videos and form guides for every exercise, is in My Plan."]
    return "\n".join(L), 0.9


def a_body(text, p):
    s = norm(text)
    focus = next((k for k, rx in BODY.items() if re.search(rx, s)), "full")
    pr = _params(text, p)
    sess = planner.session(focus, pr, calc.num(pr.get("session_minutes"), 45))
    L = [f"**{sess['title']}** ({sess['focus']})"] + [_ex_line(x) for x in sess["exercises"]]
    L += ["", "Warm up first with 2 light sets of the first exercise. Train this area twice a week, and add weight or reps when every set feels doable."]
    if focus == "core":
        L.append("A strong core won't show until body fat comes down, so keep the food side going too.")
    return "\n".join(L), 0.85


def a_today(text, p):
    days = p.ctx.get("plan_days") or []
    import datetime
    wd = planner.WEEK[datetime.date.today().weekday()]
    hit = next((d for d in days if str(d).startswith(wd + ":")), None)
    if hit:
        title, _, rest = str(hit).partition("(")
        return f"Today is **{title.split(':', 1)[1].strip()}**. Exercises: {rest.rstrip(')')}.\nWarm up for 5 minutes, then open My Plan and tap Start to follow it set by set.", 0.9
    if days:
        return f"Today is a rest day in your plan. A 20-30 minute walk and some stretching is plenty.\nYour training days: {', '.join(str(d).split(':')[0] for d in days)}.", 0.9
    return "You don't have a plan yet. Open My Plan to build one, or ask me: \"make me a 4 day gym plan\".", 0.8


def a_calories(text, p):
    eaten, burned = calc.num(p.today.get("eaten_kcal"), 0), calc.num(p.today.get("burned_kcal"), 0)
    left = calc.r0(p.t["kcal"] - eaten + burned)
    L = [f"Your daily target is **{calc.r0(p.t['kcal']):,} kcal** (maintenance is about {p.t['tdee']:,})."]
    if eaten or burned:
        L.append(f"Today: {calc.r0(eaten):,} kcal eaten, {calc.r0(burned):,} burned in exercise.")
        L.append(f"That leaves **{left:,} kcal** for today." if left >= 0 else f"You're {-left:,} kcal over today. One day doesn't undo a week: go back to normal at your next meal.")
    else:
        L.append("Nothing logged yet today: write your first meal in the journal and I'll keep count.")
    return "\n".join(L), 0.9


def a_protein(text, p):
    got = calc.num(p.today.get("protein_g"), 0)
    need = max(0, calc.r0(p.t["protein"] - got))
    dk = planner.diet_kind(p.pr.get("diet"))
    foods = {"vegan": "tofu, soya chunks, dal, chana or peanuts", "veg": "paneer, curd, Greek yogurt, soya chunks, dal or milk",
             "egg": "eggs, paneer, curd, soya chunks or dal"}.get(dk, "chicken, fish, eggs, curd or dal")
    L = [f"Your protein target is **{calc.r0(p.t['protein'])} g a day** (about {round(p.t['protein'] / p.w, 1)} g per kg)."]
    if got:
        L.append(f"You've had {calc.r0(got)} g today, so **{need} g** is left." if need else "You've hit it for today. Nice work.")
    if need or not got:
        L += ["Easy ways to get there:", f"- Build each meal around {foods}.", "- Aim for 25-40 g at each of 3-4 meals.", "- A shake or Greek yogurt closes a gap fast."]
    return "\n".join(L), 0.9


def a_meal(text, p):
    s = norm(text)
    left = calc.r0(p.t["kcal"] - calc.num(p.today.get("eaten_kcal"), 0) + calc.num(p.today.get("burned_kcal"), 0))
    pleft = max(0, calc.r0(p.t["protein"] - calc.num(p.today.get("protein_g"), 0)))
    which = "B" if re.search(r"breakfast|nashta|morning", s) else "L" if re.search(r"lunch|dopahar", s) else "S" if re.search(r"snack|evening|hungry", s) else "D"
    if re.search(r"before (gym|workout|training)|pre workout", s):
        return p.fill(next(a for i, _, a in kb.KB if i == "pre_workout_meal")), 0.9
    if re.search(r"after (gym|workout|training)|post workout", s):
        return p.fill(next(a for i, _, a in kb.KB if i == "post_workout_meal")), 0.9
    m = planner.meals(_params(text, p), p.t, seed_extra=text)["meals"]
    pick = next(x for x in m if x["meal"] == planner.MEAL_NAMES[which])
    L = [f"You have about **{max(0, left):,} kcal** and **{pleft} g protein** left today." if left > 0 else "You're at your calories for today, so keep this one light and high in protein.",
         f"**{pick['meal']} idea: {pick['title']}** ({pick['kcal']} kcal, {pick['p']} g protein)"]
    L += [f"- {i['food']}: {i['qty']}" for i in pick["items"]]
    L.append("Log it in the journal after you eat and I'll update your numbers.")
    return "\n".join(L), 0.85


def a_food_info(text, p):
    s = re.sub(r"^(how many|how much|what are the|what is the|tell me)\s+", "", norm(text))
    s = re.sub(r"\b(calories|calorie|kcal|cal|protein|carbs|fat|macros|nutrition|in|of|does|have|has|contain|is|healthy|good|for me|a|an|there)\b", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    if s and not re.search(r"\d|\b(a|one|two|three|half|bowl|plate|glass|cup|piece|slice|scoop)\b", s):
        per100 = foodlog.match_table(s)
        if per100 and (not (per100[7] or {}).get("piece") or re.search(r"\bprotein\b", norm(text))):
            s = "100 g " + s   # no amount given: per 100 g for foods eaten by weight, and for protein questions
    f = (foodlog.table_food(s) or foodlog.guess_food(s)) if s else None
    if not f:
        return None, 0.0
    good = "high in protein" if f["p"] * 4 > f["kcal"] * 0.25 else "mostly carbs" if f["c"] * 4 > f["kcal"] * 0.55 else "fairly high in fat" if f["f"] * 9 > f["kcal"] * 0.45 else "a mix of carbs, protein and fat"
    L = [f"**{f['name']}, {f['qty']}**: {f['kcal']} kcal, {f['p']} g protein, {f['c']} g carbs, {f['f']} g fat.", f"It's {good}."]
    if f["confidence"] != "high":
        L.append("This is the closest match in the food tables. Add a weight in grams for a sharper number.")
    if re.search(r"healthy|good|bad", norm(text)):
        L.append("Any food fits in portions: what matters is your day's total and enough protein.")
    return "\n".join(L), 0.85 if f["confidence"] == "high" else 0.6


def _find_exercise(s: str):
    A = data.app()
    hits = [(len(m.group()), i) for i, (rx, _, _) in enumerate(A["FORM_LIB"]) for m in [rx.search(s)] if m]
    if hits:   # the most specific match wins: "split squat" over "squat"
        i = max(hits)[1]
        _, steps, avoid = A["FORM_LIB"][i]
        return {"name": None, "steps": steps, "avoid": avoid, "main": A["MOVE_INFO"][i][1], "also": A["MOVE_INFO"][i][2]}
    _, _, (ex, idx) = _models()
    hit = idx.search(s, 1)
    if hit and hit[0][1] >= 0.35:
        e = ex[hit[0][0]]
        return {"name": e["n"], "steps": e.get("st", [])[:5], "avoid": None, "main": [m.title() for m in e.get("m1", [])], "also": [m.title() for m in e.get("m2", [])]}
    return None


def a_howto(text, p):
    s = re.sub(r"\b(how to do|how do i do|how do i|how to|proper form for|form for|technique|muscles worked by|what muscles does|which muscle|kaise kare|work|works|a|an|the|correct|right)\b", " ", norm(text)).strip()
    e = _find_exercise(s or norm(text))
    if not e:
        return None, 0.0
    name = e["name"] or s.strip().capitalize() or "This exercise"
    L = [f"**{name}**"]
    if e["main"]:
        L.append(f"Works: {', '.join(e['main'])}" + (f" (also {', '.join(e['also'])})" if e["also"] else "") + ".")
    L += [f"{i + 1}. {st}" for i, st in enumerate(e["steps"])]
    if e["avoid"]:
        L.append(f"Avoid: {e['avoid']}")
    L.append("Every exercise in My Plan has a moving picture and this form guide.")
    return "\n".join(L), 0.85


def a_swap(text, p):
    s = re.sub(r"\b(alternative|alternatives|replace|replacement|substitute|swap|instead of|instead|for|to|i cant do|i can't do|what|exercise|an|a|the)\b", " ", norm(text)).strip()
    if not s:
        return None, 0.0
    pr = _params(text, p)
    x = planner.swap({"name": s}, pr)
    A = data.app()
    slot = next((sl for rx, sl in A["EX_SLOT_RE"] if rx.search(s)), None)
    if not slot:
        return None, 0.0
    eq = 2 if pr.get("equipment") == "bodyweight" else 1 if pr.get("equipment") == "home_dumbbells" else 0
    others = [o[0] for row in A["EX_LIB"][slot] for o in row if o[0].lower() != s.lower() and o[0] != x["name"]][:3]
    L = [f"Swap **{s}** for **{x['name']}**: {x['sets']} × {x['reps']}" + ("" if x["load"] == "bodyweight" else f", {x['load']}") + ".", x["why"]]
    if others:
        L.append(f"Other options for the same muscles: {', '.join(others)}.")
    L.append("To change it in your plan, open the day in My Plan and tap the exercise's swap button.")
    return "\n".join(L), 0.85


# ---- diet plans that follow what was asked: diet type, calories, style, days, grocery list, budget, health conditions ----
HIGH_CARB = {"rice", "roti", "poha", "oats", "potato", "upma", "idli", "dosa", "bread", "banana", "quinoa", "sweetpotato", "apple"}
COSTLY = {"whey", "plantprotein", "greek", "quinoa", "fish", "almonds", "hummus", "tofu", "tofuscramble", "soymilk"}
ROOT = {"potato", "sweetpotato"}   # Jain meals skip root vegetables (onion and garlic aren't in the foods list)
CONDITION_NOTES = {
    "diabetes": ["Spread carbs evenly over the day and pair them with protein, fibre and vegetables: no big carb-only meals.",
                 "Choose whole grains, dal, chana and vegetables over white rice, maida, sweets and juice. Skip sugary drinks completely.",
                 "Check with your doctor or diabetes educator, especially if you take medicine or insulin: meal timing and carb amounts need to match it."],
    "pcos": ["Steady meals with protein and fibre at each one help appetite and blood sugar.",
             "Strength training 3 times a week and daily walks help PCOS as much as food does.",
             "A doctor or dietitian can check iron, vitamin D and B12 and adjust this to you."],
    "thyroid": ["Eat normal, balanced meals: no special foods are needed for most thyroid conditions.",
                "Take thyroid medicine as your doctor says, usually on an empty stomach, 30-60 minutes before breakfast, and away from calcium or iron.",
                "Weight changes slowly with thyroid problems, so judge by the monthly trend."],
    "bp": ["Keep salt low: less pickle, papad, namkeen, processed and restaurant food. Taste before you add salt.",
           "Plenty of vegetables, fruit, dal and curd helps (these are rich in potassium and calcium).",
           "Keep taking any BP medicine as prescribed and check with your doctor before big diet changes."],
    "cholesterol": ["Swap ghee, butter and fried snacks for small amounts of oil; eat oats, dal, chana and vegetables for fibre.",
                    "Nuts, seeds and fish (if you eat it) a few times a week help.", "Your doctor will tell you whether you need medicine as well."],
    "pregnancy": ["Don't diet while pregnant. In the second and third trimester you need only about 300-350 extra kcal a day, not double portions.",
                  "Folic acid, iron and calcium matter most: dal, green leafy vegetables, milk, curd and eggs if you eat them. Take the supplements your doctor gives you.",
                  "Avoid raw or undercooked eggs, meat and fish, unpasteurised milk, and keep caffeine under 200 mg (about 2 cups of tea or 1 coffee).",
                  "Your doctor or midwife should guide your weight gain and any changes to this plan."],
    "elderly": ["Protein matters even more after 60: about 1.2 g per kg a day, spread over 3-4 meals, helps keep muscle.",
                "Get calcium (milk, curd, paneer, ragi) and vitamin D (sunlight, and a test with your doctor).",
                "Drink water regularly: thirst gets weaker with age. Pair this with strength exercises 2-3 times a week."],
    "runner": ["Runners need more carbs: rice, roti, oats, potatoes and fruit fuel your runs.",
               "Eat a carb-rich meal 2-3 hours before a long run, and carbs with protein within a couple of hours after.",
               "For runs over 60-75 minutes, take water and some quick carbs (a banana or glucose) along."],
}


def diet_req(text: str, p: "Person") -> dict:
    """Everything a diet request asks for, layered over the person's profile."""
    s = norm(text)
    pr = _params(text, p)
    r = {"pr": pr, "kind": planner.diet_kind(pr.get("diet")), "exclude": set(), "carb_role": "carb", "label": None, "notes": [], "cond": None,
         "days": 7 if re.search(r"\b(7|seven) ?days?\b|\bweek(ly)?\b|\bsaptah", s) else 1, "grocery": bool(re.search(r"grocery|shopping list|kirana|what to buy", s)),
         "budget": bool(re.search(r"budget|cheap|low cost|affordable|student|sasta|under (rs|₹|inr)", s))}
    if re.search(r"\bjain\b", s):
        r["kind"], r["label"] = "veg", "Jain"; r["exclude"] |= ROOT
        r["notes"].append("Jain: no root vegetables, onion or garlic; protein comes from dal, chana, paneer, curd, milk and soya.")
    elif re.search(r"sattvic|satvik", s):
        r["kind"], r["label"] = "veg", "sattvic"; r["notes"].append("Sattvic: fresh, simple vegetarian food, no onion, garlic or eggs, with milk, curd, dal, fruit and whole grains.")
    elif re.search(r"\begg(etarian)?\b|\beggs\b", s) and not re.search(r"without eggs?|no eggs?", s):
        r["kind"] = "egg"
    if re.search(r"without eggs?|no eggs?", s) and r["kind"] == "egg":
        r["kind"] = "veg"
    if re.search(r"\bketo\b", s):
        r["exclude"] |= HIGH_CARB | {"dal", "chana", "sattu", "milk", "chilla"}; r["carb_role"] = "fat"; r["label"] = (r["label"] + ", " if r["label"] else "") + "keto"
        r["notes"].append("Keto keeps carbs under about 50 g a day. It works for fat loss only if total calories are in a deficit, and many people find it hard to keep up; a high-protein plan with normal carbs works just as well.")
    elif re.search(r"low ?carb|less carb|no rice|without rice", s):
        r["exclude"] |= {"rice", "poha", "upma", "bread", "potato", "sweetpotato", "idli", "dosa", "quinoa", "banana"}; r["label"] = (r["label"] + ", " if r["label"] else "") + "low-carb"
    if re.search(r"south indian|kerala|tamil|andhra|karnataka", s):
        r["exclude"] |= {"poha", "bread", "oats", "quinoa", "tofuscramble", "hummus"}; r["label"] = "South Indian"
        r["notes"].append("South Indian swaps: idli, dosa or pesarattu for breakfast; rice with sambar, rasam, poriyal and curd; sundal as a snack.")
    if re.search(r"mediterranean", s):
        r["label"] = "Mediterranean-style"; r["notes"].append("Mediterranean-style: lots of vegetables, legumes and whole grains, fish twice a week if you eat it, olive oil as the main fat, nuts as snacks.")
    if r["budget"]:
        r["exclude"] |= COSTLY
    def _cond_food(c):
        if c in ("diabetes", "pcos"):
            r["exclude"] |= {"poha", "bread", "upma", "potato", "banana", "rice"} if c == "diabetes" else {"bread", "potato"}
    for c, rx in (("diabetes", r"diabet|sugar (patient|problem|level)|blood sugar"), ("pcos", r"\bpco[sd]\b"), ("thyroid", r"thyroid|hypothyroid"), ("bp", r"blood pressure|\bbp\b|hypertension"),
                  ("cholesterol", r"cholesterol"), ("pregnancy", r"pregnan|expecting"), ("runner", r"runner|running|marathon|endurance"),
                  ("elderly", r"\b(6\d|7\d|8\d)\s*(year|yr)|senior|elderly|old age|budhe")):
        if re.search(rx, s):
            r["cond"] = c; _cond_food(c); break
    kc = first_number(s, r"(?:kcal|cal|calories|calorie)\b")
    if kc and 1000 <= kc <= 5000:
        r["kcal"] = kc
    pg = first_number(s, r"(?:g|gm|grams?)\s*(?:of\s*)?protein\b")
    if pg and 40 <= pg <= 300:
        r["protein"] = pg
    return r


def _targets_for(r: dict, p: "Person") -> dict:
    pr = r["pr"]
    t = dict(calc.targets(pr) if pr.get("goal") != p.pr.get("goal") else p.t)
    c = r["cond"]
    if c == "pregnancy":
        t["kcal"] = t.get("tdee") or calc.targets(dict(pr, goal="maintain"))["kcal"]
        t["kcal"] = calc.r0(t["kcal"] + 300); t["protein"] = calc.r0(max(70, 1.1 * p.w))
    elif c == "elderly":
        t["protein"] = calc.r0(max(t["protein"] * 0.8, 1.2 * p.w))
    if r.get("kcal"):
        t["kcal"] = r["kcal"]
    if r.get("protein"):
        t["protein"] = r["protein"]
    k, pg = t["kcal"], t["protein"]
    if r["carb_role"] == "fat":
        t["carbs"], t["fat"] = 40, max(40, calc.r0((k - pg * 4 - 160) / 9))
    elif "low-carb" in (r["label"] or ""):
        t["carbs"] = calc.r0(k * 0.22 / 4); t["fat"] = max(30, calc.r0((k - pg * 4 - t["carbs"] * 4) / 9))
    elif c in ("diabetes", "pcos"):
        t["carbs"] = calc.r0(k * 0.35 / 4); t["fat"] = max(30, calc.r0((k - pg * 4 - t["carbs"] * 4) / 9))
    elif c == "runner":
        t["carbs"] = calc.r0(k * 0.55 / 4); t["fat"] = max(30, calc.r0((k - pg * 4 - t["carbs"] * 4) / 9))
    else:
        t["fat"] = calc.r0(k * 0.27 / 9); t["carbs"] = max(60, calc.r0((k - pg * 4 - t["fat"] * 9) / 4))
    return t


DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def a_diet_plan(text, p):
    r = diet_req(text, p)
    if r["cond"] in ("pregnancy",) and p.minor:
        return "Please see a doctor about eating during pregnancy: at your age they'll want to guide it closely.", 0.9
    t = _targets_for(r, p)
    kind_name = {"vegan": "vegan", "veg": "vegetarian", "egg": "vegetarian with eggs"}.get(r["kind"], "non-vegetarian")
    style = f"{r['label']} " if r["label"] else ""
    days = [planner.meals(r["pr"], t, r["kind"], seed_extra=text + str(i), exclude=r["exclude"], carb_role=r["carb_role"]) for i in range(r["days"])]
    L = []
    if r["cond"]:
        L.append({"diabetes": "A diabetes-friendly day", "pcos": "A PCOS-friendly day", "thyroid": "A balanced day for thyroid care", "bp": "A low-salt day for blood pressure",
                  "cholesterol": "A heart-friendly day", "pregnancy": "A day of meals for pregnancy", "elderly": "A day of meals for 60+", "runner": "A runner's day of meals"}[r["cond"]]
                 + f" ({kind_name})")
    if r["grocery"]:
        tot: dict = {}
        for d in days:
            for x in d["meals"]:
                for i in x["items"]:
                    k = (i["food"], i["unit"]); tot[k] = tot.get(k, 0) + i["amt"]
        n = r["days"]
        L.insert(0, f"**Grocery list for {n} day{'s' if n > 1 else ''} of {style}{kind_name} meals** (about {calc.r0(t['kcal']):,} kcal and {calc.r0(t['protein'])} g protein a day)")
        for (food, u), amt in sorted(tot.items(), key=lambda kv: kv[0][0]):
            q = f"{amt:g} {'piece' if amt == 1 else 'pieces'}" if u == "x" else f"{calc.r0(amt):,} {u}" if u.startswith(("g", "ml")) else f"{amt:g} {u}"
            if u.startswith("g") and amt >= 1000:
                q = f"{amt / 1000:.1f} kg" + (" uncooked" if "uncooked" in u else " raw" if "raw" in u else "")
            L.append(f"- {food}: {q}")
        if n == 1:
            L.append("Ask for \"grocery list for a week\" to get 7 days' worth.")
    elif r["days"] > 1:
        L.insert(0, f"**7 days of {style}{kind_name} meals** (about {calc.r0(t['kcal']):,} kcal and {calc.r0(t['protein'])} g protein a day)")
        for name, d in zip(DAYS, days):
            tk = sum(x["kcal"] for x in d["meals"]); tp = sum(x["p"] for x in d["meals"])
            L.append(f"**{name}** ({tk:,} kcal, {tp} g protein)")
            L += [f"- {x['meal']}: {x['title']}" for x in d["meals"]]
        L.append("Ask for any single day and I'll give exact amounts, or open Nutrition & Budget Diet for the full week with quantities.")
    else:
        m = days[0]
        tot = [sum(x[k] for x in m["meals"]) for k in ("kcal", "p", "c", "f")]
        L.append(f"**A day of {style}{kind_name} meals: {tot[0]:,} kcal, {tot[1]} g protein, {tot[2]} g carbs, {tot[3]} g fat** (target {calc.r0(t['kcal']):,} kcal, {calc.r0(t['protein'])} g protein)")
        L.append("")
        for x in m["meals"]:
            L.append(f"**{x['meal']}: {x['title']}** ({x['kcal']} kcal, {x['p']} g protein)")
            L += [f"- {i['food']}: {i['qty']}" for i in x["items"]]
        L += [""] + [f"- {tip}" for tip in m["tips"]]
    if r["budget"]:
        cost = _cost(days)
        if cost:
            L.append(f"Cost: about ₹{cost:,} a day with everyday foods. For a plan inside an exact budget, open Nutrition & Budget Diet → Budget.")
    L += r["notes"] + CONDITION_NOTES.get(r["cond"], [])
    if p.minor:
        L.insert(0, "These meals are at maintenance, which is right while you're still growing.")
    return "\n".join(L).replace("\n\n\n", "\n\n"), 0.9


def _cost(days) -> int:
    price = {f["id"]: f.get("inr") for f in data.app()["BUDGET_FOODS"]}
    unit = {f["id"]: f["unit"][1] for f in data.app()["BUDGET_FOODS"]}
    tot = 0.0
    for d in days:
        for x in d["meals"]:
            for i in x["items"]:
                if price.get(i["id"]) is not None:
                    tot += price[i["id"]] * i["amt"] / unit[i["id"]]
    return calc.r0(tot / max(1, len(days)))


def a_budget(text, p):
    return ("Cheapest protein per rupee in India:\n- Soya chunks: about 52 g protein per 100 g, very low cost.\n- Dal, chana and rajma (with rice or roti).\n- Eggs, if you eat them.\n"
            "- Milk and curd, peanuts, sattu.\nOpen **Nutrition & Budget Diet → Budget** and enter your daily, weekly or monthly budget: it builds a 7-day plan that stays inside it."), 0.85


def a_pr(text, p):
    lifts, best = p.ctx.get("strength_e1rm_kg") or [], p.ctx.get("recent_lifts") or []
    if not lifts and not best:
        return "No lifts logged yet. Follow a workout from My Plan and enter your weights: your records and estimated maxes appear in Strength & PRs.", 0.85
    L = ["Your best estimated one-rep maxes:"] + [f"- {x} kg" for x in lifts[:5]]
    if best:
        L += ["Most recent sets:"] + [f"- {x}" for x in best[:5]]
    L.append("To keep them climbing: add the smallest weight step when every set hits the top of the rep range.")
    return "\n".join(L), 0.85


def a_sleep(text, p):
    avg = p.ctx.get("avg_sleep_h")
    first = f"You've averaged **{avg} hours** a night lately." if avg else "No sleep logged yet: add last night's hours in the Daily Tracker."
    return first + "\n" + p.fill(next(a for i, _, a in kb.KB if i == "sleep_tips")), 0.85


def a_water(text, p):
    g = calc.num(p.today.get("water_glasses"), 0)
    return f"You've had **{calc.r0(g)} glasses** today. Aim for about {calc.water_litres(p.w)} litres (8-10 glasses), more when it's hot or you sweat a lot.\nKeep a bottle in sight and have a glass with each meal.", 0.85


def a_progress(text, p):
    tw = p.pr.get("target_weight_kg")
    L = ["Here's where you stand today:", f"- {calc.r0(calc.num(p.today.get('eaten_kcal'), 0)):,} of {calc.r0(p.t['kcal']):,} kcal, {calc.r0(calc.num(p.today.get('protein_g'), 0))} of {calc.r0(p.t['protein'])} g protein.",
         f"- Steps: {calc.r0(calc.num(p.today.get('steps'), 0)):,}. Water: {calc.r0(calc.num(p.today.get('water_glasses'), 0))} glasses."]
    if tw:
        L.append(f"- Weight: {p.w} kg now, goal {tw} kg.")
    L.append("For the full picture, open Weekly Summary & Plan: it shows your week's averages, your weight trend and next week's targets.")
    return "\n".join(L), 0.75


def a_1rm(text, p):
    s = norm(text)
    kg = first_number(s, r"(?:kg|kgs|kilo)")
    reps = first_number(s, r"(?:reps?|times)")
    if not kg or not reps:
        return "Tell me the weight and reps, for example \"80 kg for 5 reps\", and I'll estimate your one-rep max.", 0.7
    r = int(reps)
    if r > 12:
        return f"{kg:g} kg for {r} reps is too far from a max to estimate well. Test a heavier set of 3-8 reps and tell me the weight and reps.", 0.8
    m = calc.e1rm_avg(kg, r)
    return (f"{kg:g} kg × {r} reps puts your estimated one-rep max at **{m:g} kg** (average of the Epley and Brzycki formulas: {calc.e1rm(kg, r):g} and {calc.brzycki(kg, r):g} kg).\n"
            f"For 5 reps, work around {calc.load_for(m, .85):g} kg; for 8 reps, about {calc.load_for(m, .78):g} kg; for 10 reps, about {calc.load_for(m, .75):g} kg."), 0.9


def a_hr_zones(text, p):
    s = norm(text)
    rest = first_number(s, r"(?:bpm|resting|rhr)")
    rest = rest if rest and 35 <= rest <= 110 else calc.num((p.ctx.get("health") or {}).get("resting_hr"))
    z = calc.hr_zones(p.age, rest)
    L = [f"Your heart-rate zones (age {p.age:g}, max about {calc.max_hr(p.age)} bpm, resting {int(rest) if rest else 70} bpm{'' if rest else ' assumed'}, Karvonen method):"]
    L += [f"- {n}: **{lo}-{hi} bpm**" for n, lo, hi in z]
    L.append("Most cardio should be in Zone 2 (you can still talk in full sentences). Keep Zone 4-5 to 1-2 short interval sessions a week, and raise weekly cardio by no more than 10%.")
    if not rest:
        L.append("Tell me your resting heart rate (check it in bed in the morning) for exact zones.")
    return "\n".join(L), 0.9


def a_quick(text, p):
    s = norm(text)
    mins = first_number(s, r"(?:min|mins|minutes|minute)") or 20
    day = None
    plan = p.ctx.get("plan") or {}
    wd = (p.ctx.get("today") or {}).get("weekday")
    days = [d for d in (plan.get("days") or []) if isinstance(d, dict)]
    if days:
        day = next((d for d in days if wd and str(d.get("day", "")).lower().startswith(str(wd).lower()[:3])), days[0])
    if not day:
        focus = next((f for f in ("upper", "lower", "core", "push", "pull", "legs") if f in s), "full")
        day = planner.session(focus if focus in planner.FOCUS else "full", p.pr)
    c = planner.crunch(day, int(mins))
    L = [f"**{c['title']}**", c["note"]]
    for x in c["exercises"]:
        L.append(f"- {(x.get('pair') + ' · ') if x.get('pair') else ''}{x.get('name')}: {x.get('sets')} × {x.get('reps')}")
    L.append("Warm up for 2-3 minutes first. A short workout done beats a long one skipped.")
    return "\n".join(L), 0.88


def a_burn(text, p):
    s = norm(text)
    ex = foodlog.exercise(s, p.w)
    if not ex:
        return None, 0.0
    return f"{ex['name']} for {ex['minutes']} minutes burns about **{ex['kcal']} kcal** at your weight ({p.w:g} kg).\nLog it in the journal, like \"{ex['minutes']} min {ex['name'].lower()}\", and it's added to today.", 0.85


def a_bmi(text, p):
    h = calc.num(p.pr.get("height_cm"))
    if not h:
        return "Add your height in Settings and I'll work out your BMI.", 0.7
    b = calc.bmi(p.w, h)
    return (f"Your BMI is **{b}**, {calc.bmi_label(b)} (18.5-25 is the usual range). BMI can't tell muscle from fat, so your waist and how your clothes fit matter more.\n"
            f"Your body burns about {p.t['bmr']:,} kcal at rest and about {p.t['tdee']:,} kcal on a normal day. Your target is {calc.r0(p.t['kcal']):,} kcal."), 0.9


SIMPLE = {
    "greet": ("Hi! I'm your Calros coach. Ask me about your workout, meals, calories, protein, sleep, or ask for a plan like \"4 day home workout\" or \"vegetarian diet plan\".", 0.9),
    "thanks": ("You're welcome! Keep it up, and ask me anything whenever you need.", 0.9),
    "identity": ("I'm Calros's coach. I know your plan, your targets and today's log, and I can:\n- Write workout plans and single workouts for any body part.\n- Build diet plans that hit your calories and protein.\n"
                 "- Tell you calories in foods and how to do any exercise.\n- Answer questions on fat loss, muscle, supplements, sleep and more.\nI'm not a doctor, so for pain or medical questions, please see one.", 0.9),
}
HANDLERS = {"workout_plan": a_workout_plan, "body_workout": a_body, "workout_today": a_today, "calories": a_calories, "protein": a_protein, "meal": a_meal,
            "food_info": a_food_info, "howto": a_howto, "swap": a_swap, "diet_plan": a_diet_plan, "budget": a_budget, "pr": a_pr, "sleep": a_sleep, "water": a_water,
            "progress": a_progress, "calc_1rm": a_1rm, "calc_burn": a_burn, "bmi": a_bmi,
            "hr_zones": a_hr_zones, "quick_workout": a_quick}


def _rules(s: str) -> str | None:
    """Clear phrases that settle the intent before the model."""
    if re.search(r"\b(calories|calorie|kcal|protein|carbs|fat|macros|nutrition)\b.*\b(in|of)\b\s+\w", s) and not re.search(r"\b(left|today|need|target|should|my)\b", s):
        return "food_info"
    if re.search(r"\b(how (to|do i) (do|perform)|form (for|of)|proper form|technique|muscles? (worked|does)|what muscles|kaise kare)\b", s):
        return "howto"
    if re.search(r"\b(alternative|substitute|replacement|replace|swap|instead of)\b", s):
        return "swap"
    if re.search(r"\b(diet|meal|food|khana|eating) (plan|chart|schedule)\b|\bwhat (should|to) i eat in a day\b|\bgrocery\b|shopping list|\b(7|seven) ?days? (diet|meal|food)|"
                 r"\b(diet|meals?) for (a |my )?(diabet|pcos|pcod|thyroid|bp|blood pressure|cholesterol|pregnan|runner|marathon|senior|elderly|\d\d ?(year|yr))|"
                 r"\b(keto|jain|sattvic|satvik|mediterranean|egg|vegan|vegetarian|veg|low ?carb|high ?protein|budget|\d{4} ?(kcal|cal|calories?))\b.{0,20}\b(diet|meal plan|meals)\b", s):
        return "diet_plan"
    if re.search(r"\b(workout|training|gym|exercise) (plan|program|programme|routine|schedule|split)\b|\b\d (day|days) (split|plan|routine)\b|\bpush pull legs\b|\bppl\b", s):
        return "workout_plan"
    if re.search(r"\b(burn|burned|burnt)\b", s) and re.search(r"\b(run|walk|cycl|swim|yoga|skip|hiit|gym|dance|cricket|football|badminton|tennis|stairs|hike)", s):
        return "calc_burn"
    if re.search(r"\b(one rep max|1rm|1 rep max|my max)\b|\bkg for \d+ reps\b", s):
        return "calc_1rm"
    if re.search(r"\b(heart ?rate|hr|bpm|cardio|fat ?burn(ing)?) zones?\b|\bzone ?2\b|\bkarvonen\b|\b(target|max(imum)?) heart ?rate\b", s):
        return "hr_zones"
    if re.search(r"\b(\d{1,2}) ?(min|mins|minutes?)\b.{0,25}\b(workout|session|training|exercise|routine)\b|\b(workout|session|training|routine)\b.{0,25}\b(\d{1,2}) ?(min|mins|minutes?)\b|\b(short|quick) (workout|session)\b|\bno time\b|\bbusy (day|today)\b", s) \
            and not re.search(r"\bplan\b|\bprogram", s):
        return "quick_workout"
    if any(re.search(rx, s) for rx in BODY.values()) and re.search(r"\b(workout|exercises?|routine|day|training|train|build|bigger|stronger|best)\b", s) and not re.search(r"\bplan\b", s):
        return "body_workout"
    return None


def _last_user_intent(history: list[dict]) -> str | None:
    model = _models()[0]
    for m in reversed(history[:-1]):
        if m.get("role") == "user":
            s = norm(m.get("content", ""))
            return _rules(s) or model.predict(s)[0]
    return None


def answer(question: str, ctx: dict, history: list[dict] | None = None, force: bool = False) -> tuple[str | None, float]:
    """The coach's reply and how sure it is (0-1). None when it should hand over to outside AI."""
    q = (question or "").strip()[:1500]
    s = norm(q)
    p = Person(ctx)
    if not s:
        return "Ask me anything about your training, food or sleep.", 0.6
    if CRISIS.search(q):
        return ("I'm really sorry you're feeling this way. You don't have to handle it alone. Please talk to someone right now: in India, call Tele-MANAS on 14416 (free, 24×7), "
                "or contact local emergency services or someone you trust. If you're outside India, your local emergency number can connect you to help."), 1.0
    if ED.search(q):
        return ("That sounds really hard, and I'm glad you said it. Very low eating or getting rid of food can seriously harm your body, and you deserve proper support. "
                "Please talk to a doctor or a counsellor who works with eating difficulties. In India you can also call Tele-MANAS on 14416, free and 24×7.\n"
                "I won't suggest calorie cuts here. Regular meals and your health come first."), 1.0
    gen = general(q)
    if gen:
        return gen, 0.95
    # not about fitness, or a creative request: the outside AI answers it (the engine only steps in when that AI is offline)
    creative = re.search(r"\b(poem|story|joke|song|lyrics|essay|rap|haiku|shayari|translate|capital of|who (is|was|won)|what('s| is) the (time|date|weather)|explain (how|what|why))\b", s)
    followup = len(s.split()) <= 6 and re.search(r"\b(\d day|days|home|gym|dumbbell|veg|vegan|non veg|egg|beginner|advanced|minutes|min|instead|version|make it|change)\b", s) \
        and _last_user_intent(history or []) in ("workout_plan", "diet_plan", "body_workout", "meal")
    if not force and not followup and (creative or (not FIT_WORDS.search(q) and not _rules(s))):
        hit0 = _models()[1].search(q, 1)
        if creative or not hit0 or hit0[0][1] < 0.35:
            return None, 0.0
    # food for a health condition: general, safe guidance plus a full day of meals, and the doctor stays in charge
    if DIET_COND.search(s) and FOODY.search(s) and not re.search(r"kidney|liver|renal|dialysis|cancer|surgery|allerg", s):
        if _rules(s) == "diet_plan" or re.search(r"\b(plan|chart|meals|day)\b", s):
            return a_diet_plan(q, p)
        kbi0 = _models()[1].search(q, 1)
        if kbi0 and kbi0[0][1] >= 0.2:
            return p.fill(kb.KB[kbi0[0][0]][2]), 0.85
        return a_diet_plan(q, p)
    if MEDICAL.search(q) and not re.search(r"\b(sore|soreness|doms)\b", s):
        part = re.search(r"knee|back|shoulder|wrist|elbow|ankle|hip|neck", s)
        L = ["I can't give medical advice. For pain, injury, illness, pregnancy or medicines, please see a doctor or physiotherapist."]
        if re.search(r"chest pain|faint|dizz|heart (problem|condition|disease|attack|racing|pain)|palpitation", s):
            L = ["Chest pain, fainting or feeling your heart race during exercise needs a doctor straight away. Stop training, and if it's severe, call emergency services."]
        elif part:
            L.append(f"Until then: skip exercises that hurt your {part.group()}, keep moving gently in a pain-free range, and train the rest of your body.")
            alt = {"knee": "Swap squats and lunges for glute bridges and hip thrusts; avoid jumping.", "back": "Skip heavy deadlifts and bent-over rows; try hip thrusts and chest-supported rows.",
                   "shoulder": "Skip overhead pressing and dips; keep rows and light lateral raises if they're pain-free."}.get(part.group())
            if alt:
                L.append(alt)
        else:
            L.append("Until then, stop any exercise that hurts and keep to gentle movement that is pain-free.")
        return "\n".join(L), 0.95
    model, kbi, _ = _models()
    for rx, kid in ((r"\brecipe|how (to|do i) (make|cook|prepare)\b(?!.*(plan|diet|chart))|banane ka", "recipes"), (r"\b(cold|fever|flu|sore throat|cough|sick|unwell|bimar)\b", "sick_eating")):
        if re.search(rx, s) and FIT_WORDS.search(q) and not re.search(r"\bplan\b", s):
            return p.fill(next(a for i, _, a in kb.KB if i == kid)), 0.9
    intent = _rules(s)
    conf = 0.9 if intent else 0.0
    if not intent:
        intent, conf, _ = model.predict(s)
    # follow-ups: "make it 3 days", "for home", "vegetarian version"
    if len(s.split()) <= 6 and re.search(r"\b(\d day|days|home|gym|dumbbell|veg|vegan|non veg|egg|beginner|advanced|minutes|min|instead|version|make it|change)\b", s):
        prev = _last_user_intent(history or [])
        if prev in ("workout_plan", "diet_plan", "body_workout", "meal"):
            intent, conf = prev, 0.85
    asking = re.match(r"(can|could|is|are|should|does|do|how many|how much|what is|what are|which|why|when|will)\b", s) is not None
    if asking and intent in ("bmi", "calories", "protein", "progress", "workout_today") and not re.search(r"\b(i|my|me|mera|meri)\b", s):
        intent, conf = ("food_info", 0.6) if re.search(r"\b(healthy|good|bad|ok|okay)\b", s) else (intent, conf * 0.5)
    if asking and intent in ("diet_plan", "meal", "food_info") and not _rules(s):
        hit = kbi.search(q, 1)
        if hit and hit[0][1] >= 0.22:
            return p.fill(kb.KB[hit[0][0]][2]), round(min(0.9, 0.45 + hit[0][1]), 3)
        fi, fc = a_food_info(q, p)
        if fi and "closest match" not in fi:
            return fi, fc
        intent, conf = "unsure", 0.0
    kb_hit = kbi.search(q, 1)
    kb_i, kb_s = (kb_hit[0] if kb_hit else (None, 0.0))
    # a knowledge answer wins when the model is unsure and the question matches a topic well
    question = re.match(r"(how|why|is|are|should|can|does|do|what is|what are|when|which)\b", s) is not None
    planish = bool(_rules(s)) or (intent in ("workout_plan", "body_workout", "howto", "food_info", "swap", "calc_1rm", "calc_burn", "bmi", "workout_today")
                                  and conf >= 0.5 and not (question and kb_s >= 0.4))
    if kb_i is not None and not _rules(s) and not planish and ((kb_s >= 0.32 and (conf < 0.45 or intent in ("protein", "calories", "meal", "progress")) and kb_s > conf * 0.8)
                                                           or (question and kb_s >= 0.4)):
        txt = p.fill(kb.KB[kb_i][2])
        if p.minor and kb.KB[kb_i][0] in ("fat_loss_tips", "intermittent_fasting", "keto", "fat_burner", "creatine", "whey", "bcaa", "spot_reduction"):
            txt = "While you're under 18, skip dieting, fasting and supplements: eat balanced meals at maintenance and talk to a doctor, dietitian or parent about weight.\n" \
                  "What helps most at your age: regular meals with protein, sport or training you enjoy, and 8-10 hours of sleep."
        return txt, round(min(0.95, 0.45 + kb_s), 3)
    if intent in SIMPLE and conf >= 0.3:
        return SIMPLE[intent]
    h = HANDLERS.get(intent)
    if h and conf >= 0.25:
        text, c = h(q, p)
        if text:
            if p.minor and intent in ("calories",) and p.pr.get("goal") == "lose_fat":
                text += "\nWhile you're under 18, keep to maintenance: no dieting or skipping meals."
            return text, round(min(c, 0.5 + conf), 3)
    if kb_i is not None and kb_s >= 0.2:
        return p.fill(kb.KB[kb_i][2]), round(0.3 + kb_s, 3)
    if not force:
        return None, 0.0   # the outside AI answers anything the engine isn't sure about, fitness or not
    if not FIT_WORDS.search(q):
        return ("I can't look that up right now: Calros's AI helper is offline, so I'm answering from my own fitness knowledge. "
                "Try again in a little while, or ask me about training, food, calories, sleep or plans, and I'll answer straight away."), 0.5
    return ("I'm not sure I understood that one. Try asking it another way, for example \"diet plan for weight loss\", \"calories in 2 rotis\", "
            "\"4 day gym plan\" or \"how do I do a deadlift\"."), 0.4


# ---- exact everyday answers: sums, percentages and unit conversions (instant, no AI needed) ----
_CONV = [(r"(kg|kgs|kilo|kilos|kilograms?)", r"(lb|lbs|pounds?)", 2.20462, "kg", "lb"), (r"(lb|lbs|pounds?)", r"(kg|kgs|kilos?|kilograms?)", 1 / 2.20462, "lb", "kg"),
         (r"(km|kms|kilometres?|kilometers?)", r"(miles?|mi)", 0.621371, "km", "miles"), (r"(miles?|mi)", r"(km|kms|kilometres?|kilometers?)", 1.609344, "miles", "km"),
         (r"(cm|centimetres?|centimeters?)", r"(inch|inches|in)", 1 / 2.54, "cm", "inches"), (r"(inch|inches|in)", r"(cm|centimetres?|centimeters?)", 2.54, "inches", "cm"),
         (r"(l|litres?|liters?)", r"(oz|ounces?|fl oz)", 33.814, "litres", "fl oz"), (r"(g|grams?)", r"(oz|ounces?)", 1 / 28.3495, "g", "oz"), (r"(oz|ounces?)", r"(g|grams?)", 28.3495, "oz", "g"),
         (r"(kcal|calories?)", r"(kj|kilojoules?)", 4.184, "kcal", "kJ"), (r"(kj|kilojoules?)", r"(kcal|calories?)", 1 / 4.184, "kJ", "kcal")]


def general(q: str) -> str | None:
    s = q.lower().strip().rstrip("?.! ")
    m = re.search(r"(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)", s)
    if m:
        a, b = float(m.group(1)), float(m.group(2))
        return f"{a:g}% of {b:g} is **{a * b / 100:,.4g}**."
    m = re.search(r"(-?\d+(?:\.\d+)?)\s*(?:°\s*)?(c|celsius|f|fahrenheit)\b\s*(?:to|in|into)\s*(?:°\s*)?(c|celsius|f|fahrenheit)\b", s)
    if m and m.group(2)[0] != m.group(3)[0]:
        v = float(m.group(1))
        return f"{v:g} °C is **{v * 9 / 5 + 32:.1f} °F**." if m.group(2)[0] == "c" else f"{v:g} °F is **{(v - 32) * 5 / 9:.1f} °C**."
    m = re.search(r"(\d+)\s*(?:ft|feet|foot|')\s*(\d+(?:\.\d+)?)?\s*(?:in|inch|inches|\")?\s*(?:to|in|into)\s*(cm|centimetres?|centimeters?)\b", s)
    if m:
        cm = int(m.group(1)) * 30.48 + float(m.group(2) or 0) * 2.54
        return f"{m.group(1)} ft {m.group(2) or 0} in is **{cm:.1f} cm**."
    m = re.search(r"(\d+(?:\.\d+)?)\s*(cm|centimetres?|centimeters?)\s*(?:to|in|into)\s*(ft|feet|foot)\b", s)
    if m:
        inch = float(m.group(1)) / 2.54
        return f"{float(m.group(1)):g} cm is **{int(inch // 12)} ft {inch % 12:.1f} in**."
    for a, b, k, ua, ub in _CONV:
        m = re.search(r"(\d+(?:\.\d+)?)\s*" + a + r"\b\s*(?:to|in|into|=)\s*" + b + r"\b", s)
        if m:
            v = float(m.group(1))
            return f"{v:g} {ua} is **{v * k:,.4g} {ub}**."
    m = re.fullmatch(r"(?:what is|what's|whats|calculate|solve|compute)?\s*([\d\s.+\-*/x×÷()]+)\s*(?:=|equals)?", s)
    if m and re.search(r"\d\s*[+\-*/x×÷]\s*\(?\d", m.group(1)):
        expr = m.group(1).replace("x", "*").replace("×", "*").replace("÷", "/")
        if len(expr) <= 60 and re.fullmatch(r"[\d\s.+\-*/()]+", expr) and "**" not in expr and "^" not in expr and not re.search(r"\d{10}", expr):
            try:
                v = eval(compile(expr, "<sum>", "eval"), {"__builtins__": {}}, {})   # digits and operators only, checked above
                return f"{m.group(1).strip()} = **{v:,.6g}**"
            except Exception:
                return None
    return None
