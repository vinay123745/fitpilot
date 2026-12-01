"""Food and exercise logging from words: "2 roti, dal and 30 min walk" -> diary entries.

The same parser and food table as the app, plus a nearest-name search (letter groups, so "chapatis" and "chapaty" still find roti).
"""
from __future__ import annotations

import re

from . import data
from .calc import burn, r0
from .nlp import TfIdf, char_grams

MET = [
    (r"\b(run|running|ran|jog|jogging|jogged)\b", "Running", 9), (r"\b(brisk walk|walk|walking|walked)\b", "Walking", 3.8),
    (r"\b(cycle|cycling|cycled|bike|biking)\b", "Cycling", 7), (r"\b(swim|swimming|swam)\b", "Swimming", 7), (r"\b(yoga|stretching|stretch)\b", "Yoga", 2.8),
    (r"\b(skipping|jump rope|skipped)\b", "Skipping", 10.5), (r"\b(hiit|circuit|crossfit|tabata)\b", "HIIT", 8.5),
    (r"\b(gym|weights|weight training|lifting|lifted|strength training|workout|worked out)\b", "Weight training", 4.5),
    (r"\b(dance|dancing|zumba|danced)\b", "Dancing", 5.5), (r"\b(cricket)\b", "Cricket", 4.8), (r"\b(football|soccer)\b", "Football", 7.5),
    (r"\b(badminton)\b", "Badminton", 5.5), (r"\b(tennis)\b", "Tennis", 7), (r"\b(basketball)\b", "Basketball", 6.5),
    (r"\b(stairs|stair climbing)\b", "Stair climbing", 8), (r"\b(push[- ]?ups|pull[- ]?ups|squats|plank|burpees)\b", "Bodyweight exercise", 5),
    (r"\b(hike|hiking|hiked|trek|trekking)\b", "Hiking", 6),
]
MET = [(re.compile(p, re.I), n, m) for p, n, m in MET]
FILLER = re.compile(r"\b(i had|i ate|i did|i drank|for breakfast|for lunch|for dinner|today|this morning|tonight|maine|khaya|khaye|khayi|piya|pi)\b", re.I)
SKIP = {"full", "of", "warm", "hot", "cold", "fresh", "homemade", "home", "made", "cooked", "some", "with", "x"}
LIQUID = re.compile(r"milk|juice|lassi|buttermilk|cola|tea|coffee", re.I)
STD = {"cup": 240, "glass": 250, "bowl": 200, "plate": 300, "scoop": 30, "slice": 30, "tbsp": 15, "tsp": 5}
SOURCE = "Standard food tables (USDA / Indian food composition)"
_index = None


def split_meal(text: str) -> list[str]:
    return [s.strip() for s in re.split(r",|\band\b|\baur\b|\+|;|\n", text, flags=re.I) if s.strip()]


def parse_qty(chunk: str) -> dict:
    A = data.app()
    s = " " + re.sub(r"(\d)\s*(kgs?|gms?|grams?|g|ml|ltr|l)\b", r"\1 \2", chunk.lower()) + " "
    qty, unit, size = None, None, 1.0
    fr = re.search(r"(\d+)\s*/\s*(\d+)", s)
    if fr:
        qty = int(fr.group(1)) / max(1, int(fr.group(2)))
        s = s.replace(fr.group(0), " ", 1)
    else:
        m = re.search(r"(\d+(?:\.\d+)?)", s)
        if m:
            qty = float(m.group(1))
            s = s.replace(m.group(0), " ", 1)
    rest = []
    for w in [w for w in re.split(r"[^a-z]+", s) if w]:
        if qty is None and w in A["NUMW"]:
            qty = A["NUMW"][w]
            continue
        u = next((u for rx, u in A["UNITS"] if rx.match(w)), None)
        if u and not unit:
            unit = u
            continue
        if w == "small":
            size = 0.75
            continue
        if w in ("medium", "regular", "normal") or w in SKIP:
            continue
        if w in ("large", "big"):
            size = 1.3
            continue
        rest.append(w)
    if re.search(r"\bhalf\s+plate\b", chunk.lower()) and unit == "plate" and qty is None:
        qty = 0.5
    return {"qty": 1.0 if qty is None else float(qty), "unit": unit, "size": size, "name": " ".join(rest)}


def _sing(w: str) -> str:
    if len(w) > 3 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 3 and re.search(r"(s|es)$", w) and not w.endswith("ss"):
        return re.sub(r"(es|s)$", "", w)
    return w


def _norm_name(s: str) -> str:
    return " ".join(_sing(w) for w in s.split())


