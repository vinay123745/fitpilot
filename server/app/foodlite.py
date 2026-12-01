"""FitPilot's world food table (data/world_foods.json.gz, built by tools/build_world_foods.py): about 17,000 foods from
USDA SR28, the Canadian Nutrient File, the Indian Nutrient Databank, TempoLife and FitPilot's own table.

It ships with the app, so search and meal logging have real values even where the big USDA + Open Food Facts database
isn't built (a light server, a test run, or the review copy running this engine in the browser). Results have the
same shape as foodindex's. Pure Python, no SQLite, so it also runs in the browser.
"""
from __future__ import annotations

import gzip
import json
import os
import re
from functools import lru_cache

PATH = os.getenv("WORLD_FOODS_PATH", os.path.join(os.path.dirname(__file__), "data", "world_foods.json.gz"))
BRANDISH = re.compile(r"^[A-Z0-9&'.\- ]{4,}[,(]")
STOP = {"a", "an", "the", "of", "with", "and", "or", "in", "my", "some", "fresh", "plain", "piece", "pieces", "serving", "bowl", "cup", "plate", "glass", "raw"}


def _words(s: str) -> list[str]:
    return [w for w in re.findall(r"[^\W_]+", (s or "").lower()) if w not in STOP and not w.isdigit()]


def _stem(w: str) -> str:
    return w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w


@lru_cache(maxsize=1)
def _data():
    if not os.path.exists(PATH):
        return None
    with gzip.open(PATH, "rt", encoding="utf-8") as f:
        d = json.load(f)
    index: dict[str, list[int]] = {}
    names = []
    for i, x in enumerate(d["foods"]):
        own = {_stem(w) for w in _words(x[0])}                   # the name itself: used for ranking
        names.append(own)
        ws = own | {_stem(w) for w in _words(" ".join(x[13] if len(x) > 13 and x[13] else []))}   # plus other names: for finding
        for w in ws:
            index.setdefault(w, []).append(i)
    return d, index, names


def available() -> bool:
    return _data() is not None


def stats() -> dict:
    t = _data()
    if not t:
        return {"foods": 0, "sources": []}
    return {"foods": len(t[0]["foods"]), "sources": [{"name": s["name"], "foods": s["count"]} for s in t[0]["sources"]]}


def credits() -> list[str]:
    t = _data()
    return [s["credit"] for s in t[0]["sources"] if s.get("credit")] if t else []


def _row(d: dict, x: list) -> dict:
    src = d["sources"][x[1]]
    out = {"id": None, "name": x[0], "brand": None, "source": src["name"], "src": src["code"], "code": None, "country": None, "unit": "g",
           "group": x[9], "veg": x[10], "per100": {"kcal": x[2], "p": x[3], "c": x[4], "f": x[5], "fiber": x[6], "sugar": x[7], "sodium_mg": x[8]}}
    if x[12]:
        k = x[12] / 100
        out["serving"] = {"label": x[11] or f"{x[12]:g} g", "g": x[12], "kcal": round(x[2] * k), "p": round(x[3] * k, 1), "c": round(x[4] * k, 1), "f": round(x[5] * k, 1)}
    if src.get("credit"):
        out["credit"] = src["credit"]
    return out


def search(q: str, limit: int = 20, country: str | None = None, brand_ok: bool = True) -> list[dict]:
    """Foods whose name has every typed word (the last may be half-typed), best first: whole words at the start of the
    name, short generic names, and FitPilot's own and Indian dishes before the others."""
    t = _data()
    terms = [_stem(w) for w in _words(q)][:8]
    if not t or not terms:
        return []
    d, index, names = t
    sets = []
    for j, w in enumerate(terms):
        if j == len(terms) - 1 and len(w) >= 2:
            ids = set()
            for k, v in index.items():
                if k.startswith(w):
                    ids.update(v)
        else:
            ids = set(index.get(w, ()))
        sets.append(ids)
    hits = set.intersection(*sets) if sets else set()
    qn = " ".join(terms)
    want = set(terms)

    def score(i):
        x, name = d["foods"][i], d["foods"][i][0].lower()
        s = 0.0
        s += 4.0 if name.startswith(terms[0]) else 0.0
        s += 3.0 if qn in name else 0.0
        s -= 0.35 * max(0, len(names[i]) - len(terms))
        s += 6.0 if names[i] == want else 0.0                   # "cheddar cheese" is "Cheese, cheddar", not a soup that names it
        s -= 2.5 if BRANDISH.match(x[0]) else 0.0               # USDA's brand-name entries ("CAMPBELL'S, ...") after the generic food
        s += {0: 3.0, 1: 2.0, 2: 1.0}.get(x[1], 0.0)
        return s

    return [_row(d, d["foods"][i]) for i in sorted(hits, key=score, reverse=True)[:max(1, min(50, limit))]]


def best(q: str, country: str | None = None):
    """The single best food for a typed name, only when it has every word."""
    hits = search(q, 5, country)
    return hits[0] if hits else None


def rows_for_db() -> list[tuple]:
    """Rows for foodindex_build: every food except USDA's (the big database already has USDA's full data)."""
    t = _data()
    if not t:
        return []
    d = t[0]
    out = []
    for x in d["foods"]:
        src = d["sources"][x[1]]["code"]
        if src == "usda":
            continue
        sc = lambda v: None if v is None else int(round(v * 10))
        out.append((x[0], None, src, None, None, x[2], sc(x[3]), sc(x[4]), sc(x[5]), sc(x[6]), sc(x[7]), x[8], x[12], x[11], 3 if src in ("fitpilot", "indb") else 1, 0, x[9], x[10]))
    return out
