"""FitPilot's own engine: answers the app's AI tasks on the server in milliseconds, without outside AI.

run() takes the task the app names (log, coach, plan, meals, swap, profile) with its data, and returns the answer in the
exact shape the app's prompt asks for, plus how sure it is. The server uses outside AI only when this returns None
(a photo, a question it isn't sure about, or a language other than English for chat).
"""
from __future__ import annotations

from typing import Any

from . import calc, coach, foodlog, planner, profile

KINDS = ("log", "coach", "plan", "meals", "swap", "profile")
MIN_CONF = {"log": 0.75, "coach": 0.45, "plan": 0.0, "meals": 0.0, "swap": 0.0, "profile": 0.5}


def _dict(x) -> dict:
    return x if isinstance(x, dict) else {}


def run(kind: str, data: dict, messages: list[dict] | None = None, lang: str = "en", force: bool = False) -> dict | None:
    """{"value": ...} for JSON tasks or {"text": ...} for chat, with "confidence"; None to hand over to outside AI.
    force=True returns the best answer it has even when unsure (used when outside AI is down)."""
    d = _dict(data)
    if kind not in KINDS:
        return None
    if kind == "coach" and lang not in ("en", "", None) and not force:
        return None   # chat in Hindi, Spanish or Chinese reads better from the outside AI
    out: Any
    if kind == "log":
        text = str(d.get("text") or "")[:800]
        if not text.strip():
            return None
        out, conf = foodlog.log(text, _dict(d.get("ctx")))
    elif kind == "coach":
        hist = [m for m in (messages or []) if isinstance(m, dict)]
        q = str(d.get("q") or (hist[-1].get("content") if hist else "") or "")
        txt, conf = coach.answer(q, _dict(d.get("ctx")), hist, force=force)
        if txt is None:
            return None
        out = txt
    elif kind == "plan":
        pr, t = _dict(d.get("profile")), _dict(d.get("targets")) or None
        out, conf = planner.week_plan(pr, t or calc.targets(pr)), 0.9
    elif kind == "meals":
        pr, t = _dict(d.get("profile")), _dict(d.get("targets")) or None
        out, conf = planner.meals(pr, t or calc.targets(pr), d.get("kind") if d.get("kind") in ("veg", "vegan", "nonveg", "egg") else None, str(d.get("seed") or "")), 0.85
    elif kind == "swap":
        out, conf = planner.swap(_dict(d.get("exercise")), _dict(d.get("profile"))), 0.8
    else:
        out, conf = profile.read(str(d.get("text") or "")[:3000])
    if conf < MIN_CONF[kind] and not force:
        return None
    return ({"text": out} if kind == "coach" else {"value": out}) | {"confidence": conf, "engine": "fitpilot"}