def match_table(name: str):
    table = data.app()["FOOD_TABLE"]
    n = " " + _norm_name(name) + " "
    hits = [(i, len(an), an) for i, f in enumerate(table) for a in f[0] for an in [_norm_name(a)] if " " + an + " " in n]
    if not hits:
        return None
    hits.sort(key=lambda h: -h[1])
    top = hits[0]
    if any(h[0] != top[0] and h[2] not in top[2] for h in hits):
        return None   # two different foods in one piece ("rajma rice"): not confident
    left = [w for w in n.replace(" " + top[2] + " ", " ").split() if w and w not in ("aata", "atta", "wheat", "plain", "simple", "veg", "boiled", "fresh", "sweet", "salted", "desi")]
    return None if len(left) > 1 else table[top[0]]


def _grams(food, q) -> float:
    S, u, n = food[7] or {}, q["unit"], q["qty"]
    if u in ("g", "ml"):
        return n
    if u in ("kg", "l"):
        return n * 1000
    if u and u != "piece":
        return n * (S.get(u) or STD[u])
    per = S.get("piece") or S.get("def") or S.get("bowl") or S.get("glass") or S.get("scoop") or 100
    return n * per * (q["size"] if S.get("piece") else 1)


def _entry(food, q, g, confidence="high", assumption=None) -> dict:
    k, mu = g / 100, "ml" if LIQUID.search(food[1]) else "g"
    S = food[7] or {}
    implied = None if q["unit"] or S.get("piece") else next((u for u in ("bowl", "plate", "glass", "cup", "scoop") if S.get(u) and S.get(u) == S.get("def")), None)
    unit = q["unit"] or implied or ("piece" if S.get("piece") else "serving")
    qn = "half" if q["qty"] == 0.5 else (str(int(q["qty"])) if q["qty"] == int(q["qty"]) else str(q["qty"]))
    label = f"{r0(g)} {mu}" if q["unit"] in ("g", "ml", "kg", "l") else f"{qn} {unit}{('es' if unit == 'glass' else 's') if q['qty'] > 1 else ''} ({r0(g)} {mu})"
    return {"name": food[1], "qty": label, "kcal": r0(food[2] * k), "p": round(food[3] * k, 1), "c": round(food[4] * k, 1), "f": round(food[5] * k, 1),
            "type": food[6], "confidence": confidence, "assumption": assumption or f"Values from {SOURCE}"}


def table_food(chunk: str):
    q = parse_qty(chunk)
    if not q["name"]:
        return None
    f = match_table(q["name"])
    if not f:
        return None
    g = _grams(f, q)
    return _entry(f, q, g) if 0 < g <= 3000 else None


def guess_food(chunk: str):
    """Closest food name in the table when the words don't match exactly."""
    global _index
    table = data.app()["FOOD_TABLE"]
    if _index is None:
        names = [(i, a) for i, f in enumerate(table) for a in f[0] + [f[1]]]
        _index = (names, TfIdf(char_grams).fit([a for _, a in names]))
    q = parse_qty(chunk)
    if len(q["name"]) < 3:
        return None
    names, idx = _index
    best = idx.search(q["name"], 1)
    if not best or best[0][1] < 0.42:
        return None
    i, score = names[best[0][0]][0], best[0][1]
    g = _grams(table[i], q)
    if not 0 < g <= 3000:
        return None
    return _entry(table[i], q, g, "medium" if score >= 0.7 else "low", f"Closest match in the food tables: {table[i][1]}")


def db_food(chunk: str, country: str | None = None):
    """Any food in the big database (USDA + Open Food Facts), when every word of the name matches."""
    from .. import foodindex
    q = parse_qty(chunk)
    if len(q["name"]) < 3 or not foodindex.available():
        return None
    hit = foodindex.best(q["name"], country)
    if not hit:
        return None
    sv, u, n = hit.get("serving"), q["unit"], q["qty"]
    if u in ("g", "ml"):
        g, sure = n, True
    elif u in ("kg", "l"):
        g, sure = n * 1000, True
    elif u and u not in ("piece", "packet", "serving") and u in STD:
        g, sure = n * STD[u], False
    elif sv:
        # a label serving of several pieces ("4 biscuits (25 g)") and the person counted pieces ("2 biscuits")
        m = re.match(r"\s*(\d+(?:\.\d+)?)\s*([a-z]+)", sv["label"].lower())
        words = {_sing(w) for w in re.findall(r"[a-z]+", q["name"])}
        if m and float(m.group(1)) > 1 and _sing(m.group(2)) in words:
            g, sure = n * sv["g"] / float(m.group(1)), True
        else:
            g, sure = n * sv["g"], True
    else:
        g, sure = n * 100, False
    if not 0 < g <= 3000:
        return None
    k, per = g / 100, hit["per100"]
    name = hit["name"] if not hit["brand"] or hit["brand"].lower() in hit["name"].lower() else f"{hit['name']} ({hit['brand']})"
    mu = hit.get("unit") or "g"
    nn = 'half' if n == 0.5 else (int(n) if n == int(n) else n)
    if u in ("g", "ml", "kg", "l") or not sv:
        qty = f"{r0(g)} {mu}"
    elif u and u not in ("piece", "packet", "serving") and u in STD:
        qty = f"{nn} {u}{'s' if n > 1 else ''} ({r0(g)} {mu})"     # the person's own measure ("2 slices (60 g)")
    else:
        qty = f"{nn} x {sv['label']}"
    why = f"Values from {hit['source']}" + ("" if sure else f"; assumed {r0(g)} {mu}") + (". " + hit["credit"] if hit.get("credit") else "")
    return {"name": name[:80], "qty": qty[:80], "kcal": r0(per["kcal"] * k), "p": round(per["p"] * k, 1), "c": round(per["c"] * k, 1), "f": round(per["f"] * k, 1),
            "type": hit.get("veg"), "confidence": "high" if sure else "medium", "assumption": why[:160]}


