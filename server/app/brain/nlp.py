"""Text tools for FitPilot's own engine: cleaning, Hinglish words, TF-IDF search and a small intent classifier.

Plain Python on purpose (no numpy or scikit-learn), so the server stays small and starts fast on free hosting.
"""
from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter, defaultdict

STOP = set("""a an the is am are was were be been being i me my mine we our you your it its this that these those to of in on at for
from with and or but so if as by do does did doing have has had having can could should would will shall may might must
just very really please pls plz kindly hey hi hello ok okay also too some any much many more most about into than then there
what's whats how's hows i'm im i've ive i'd id""".split())
# common Hinglish (Hindi in Latin letters) words mapped to the English word the classifier knows
HINGLISH = {
    "kitna": "how much", "kitni": "how much", "kitne": "how many", "kya": "what", "kaise": "how", "kab": "when", "kyu": "why", "kyun": "why",
    "khana": "food", "khaana": "food", "khau": "eat", "khaun": "eat", "khaye": "eat", "khaya": "ate", "khayi": "ate", "khaa": "eat",
    "chahiye": "need", "wajan": "weight", "vajan": "weight", "vazan": "weight", "neend": "sleep", "nind": "sleep", "paani": "water", "pani": "water",
    "dard": "pain", "kasrat": "exercise", "vyayam": "exercise", "pet": "belly", "charbi": "fat", "motapa": "fat", "chot": "injury",
    "patla": "lose weight", "ghatana": "lose", "badhana": "gain",
    "aaj": "today", "kal": "tomorrow", "subah": "morning", "raat": "night", "shaam": "evening", "nashta": "breakfast", "dopahar": "lunch",
    "batao": "tell", "bata": "tell", "dedo": "give", "chahta": "want", "chahti": "want", "hai": "", "hu": "", "hoon": "",
    "mera": "my", "meri": "my", "mujhe": "me", "ke": "", "ka": "", "ki": "", "se": "", "me": "", "mein": "", "aur": "and", "nahi": "not", "nhi": "not",
    "protin": "protein", "protien": "protein", "calori": "calorie", "calary": "calorie", "kalori": "calorie", "excercise": "exercise", "exersise": "exercise",
    "wieght": "weight", "weigth": "weight", "musle": "muscle", "muscel": "muscle", "diat": "diet", "deit": "diet", "suppliment": "supplement",
}
_STEM = [("ing", 4), ("ies", 4), ("ed", 4), ("es", 4), ("s", 3)]


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[’']", "", s)
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9.\s]", " ", s)).strip()


def stem(w: str) -> str:
    for suf, keep in _STEM:
        if len(w) > keep + len(suf) - 1 and w.endswith(suf) and not w.endswith("ss"):
            return w[: -len(suf)] + ("y" if suf == "ies" else "")
    return w


def words(s: str) -> list[str]:
    out = []
    for w in norm(s).split():
        w = w.strip(".")
        if not w:
            continue
        m = HINGLISH.get(w)
        if m is not None:
            out.extend(m.split())
            continue
        out.append(w)
    return out


def tokens(s: str) -> list[str]:
    ws = [stem(w) for w in words(s) if w not in STOP and len(w) > 1]
    return ws + [f"{a}_{b}" for a, b in zip(ws, ws[1:])]   # word pairs keep "lose fat" apart from "fat"


def char_grams(s: str, sizes=(3, 4)) -> list[str]:
    t = " " + " ".join(words(s)) + " "
    return [t[i:i + n] for n in sizes for i in range(len(t) - n + 1)]


