"""The engine's tables: the app's own food table, exercise library and form guides (copied by
tools/export_brain_data.js), plus the 876-exercise library already on the server."""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).parent


def _rx(o) -> re.Pattern:
    return re.compile(o["re"], re.I if o.get("i") else 0)


@lru_cache(maxsize=1)
def app() -> dict:
    d = json.loads((HERE / "data" / "app_data.json").read_text())
    d["UNITS"] = [(_rx(r), u) for r, u in d["UNITS"]]
    d["EX_SLOT_RE"] = [(_rx(r), s) for r, s in d["EX_SLOT_RE"]]
    d["FORM_LIB"] = [(_rx(r), steps, avoid) for r, steps, avoid in d["FORM_LIB"]]
    return d


@lru_cache(maxsize=1)
def exercises() -> list[dict]:
    return json.loads((HERE.parent / "data" / "exercises.json").read_text())