# a typical single piece or serving by food group, when the person gives no weight ("1 gulab jamun", "2 samosas")
PIECE_G = {"sweets": 40, "bakery": 35, "snacks": 45, "fruit": 120, "egg": 50, "drinks": 250, "meals": 250, "grains": 150, "legumes": 180,
           "dairy": 150, "vegetables": 150, "nuts": 25, "fish": 120, "poultry": 120, "meat": 120, "sauces": 30, "fats": 10, "spices": 2, "breakfast": 60}


def model_food(chunk: str, min_sim: float = 0.3):
    """FitPilot's trained food model: an estimate from similar foods when no table or database has the food."""
    from .. import foodml
    q = parse_qty(chunk)
    if len(q["name"]) < 3:
        return None
    e = foodml.estimate(q["name"])
    if not e or e["similarity"] < min_sim:
        return None
    u, n = q["unit"], q["qty"]
    if u in ("g", "ml"):
        g = n
    elif u in ("kg", "l"):
        g = n * 1000
    elif u and u in STD and u not in ("piece", "packet", "serving"):
        g = n * STD[u]
    else:
        g = n * PIECE_G.get(e["group"] or "", 100)
    if not 0 < g <= 3000:
        return None
    k, per = g / 100, e["per100"]
    like = ", ".join(dict.fromkeys(x for x in e["like"] if x))[:90]
    return {"name": q["name"][:1].upper() + q["name"][1:80], "qty": f"{r0(g)} {'ml' if e['group'] == 'drinks' else 'g'}" if not u or u in STD or u in ("g", "ml", "kg", "l") else f"{n:g} {u}",
            "kcal": r0(per["kcal"] * k), "p": round(per["p"] * k, 1), "c": round(per["c"] * k, 1), "f": round(per["f"] * k, 1),
            "type": e["veg"], "confidence": "medium" if e["confidence"] != "low" else "low",
            "assumption": f"Estimated by FitPilot's food model from similar foods ({like}); {r0(g)} g assumed"[:160], "estimated": True}


def exercise(chunk: str, kg: float):
    hit = next(((n, m) for rx, n, m in MET if rx.search(chunk)), None)
    if not hit or re.search(r"\b(roti|rice|dal|egg|milk|bread|chicken|paneer)\b", chunk, re.I):
        return None
    hm = re.search(r"(\d+(?:\.\d+)?)\s*(hours?|hrs?|h)\b", chunk, re.I)
    mm = re.search(r"(\d+)\s*(minutes?|mins?|m)\b", chunk, re.I)
    km = re.search(r"(\d+(?:\.\d+)?)\s*(km|kms|kilometres?|kilometers?)\b", chunk, re.I)
    minutes = (float(hm.group(1)) * 60 if hm else 0) + (float(mm.group(1)) if mm else 0)
    if not minutes and km:
        minutes = float(km.group(1)) * (6.5 if hit[0] == "Running" else 3.5 if hit[0] == "Cycling" else 12)
    minutes = max(1, min(600, r0(minutes or 30)))
    return {"name": hit[0], "minutes": minutes, "kcal": burn(hit[1], kg, minutes)}