class TfIdf:
    """TF-IDF vectors with cosine similarity, over any feature function."""

    def __init__(self, feats=tokens):
        self.feats, self.idf, self.docs = feats, {}, []

    def fit(self, texts: list[str]) -> "TfIdf":
        df = Counter()
        bags = [Counter(self.feats(t)) for t in texts]
        for b in bags:
            df.update(b.keys())
        n = len(bags)
        self.idf = {k: math.log((1 + n) / (1 + v)) + 1 for k, v in df.items()}
        self.docs = [self._vec(b) for b in bags]
        return self

    def _vec(self, bag: Counter) -> dict:
        v = {k: (1 + math.log(c)) * self.idf.get(k, 0.0) for k, c in bag.items() if k in self.idf}
        n = math.sqrt(sum(x * x for x in v.values())) or 1.0
        return {k: x / n for k, x in v.items()}

    def vec(self, text: str) -> dict:
        return self._vec(Counter(self.feats(text)))

    @staticmethod
    def cos(a: dict, b: dict) -> float:
        if len(a) > len(b):
            a, b = b, a
        return sum(x * b.get(k, 0.0) for k, x in a.items())

    def search(self, text: str, k: int = 3) -> list[tuple[int, float]]:
        q = self.vec(text)
        if not q:
            return []
        scores = sorted(((i, self.cos(q, d)) for i, d in enumerate(self.docs)), key=lambda x: -x[1])
        return scores[:k]


class NaiveBayes:
    """Multinomial Naive Bayes with add-one smoothing."""

    def __init__(self):
        self.prior, self.like, self.vocab = {}, {}, set()

    def fit(self, rows: list[tuple[list[str], str]]) -> "NaiveBayes":
        counts, totals, labels = defaultdict(Counter), Counter(), Counter()
        for toks, y in rows:
            labels[y] += 1
            counts[y].update(toks)
            totals[y] += len(toks)
            self.vocab.update(toks)
        n, v = sum(labels.values()), len(self.vocab) + 1
        self.prior = {y: math.log(c / n) for y, c in labels.items()}
        self.like = {y: ({t: math.log((c + 1) / (totals[y] + v)) for t, c in counts[y].items()}, math.log(1 / (totals[y] + v))) for y in labels}
        return self

    def proba(self, toks: list[str]) -> dict:
        known = [t for t in toks if t in self.vocab]
        if not known:
            return {}
        logs = {y: self.prior[y] + sum(self.like[y][0].get(t, self.like[y][1]) for t in known) for y in self.prior}
        m = max(logs.values())
        ex = {y: math.exp(s - m) for y, s in logs.items()}
        z = sum(ex.values())
        return {y: e / z for y, e in ex.items()}


class IntentModel:
    """Two models voting: Naive Bayes on words, and nearest examples on letter groups (catches typos and Hinglish)."""

    def __init__(self, seeds: dict[str, list[str]]):
        rows = [(tokens(x), y) for y, xs in seeds.items() for x in xs]
        self.nb = NaiveBayes().fit(rows)
        self.ex = [(x, y) for y, xs in seeds.items() for x in xs]
        self.knn = TfIdf(char_grams).fit([x for x, _ in self.ex])

    def predict(self, text: str) -> tuple[str | None, float, dict]:
        p_nb = self.nb.proba(tokens(text))
        votes = defaultdict(float)
        for i, s in self.knn.search(text, 5):
            votes[self.ex[i][1]] = max(votes[self.ex[i][1]], s)
        best_knn = max(votes.values()) if votes else 0.0
        labels = set(p_nb) | set(votes)
        if not labels:
            return None, 0.0, {}
        score = {y: 0.55 * p_nb.get(y, 0.0) + 0.45 * votes.get(y, 0.0) for y in labels}
        y = max(score, key=score.get)
        # confidence: the vote share, held down when the closest example is far away
        conf = score[y] * (0.6 + 0.4 * min(1.0, best_knn / 0.5))
        return y, round(conf, 3), score


NUM_WORDS = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
             "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60,
             "ek": 1, "do": 2, "teen": 3, "char": 4, "paanch": 5, "panch": 5, "chhe": 6, "saat": 7, "aath": 8, "half": 0.5, "aadha": 0.5}


def first_number(s: str, near: str = "", default=None):
    """The number next to a word: first_number("train 4 days a week", "day") -> 4."""
    t = norm(s)
    if near:
        m = re.search(r"(\d+(?:\.\d+)?|" + "|".join(NUM_WORDS) + r")\s*(?:x\s*)?(?:-\s*)?" + near, t)
        if m:
            v = m.group(1)
            return float(v) if re.match(r"\d", v) else NUM_WORDS[v]
        return default
    m = re.search(r"\d+(?:\.\d+)?", t)
    return float(m.group()) if m else default
