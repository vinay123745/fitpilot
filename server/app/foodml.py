"""FitPilot's trained food models: estimate calories and macros for any food name, its food group, and whether it's
vegetarian, egg or non-vegetarian.

Three regressors are combined, with weights learned on held-out foods:
  - nearest neighbours: the most similar foods by name (words and letter groups), weighted by similarity;
    on the server they come straight from the food database's search index, so millions of foods take no memory;
  - a linear model (ridge regression trained with AdaGrad) on the name's words and word pairs;
  - the food group model: a Naive Bayes classifier picks the likely group, and the group's average is used.
Plus a Naive Bayes classifier for vegetarian / egg / non-vegetarian.

Training is in foodml_train.py; it writes the model file this module reads. Plain Python, no numpy, so the
server stays small. Everything is per 100 g.
"""
from __future__ import annotations

import gzip
import json
import math
import os
import re
import unicodedata
from collections import defaultdict

TARGETS = ("kcal", "p", "c", "f")
SCALE = {"kcal": 100.0, "p": 10.0, "c": 10.0, "f": 10.0}   # targets are learned in similar ranges
HERE = os.path.dirname(__file__)
PATHS = [os.getenv("FOOD_ML_PATH", ""), os.path.join(os.path.dirname(os.getenv("FOOD_DB_PATH", "") or "/nonexistent"), "foodml.json.gz"),
         os.path.join(HERE, "data", "foodml.json.gz")]
STOP = set("a an the of with and or in on for to from by fresh raw plain style type homemade home made my some piece pieces serving "
           "large small medium big mini regular original classic pack packet bowl cup plate glass slice slices whole".split())
VEG_WORDS = re.compile(r"\b(chicken|mutton|lamb|goat|beef|pork|ham|bacon|fish|prawns?|shrimps?|crab|lobster|squid|tuna|salmon|sardines?|mackerel|"
                       r"meat|keema|kheema|sausages?|salami|pepperoni|turkey|duck|anchov|gelatin|gelatine)\b", re.I)
EGG_WORDS = re.compile(r"\b(eggs?|omelett?e|anda|bhurji egg|egg bhurji|mayonnaise)\b", re.I)


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]", " ", s)).strip()


def _stem(w: str) -> str:
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 3 and w.endswith("es") and w[-3] in "sxz":
        return w[:-2]
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
        return w[:-1]
    return w


def words(name: str) -> list[str]:
    return [_stem(w) for w in norm(name).split() if len(w) > 1 and w not in STOP and not w.isdigit()]


def feats(name: str) -> dict[str, float]:
    """A name as weighted features: words, word pairs and four-letter pieces (so 'chapati' meets 'chapatti')."""
    ws = words(name)
    out: dict[str, float] = defaultdict(float)
    for i, w in enumerate(ws):
        out["w:" + w] += 1.0
        if i:
            out["b:" + ws[i - 1] + "_" + w] += 0.7
        p = f" {w} "
        for j in range(len(p) - 3):
            out["c:" + p[j:j + 4]] += 0.25
    n = math.sqrt(sum(v * v for v in out.values())) or 1.0
    return {k: v / n for k, v in out.items()}


# ---------------- models ----------------
class Ridge:
    """Linear regression on name features, several targets at once, AdaGrad with L2."""

    def __init__(self, w=None, b=None):
        self.w: dict[str, list[float]] = w or {}
        self.b: list[float] = b or [0.0] * len(TARGETS)

    def predict(self, fx: dict[str, float]) -> list[float]:
        y = list(self.b)
        for k, v in fx.items():
            wk = self.w.get(k)
            if wk:
                for t in range(len(y)):
                    y[t] += wk[t] * v
        return y

    def fit(self, X, Y, vocab, epochs=6, lr=0.35, l2=1e-5, seed=7):
        import random
        rnd = random.Random(seed)
        nt = len(TARGETS)
        self.b = [sum(y[t] for y in Y) / len(Y) for t in range(nt)]
        self.w = {k: [0.0] * nt for k in vocab}
        g2 = {k: [1e-8] * nt for k in vocab}
        idx = list(range(len(X)))
        for _ in range(epochs):
            rnd.shuffle(idx)
            for i in idx:
                fx, y = X[i], Y[i]
                pred = self.predict(fx)
                for t in range(nt):
                    err = pred[t] - y[t]
                    for k, v in fx.items():
                        wk = self.w.get(k)
                        if wk is None:
                            continue
                        g = err * v + l2 * wk[t]
                        g2[k][t] += g * g
                        wk[t] -= lr * g / math.sqrt(g2[k][t])
        return self