def log(text: str, ctx: dict) -> tuple[dict, float]:
    """Diary entries in the app's log shape, and how sure the engine is (0-1)."""
    out = {"foods": [], "exercises": [], "steps": None, "sleep_hours": None, "reply": ""}
    kg = float(ctx.get("weight") or 70)
    sm = re.search(r"(\d[\d,]*)\s*(k\s*)?steps?", text, re.I)
    slm = re.search(r"(?:slept|sleep)\D{0,12}(\d+(?:\.\d+)?)\s*(?:hours?|hrs|hr|h)\b", text, re.I)
    if sm:
        v = float(sm.group(1).replace(",", ""))
        out["steps"] = int(v * 1000 if sm.group(2) and v < 100 else v)
        text = text.replace(sm.group(0), " ")
    if slm:
        out["sleep_hours"] = min(16.0, float(slm.group(1)))
        text = text.replace(slm.group(0), " ")
    missed, pieces = [], split_meal(FILLER.sub(" ", text))
    for chunk in pieces:
        ex = exercise(chunk, kg)
        if ex:
            out["exercises"].append(ex)
            continue
        f = table_food(chunk)
        if f and len(parse_qty(chunk)["name"].split()) >= 2:
            # a brand or variety the built-in table doesn't know ("amul milk"): the big database has the exact product
            d = db_food(chunk, ctx.get("country"))
            if d and not {_sing(w) for w in re.findall(r"[a-z]+", parse_qty(chunk)["name"])} <= {_sing(w) for w in re.findall(r"[a-z]+", f["name"].lower())}:
                f = dict(d, from_db=True)
        if f and len(parse_qty(chunk)["name"].split()) >= 2 and not f.get("from_db"):
            # the table matched one word of a longer dish ("chicken tikka masala" -> tandoori chicken): use the model when
            # its closest foods share clearly more of the name
            from .. import foodml
            nm = parse_qty(chunk)["name"]
            row = match_table(nm)
            cov_t = foodml.coverage(nm, " ".join([row[1]] + list(row[0]))) if row else 0.0
            e = foodml.estimate(nm)
            if e and e["like"] and e["similarity"] >= 0.33 and foodml.coverage(nm, e["like"][0]) > cov_t + 0.15:
                mf = model_food(chunk)
                if mf:
                    f = mf
        f = f or db_food(chunk, ctx.get("country"))
        if not f:
            gf = guess_food(chunk)
            if gf and gf["confidence"] == "low":
                # a loose name match ("grilled octopus" -> fish) loses to the model when the model's closest foods share
                # more of the name
                from .. import foodml
                nm = parse_qty(chunk)["name"]
                e = foodml.estimate(nm)
                gname = gf["assumption"].split(": ", 1)[-1]
                cg = foodml.coverage(nm, gname)
                if e and e["like"] and (e["confidence"] != "low" or cg == 0 or foodml.coverage(nm, e["like"][0]) > cg + 0.15):
                    # a guess that shares no word with the dish is dropped when the model has nothing either: better to
                    # ask than to log the wrong food
                    gf = model_food(chunk, 0.15) or (None if cg == 0 else gf)
            f = gf or model_food(chunk) or model_food(chunk, 0.15)   # last: a rough estimate rather than nothing
        if f and not f.get("type"):
            from .. import foodml
            e = foodml.estimate(parse_qty(chunk)["name"]) if parse_qty(chunk)["name"] else None
            if e and e["similarity"] >= 0.4:
                f["type"] = e["veg"]   # the veg / egg / non-veg mark the journal shows
        if f:
            out["foods"].append(f)
        elif len(re.sub(r"[^a-z]", "", chunk.lower())) > 1:
            missed.append(chunk.strip()[:40])
    kc, pr, bn = sum(f["kcal"] for f in out["foods"]), sum(f["p"] for f in out["foods"]), sum(e["kcal"] for e in out["exercises"])
    left = r0(float(ctx.get("left") or 0) - kc + bn)
    bits = []
    if out["foods"]:
        bits.append(f"Logged {kc:,} kcal and {r0(pr)} g protein. {max(0, left):,} kcal left today.")
        pl = r0(float(ctx.get("proteinLeft") or 0) - pr)
        if pl > 20:
            bits.append(f"You still need about {pl} g protein: add some at your next meal.")
    if out["exercises"]:
        bits.append(f"Nice work: about {bn:,} kcal burned.")
    if any(f["confidence"] != "high" for f in out["foods"]):
        bits.append("Some items are a closest match. Tap one to fix it.")
    if missed:
        bits.append(f"I couldn't match \"{', '.join(missed)}\", so it was left out. Add the weight in grams or try a simpler name.")
    if not bits:
        bits.append("Added to your tracker." if out["steps"] or out["sleep_hours"] else 'Tell me what you ate or did, for example "2 roti and dal" or "30 min walk".')
    out["reply"] = " ".join(bits)
    n = len(pieces) or 1
    sure = sum(1.0 if f["confidence"] == "high" else 0.6 if f["confidence"] == "medium" else 0.3 for f in out["foods"]) + len(out["exercises"])
    conf = 1.0 if (out["steps"] or out["sleep_hours"]) and not pieces else (sure / n if pieces else 0.0)
    return out, round(conf * (0.5 if missed else 1.0), 3)