class NaiveBayes:
    """Multinomial Naive Bayes over word and word-pair features."""

    def __init__(self, classes=None, prior=None, logp=None, unk=None):
        self.classes = classes or []
        self.prior = prior or []
        self.logp: dict[str, list[float]] = logp or {}
        self.unk = unk or []

    def fit(self, X, labels, vocab, alpha=0.5):
        self.classes = sorted(set(labels))
        ci = {c: i for i, c in enumerate(self.classes)}
        n = len(self.classes)
        cnt = [0] * n
        tot = [0.0] * n
        fc: dict[str, list[float]] = {k: [0.0] * n for k in vocab}
        for fx, lab in zip(X, labels):
            c = ci[lab]; cnt[c] += 1
            for k in fx:
                if k in fc and not k.startswith("c:"):
                    fc[k][c] += 1; tot[c] += 1
        V = len(fc)
        self.prior = [math.log((cnt[c] + 1) / (len(X) + n)) for c in range(n)]
        self.unk = [math.log(alpha / (tot[c] + alpha * V)) for c in range(n)]
        self.logp = {k: [round(math.log((v[c] + alpha) / (tot[c] + alpha * V)), 3) for c in range(n)] for k, v in fc.items() if sum(v) > 0}
        return self

    def proba(self, fx: dict[str, float]) -> dict[str, float]:
        s = list(self.prior)
        for k in fx:
            if k.startswith("c:"):
                continue
            lp = self.logp.get(k)
            if lp:
                for c in range(len(s)):
                    s[c] += lp[c]
        m = max(s) if s else 0
        e = [math.exp(v - m) for v in s]
        z = sum(e) or 1
        return {c: e[i] / z for i, c in enumerate(self.classes)}


class Neighbours:
    """Nearest foods by name. In memory for the small built-in model; the server uses the food database instead."""

    def __init__(self, rows=None):
        self.rows = rows or []          # [name, kcal, p, c, f, group, veg]
        self.f = [feats(r[0]) for r in self.rows]
        self.inv: dict[str, list[int]] = defaultdict(list)
        for i, fx in enumerate(self.f):
            for k in fx:
                if not k.startswith("b:"):
                    self.inv[k].append(i)

    def near(self, name: str, k: int = 8, skip: str | None = None) -> list[tuple[float, list]]:
        fx = feats(name)
        acc: dict[int, float] = defaultdict(float)
        for key, v in fx.items():
            for i in self.inv.get(key, ()):
                acc[i] += v * self.f[i].get(key, 0.0)
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:k * 4]
        best = sorted(((s * coverage(name, self.rows[i][0]), i) for i, s in top), reverse=True)
        return [(s, self.rows[i]) for s, i in best if not (skip and self.rows[i][0] == skip)][:k]


def coverage(q: str, cand: str) -> float:
    """Share of the name's words the candidate has (by word start, so 'chapati' meets 'chapatis')."""
    qw, cw = words(q), words(cand)
    if not qw:
        return 0.0
    hit = sum(1 for w in qw if any(c.startswith(w[:5]) or w.startswith(c[:5]) for c in cw))
    return (hit / len(qw)) ** 1.5


def _db_near(name: str, k: int = 8) -> list[tuple[float, list]]:
    """Nearest foods from the big food database: candidates from its search index, scored by name similarity."""
    from . import foodindex
    c = foodindex._db()
    ws = words(name)
    if not c or not ws:
        return []
    q = " OR ".join(f'"{w}"*' if len(w) >= 4 else f'"{w}"' for w in ws[:6])
    try:
        rows = c.execute("SELECT f.name, f.kcal, f.p, f.c, f.f, f.grp, f.veg, f.src FROM foods_fts JOIN foods f ON f.id = foods_fts.rowid "
                         "WHERE foods_fts MATCH ? ORDER BY bm25(foods_fts, 10.0, 1.0) LIMIT 60", (q,)).fetchall()
    except Exception:
        return []
    fx = feats(name)
    out = []
    for r in rows:
        fy = feats(r[0])
        sim = sum(v * fy.get(key, 0.0) for key, v in fx.items())
        sim *= (1.08 if r[7] == "usda" else 1.0) * coverage(name, r[0])   # prefer generic foods, and ones with every word
        out.append((sim, [r[0], r[1], (r[2] or 0) / 10, (r[3] or 0) / 10, (r[4] or 0) / 10, r[5], r[6]]))
    out.sort(key=lambda x: -x[0])
    return out[:k]


def _lite_near(name: str, k: int = 8) -> list[tuple[float, list]]:
    """Nearest foods from the world food table (foodlite): foods sharing a word with the name, scored by similarity."""
    if os.path.exists(os.getenv("FOOD_DB_PATH", "/nonexistent")):
        return []                                         # the big database (which includes this table) answers instead
    try:
        from . import foodlite
    except ImportError:
        return []
    t = foodlite._data()
    ws = words(name)
    if not t or not ws:
        return []
    d, index, _ = t
    hits: dict[int, int] = defaultdict(int)
    for w in ws[:6]:
        w = foodlite._stem(w)
        got = set(index.get(w, ()))
        if len(w) >= 5:
            for key, v in index.items():
                if key.startswith(w) and key != w:
                    got.update(v)
        for i in got:
            hits[i] += 1
    # only the foods sharing the most words get the (slower) similarity score
    ids = sorted(hits, key=lambda i: (-hits[i], len(d["foods"][i][0])))[:250]
    fx = feats(name)
    out = []
    for i in ids:
        x = d["foods"][i]
        fy = feats(x[0])
        sim = sum(v * fy.get(key, 0.0) for key, v in fx.items()) * coverage(name, x[0])
        if sim > 0:
            out.append((sim, [x[0], x[2], x[3], x[4], x[5], x[9], x[10]]))
    out.sort(key=lambda z: -z[0])
    return out[:k]


class FoodModel:
    def __init__(self, d: dict):
        self.meta = d.get("meta", {})
        self.ridge = Ridge(d["ridge"]["w"], d["ridge"]["b"])
        self.group = NaiveBayes(**d["group"])
        self.veg = NaiveBayes(**d["veg"])
        self.group_mean = d["group_mean"]
        self.mix = d["mix"]                               # per target: weights for [neighbours, linear, group]
        self.knn = Neighbours(d.get("knn") or [])
        self.use_db = bool(d.get("knn_from_db"))

    def near(self, name, k=8, skip=None):
        if self.use_db:
            got = _db_near(name, k)
            if got:
                return got
        own = self.knn.near(name, k, skip) if self.knn.rows else []
        # the world food table that ships with the app (17,000 foods) adds neighbours when the big database isn't there
        more = [x for x in _lite_near(name, k) if not (skip and x[1][0] == skip)]
        seen, out = set(), []
        for s, r in sorted(own + more, key=lambda x: -x[0]):
            key = r[0].lower()
            if key not in seen:
                seen.add(key); out.append((s, r))
        return out[:k]

    def parts(self, name: str, skip: str | None = None) -> dict:
        fx = feats(name)
        nb = self.near(name, 8, skip)
        wsum = sum(max(0.0, s) ** 2 for s, _ in nb)
        knn = [sum(max(0.0, s) ** 2 * r[1 + t] for s, r in nb) / wsum for t in range(4)] if wsum > 0 else None
        lin = [v * SCALE[TARGETS[t]] for t, v in enumerate(self.ridge.predict(fx))]
        gp = self.group.proba(fx)
        grp = [sum(p * self.group_mean[g][t] for g, p in gp.items() if g in self.group_mean) for t in range(4)]
        return {"knn": knn, "lin": lin, "grp": grp, "gp": gp, "near": nb, "top": nb[0][0] if nb else 0.0}

    def estimate(self, name: str, skip: str | None = None) -> dict | None:
        if not words(name):
            return None
        pt = self.parts(name, skip)
        out = []
        for t, key in enumerate(TARGETS):
            w = self.mix[key]
            parts = [(w[0], pt["knn"][t] if pt["knn"] else None), (w[1], pt["lin"][t]), (w[2], pt["grp"][t])]
            z = sum(wi for wi, v in parts if v is not None) or 1
            out.append(max(0.0, sum(wi * v for wi, v in parts if v is not None) / z))
        kcal, p, c, f = out
        # keep the numbers consistent: energy follows the macros (4/4/9 kcal per gram), blended with the direct estimate
        atw = 4 * p + 4 * c + 9 * f
        if atw > 0:
            kcal = 0.5 * kcal + 0.5 * atw
        grp = max(pt["gp"], key=pt["gp"].get) if pt["gp"] else None
        vp = self.veg.proba(feats(name))
        veg = max(vp, key=vp.get) if vp else None
        if VEG_WORDS.search(name):
            veg = "nonveg"
        elif EGG_WORDS.search(name) and veg != "nonveg":
            veg = "egg"
        top = pt["top"]
        conf = "high" if top >= 0.8 else "medium" if top >= 0.5 else "low"
        return {"per100": {"kcal": round(min(902, kcal)), "p": round(min(100, p), 1), "c": round(min(100, c), 1), "f": round(min(100, f), 1)},
                "group": grp, "veg": veg, "confidence": conf, "similarity": round(top, 3),
                "like": [r[0] for _, r in pt["near"][:3]]}


_model: FoodModel | None = None
_loaded = False


def model() -> FoodModel | None:
    global _model, _loaded
    if _loaded:
        return _model
    _loaded = True
    for p in PATHS:
        if p and os.path.exists(p):
            try:
                with gzip.open(p, "rt", encoding="utf-8") as fh:
                    _model = FoodModel(json.load(fh))
                break
            except Exception:
                continue
    return _model


def estimate(name: str) -> dict | None:
    m = model()
    return m.estimate(name) if m else None


def info() -> dict:
    m = model()
    return {"loaded": bool(m), **({"trained_on": m.meta.get("rows"), "sources": m.meta.get("sources"), "built": m.meta.get("built"),
                                   "test_error": m.meta.get("metrics", {}).get("ensemble")} if m else {})}
