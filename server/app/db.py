"""FitPilot's databases (SQLite, standard library only), kept in two separate files by category:

catalog.db   reference data everyone reads: foods (17,000, from data/world_foods.json.gz) and exercises (876, from
             data/exercises.json), normalised into tables joined by foreign keys, with full-text search (FTS5).
             Rebuilt automatically when the shipped data changes, then opened READ-ONLY: nothing a request does can
             write to it.
accounts.db  private data: accounts, purchases and sign-in events. File mode 0600 in a 0700 folder, foreign keys,
             CHECK constraints, triggers, versioned migrations, secure delete, and daily online backups.

Security rules that apply to every query here:
- parameters only (`?` placeholders), never text pasted into SQL;
- passwords are scrypt hashes (main.py), never stored or logged; IP addresses and emails in the event log are keyed
  hashes (HMAC with the server secret), so the log can spot attacks without holding anyone's address;
- licence codes are kept only on the account they belong to; purchases keep a SHA-256 of the code, not the code.
"""
from __future__ import annotations

import gzip
import hashlib
import hmac
import json
import os
import re
import sqlite3
import stat
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
FOODS_SRC = os.getenv("WORLD_FOODS_PATH", os.path.join(HERE, "data", "world_foods.json.gz"))
EXERCISES_SRC = os.path.join(HERE, "data", "exercises.json")
CATALOG_VERSION = 1

_lock = threading.RLock()         # one writer at a time on accounts.db (re-entrant: nested calls are safe)
_local = threading.local()        # one read-only catalog connection per thread
_cfg = {"accounts": None, "catalog": None, "secret": b"", "backups": None}
_acc: sqlite3.Connection | None = None


# ---------------------------------------------------------------- shared helpers
def _secure_dir(path: str) -> None:
    os.makedirs(path or ".", exist_ok=True)
    try:
        os.chmod(path, stat.S_IRWXU)                      # 0700: only the server's user can list it
    except OSError:
        pass


def _secure_file(path: str) -> None:
    for p in (path, path + "-wal", path + "-shm"):
        try:
            if os.path.exists(p):
                os.chmod(p, stat.S_IRUSR | stat.S_IWUSR)  # 0600
        except OSError:
            pass


def _harden(c: sqlite3.Connection) -> None:
    c.execute("PRAGMA foreign_keys = ON")                # relations are enforced, not hoped for
    c.execute("PRAGMA trusted_schema = OFF")             # no functions run from inside schema objects
    c.execute("PRAGMA busy_timeout = 5000")
    c.execute("PRAGMA cell_size_check = ON")             # extra checks against a damaged file


def keyed(value: str) -> str:
    """A keyed hash (HMAC-SHA256) for the event log: the same input gives the same value, but it can't be reversed."""
    return hmac.new(_cfg["secret"] or b"fitpilot", str(value or "").lower().encode(), hashlib.sha256).hexdigest()[:32]


def lic_hash(code: str) -> str:
    return hashlib.sha256(str(code or "").encode()).hexdigest()


# ---------------------------------------------------------------- catalog.db (foods and exercises)
CATALOG_SCHEMA = """
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;

CREATE TABLE sources (
  id     INTEGER PRIMARY KEY,
  code   TEXT NOT NULL UNIQUE,
  name   TEXT NOT NULL,
  credit TEXT,
  rank   INTEGER NOT NULL DEFAULT 0            -- FitPilot's own and Indian dishes come first
);
CREATE TABLE food_groups (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE foods (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 250),
  source_id     INTEGER NOT NULL REFERENCES sources(id),
  group_id      INTEGER REFERENCES food_groups(id),
  diet          TEXT,
  kcal          REAL CHECK (kcal IS NULL OR kcal >= 0),
  protein_g     REAL CHECK (protein_g IS NULL OR protein_g >= 0),
  carbs_g       REAL CHECK (carbs_g IS NULL OR carbs_g >= 0),
  fat_g         REAL CHECK (fat_g IS NULL OR fat_g >= 0),
  fiber_g       REAL CHECK (fiber_g IS NULL OR fiber_g >= 0),
  sugar_g       REAL CHECK (sugar_g IS NULL OR sugar_g >= 0),
  sodium_mg     REAL CHECK (sodium_mg IS NULL OR sodium_mg >= 0),
  serving_label TEXT,
  serving_g     REAL CHECK (serving_g IS NULL OR serving_g > 0),
  brandish      INTEGER NOT NULL DEFAULT 0 CHECK (brandish IN (0, 1)),
  words         INTEGER NOT NULL DEFAULT 1,     -- words in the name, for ranking short generic names first
  stems         TEXT NOT NULL DEFAULT ''        -- the name's stemmed words, space-separated
);
CREATE INDEX foods_by_source  ON foods(source_id);
CREATE INDEX foods_by_group   ON foods(group_id);
CREATE INDEX foods_by_diet    ON foods(diet);
CREATE INDEX foods_by_protein ON foods(protein_g DESC);
CREATE INDEX foods_by_kcal    ON foods(kcal);
CREATE TABLE food_aliases (
  food_id INTEGER NOT NULL REFERENCES foods(id) ON DELETE CASCADE,
  alias   TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (food_id, alias)
) WITHOUT ROWID;
CREATE INDEX food_aliases_by_alias ON food_aliases(alias);
CREATE VIRTUAL TABLE foods_fts USING fts5(name, aliases, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3 4');

-- every food with its source and group: one row per food, joined
CREATE VIEW v_foods AS
  SELECT f.*, s.code AS src, s.name AS source, s.credit AS credit, s.rank AS src_rank, g.name AS grp
  FROM foods f
  JOIN sources s          ON s.id = f.source_id
  LEFT JOIN food_groups g ON g.id = f.group_id;

-- how many foods each source and group gives (GROUP BY over the joins)
CREATE VIEW v_food_counts AS
  SELECT s.name AS source, g.name AS grp, count(*) AS foods, round(avg(f.kcal)) AS avg_kcal
  FROM foods f JOIN sources s ON s.id = f.source_id LEFT JOIN food_groups g ON g.id = f.group_id
  GROUP BY s.id, g.id;

CREATE TABLE ex_categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE equipment     (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE muscles       (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE exercises (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  level        TEXT CHECK (level IN ('beginner', 'intermediate', 'expert')),
  mechanic     TEXT,
  category_id  INTEGER REFERENCES ex_categories(id),
  equipment_id INTEGER REFERENCES equipment(id),
  photo0       TEXT,
  photo1       TEXT
) WITHOUT ROWID;
CREATE INDEX exercises_by_category  ON exercises(category_id);
CREATE INDEX exercises_by_equipment ON exercises(equipment_id);
CREATE INDEX exercises_by_level     ON exercises(level);
-- many-to-many: which muscles each exercise works, and whether as the main mover or a helper
CREATE TABLE exercise_muscles (
  exercise_id TEXT    NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  muscle_id   INTEGER NOT NULL REFERENCES muscles(id),
  role        TEXT    NOT NULL CHECK (role IN ('main', 'also')),
  PRIMARY KEY (exercise_id, muscle_id)
) WITHOUT ROWID;
CREATE INDEX exercise_muscles_by_muscle ON exercise_muscles(muscle_id, role);
CREATE TABLE exercise_steps (
  exercise_id TEXT    NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  n           INTEGER NOT NULL CHECK (n > 0),
  text        TEXT    NOT NULL,
  PRIMARY KEY (exercise_id, n)
) WITHOUT ROWID;
CREATE VIRTUAL TABLE exercises_fts USING fts5(xid UNINDEXED, name, muscles, equipment, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');

-- every exercise with its category, equipment and muscles (joins plus grouped sub-selects)
CREATE VIEW v_exercises AS
  SELECT e.id, e.name, e.level, e.mechanic, c.name AS category, q.name AS equipment, e.photo0, e.photo1,
         (SELECT group_concat(m.name, ', ') FROM exercise_muscles em JOIN muscles m ON m.id = em.muscle_id
           WHERE em.exercise_id = e.id AND em.role = 'main') AS main_muscles,
         (SELECT group_concat(m.name, ', ') FROM exercise_muscles em JOIN muscles m ON m.id = em.muscle_id
           WHERE em.exercise_id = e.id AND em.role = 'also') AS also_muscles
  FROM exercises e
  LEFT JOIN ex_categories c ON c.id = e.category_id
  LEFT JOIN equipment q     ON q.id = e.equipment_id;

-- how many exercises train each muscle, split by role
CREATE VIEW v_muscle_counts AS
  SELECT m.name AS muscle, sum(em.role = 'main') AS as_main, sum(em.role = 'also') AS as_helper
  FROM muscles m LEFT JOIN exercise_muscles em ON em.muscle_id = m.id
  GROUP BY m.id ORDER BY as_main DESC;
"""

STOP = {"a", "an", "the", "of", "with", "and", "or", "in", "my", "some", "fresh", "plain", "piece", "pieces", "serving", "bowl", "cup", "plate", "glass", "raw"}
BRANDISH = re.compile(r"^[A-Z0-9&'.\- ]{4,}[,(]")
SRC_RANK = {"fitpilot": 3, "indb": 2, "usda": 1}


def _words(s: str) -> list[str]:
    return [w for w in re.findall(r"[^\W_]+", (s or "").lower()) if w not in STOP and not w.isdigit()]


def _stem(w: str) -> str:
    return w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w


def _source_fingerprint() -> str:
    h = hashlib.sha256(f"v{CATALOG_VERSION}".encode())
    for p in (FOODS_SRC, EXERCISES_SRC):
        if os.path.exists(p):
            st = os.stat(p)
            h.update(f"{p}:{st.st_size}:{int(st.st_mtime)}".encode())
    return h.hexdigest()


def _build_catalog(path: str) -> None:
    """Build catalog.db from the shipped JSON into a temporary file, then swap it in at once."""
    tmp = path + ".building"
    if os.path.exists(tmp):
        os.remove(tmp)
    c = sqlite3.connect(tmp)
    _harden(c)
    c.executescript(CATALOG_SCHEMA)
    with c:
        if os.path.exists(FOODS_SRC):
            with gzip.open(FOODS_SRC, "rt", encoding="utf-8") as f:
                d = json.load(f)
            for i, s in enumerate(d["sources"]):
                c.execute("INSERT INTO sources (id, code, name, credit, rank) VALUES (?, ?, ?, ?, ?)",
                          (i, s["code"], s["name"], s.get("credit") or None, SRC_RANK.get(s["code"], 0)))
            groups: dict[str, int] = {}
            for fid, x in enumerate(d["foods"], start=1):
                g = x[9]
                if g and g not in groups:
                    groups[g] = len(groups) + 1
                    c.execute("INSERT INTO food_groups (id, name) VALUES (?, ?)", (groups[g], g))
                own = sorted({_stem(w) for w in _words(x[0])})
                aliases = [a for a in (x[13] if len(x) > 13 and x[13] else []) if a]
                c.execute("""INSERT INTO foods (id, name, source_id, group_id, diet, kcal, protein_g, carbs_g, fat_g, fiber_g, sugar_g,
                             sodium_mg, serving_label, serving_g, brandish, words, stems) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                          (fid, x[0], x[1], groups.get(g), x[10], x[2], x[3], x[4], x[5], x[6], x[7], x[8], x[11], x[12] or None,
                           1 if BRANDISH.match(x[0]) else 0, max(1, len(own)), " ".join(own)))
                for a in dict.fromkeys(a.lower() for a in aliases):
                    c.execute("INSERT OR IGNORE INTO food_aliases (food_id, alias) VALUES (?, ?)", (fid, a))
                alias_words = " ".join({_stem(w) for w in _words(" ".join(aliases))})
                c.execute("INSERT INTO foods_fts (rowid, name, aliases) VALUES (?, ?, ?)", (fid, " ".join(own) + " " + x[0], alias_words))
        if os.path.exists(EXERCISES_SRC):
            ex = json.load(open(EXERCISES_SRC, encoding="utf-8"))
            ids: dict[tuple, int] = {}

            def ref(table: str, name):
                if not name:
                    return None
                k = (table, name.lower())
                if k not in ids:
                    ids[k] = len([1 for t in ids if t[0] == table]) + 1
                    c.execute(f"INSERT INTO {table} (id, name) VALUES (?, ?)", (ids[k], name))   # table name is a constant here
                return ids[k]
            for e in ex:
                lv = e.get("lv") if e.get("lv") in ("beginner", "intermediate", "expert") else None
                img = e.get("img") or []
                c.execute("INSERT INTO exercises (id, name, level, mechanic, category_id, equipment_id, photo0, photo1) VALUES (?,?,?,?,?,?,?,?)",
                          (e["id"], e["n"], lv, e.get("mech"), ref("ex_categories", e.get("cat")), ref("equipment", e.get("eq")),
                           img[0] if img else None, img[1] if len(img) > 1 else None))
                for role, key in (("main", "m1"), ("also", "m2")):
                    for m in e.get(key) or []:
                        c.execute("INSERT OR IGNORE INTO exercise_muscles (exercise_id, muscle_id, role) VALUES (?, ?, ?)", (e["id"], ref("muscles", m), role))
                for n, s in enumerate(e.get("st") or [], start=1):
                    c.execute("INSERT INTO exercise_steps (exercise_id, n, text) VALUES (?, ?, ?)", (e["id"], n, s))
                c.execute("INSERT INTO exercises_fts (xid, name, muscles, equipment) VALUES (?, ?, ?, ?)",
                          (e["id"], e["n"], " ".join((e.get("m1") or []) + (e.get("m2") or [])), e.get("eq") or ""))
        c.execute("INSERT INTO meta (k, v) VALUES ('fingerprint', ?), ('built', ?)", (_source_fingerprint(), str(int(time.time()))))
    c.execute("PRAGMA optimize")
    c.execute("INSERT INTO foods_fts (foods_fts) VALUES ('optimize')")
    c.commit()
    c.execute("VACUUM")
    c.close()
    os.replace(tmp, path)
    _secure_file(path)


def _catalog() -> sqlite3.Connection | None:
    path = _cfg["catalog"]
    if not path:
        return None
    c = getattr(_local, "cat", None)
    if c is None:
        if not os.path.exists(path):
            return None
        c = sqlite3.connect(f"file:{path}?mode=ro", uri=True, check_same_thread=False)   # read-only, always
        _harden(c)
        c.execute("PRAGMA query_only = ON")
        c.row_factory = sqlite3.Row
        _local.cat = c
    return c


def catalog_ready() -> bool:
    return _catalog() is not None


def _fts_query(terms: list[str]) -> str:
    """Each word quoted (so nothing the user types becomes FTS syntax), the last one as a prefix."""
    out = []
    for j, w in enumerate(terms):
        w = w.replace('"', "")
        out.append(f'"{w}"*' if j == len(terms) - 1 and len(w) >= 2 else f'"{w}"')
    return " AND ".join(out)


def food_search(q: str, limit: int = 20, *, group: str | None = None, diet: str | None = None, source: str | None = None,
                min_protein: float | None = None, max_kcal: float | None = None) -> list[dict] | None:
    """Full-text food search over the catalog, ranked like the in-memory search (start of name, whole phrase, short
    generic names, own and Indian dishes first), with optional filters. None when the catalog isn't there."""
    c = _catalog()
    if c is None:
        return None
    terms = [_stem(w) for w in _words(q)][:8]
    if not terms:
        return []
    where, args = ["foods_fts MATCH ?"], [_fts_query(terms)]
    if group:
        where.append("v.grp = ?"); args.append(group)
    if diet:
        where.append("v.diet = ?"); args.append(diet)
    if source:
        where.append("v.src = ?"); args.append(source)
    if min_protein is not None:
        where.append("v.protein_g >= ?"); args.append(float(min_protein))
    if max_kcal is not None:
        where.append("v.kcal <= ?"); args.append(float(max_kcal))
    rows = c.execute(f"""SELECT v.*, bm25(foods_fts, 4.0, 1.0) AS rel FROM foods_fts JOIN v_foods v ON v.id = foods_fts.rowid
                         WHERE {' AND '.join(where)} ORDER BY rel LIMIT 600""", args).fetchall()
    qn, want = " ".join(terms), set(terms)

    def score(r):
        name = r["name"].lower()
        s = 4.0 if name.startswith(terms[0]) else 0.0
        s += 3.0 if qn in name else 0.0
        s -= 0.35 * max(0, r["words"] - len(terms))
        s += 6.0 if set(r["stems"].split()) == want else 0.0
        s -= 2.5 if r["brandish"] else 0.0
        s += {3: 3.0, 2: 2.0, 1: 1.0}.get(r["src_rank"], 0.0)
        return s - 0.01 * r["rel"]
    rows = sorted(rows, key=score, reverse=True)[:max(1, min(50, limit))]
    return [_food_out(r) for r in rows]


def _food_out(r) -> dict:
    out = {"id": r["id"], "name": r["name"], "brand": None, "source": r["source"], "src": r["src"], "code": None, "country": None, "unit": "g",
           "group": r["grp"], "veg": r["diet"],
           "per100": {"kcal": r["kcal"], "p": r["protein_g"], "c": r["carbs_g"], "f": r["fat_g"], "fiber": r["fiber_g"], "sugar": r["sugar_g"], "sodium_mg": r["sodium_mg"]}}
    if r["serving_g"]:
        k = r["serving_g"] / 100
        out["serving"] = {"label": r["serving_label"] or f"{r['serving_g']:g} g", "g": r["serving_g"], "kcal": round((r["kcal"] or 0) * k),
                          "p": round((r["protein_g"] or 0) * k, 1), "c": round((r["carbs_g"] or 0) * k, 1), "f": round((r["fat_g"] or 0) * k, 1)}
    if r["credit"]:
        out["credit"] = r["credit"]
    return out


def food_groups() -> list[dict]:
    c = _catalog()
    if c is None:
        return []
    return [dict(r) for r in c.execute("""SELECT g.name, count(f.id) AS foods FROM food_groups g LEFT JOIN foods f ON f.group_id = g.id
                                          GROUP BY g.id HAVING foods > 0 ORDER BY foods DESC""")]


def exercise_search(q: str = "", *, muscle: str | None = None, equipment: str | None = None, level: str | None = None,
                    role: str = "main", limit: int = 30) -> list[dict]:
    """Exercises by words, by muscle (as the main mover or any role), equipment and level: joins across five tables."""
    c = _catalog()
    if c is None:
        return []
    where, args, join = [], [], ""
    terms = [w.replace('"', "") for w in _words(q)][:6]
    if terms:
        join += " JOIN exercises_fts ft ON ft.xid = e.id"
        where.append("exercises_fts MATCH ?"); args.append(" AND ".join(f'"{w}"*' for w in terms))
    if muscle:
        join += " JOIN exercise_muscles em ON em.exercise_id = e.id JOIN muscles m ON m.id = em.muscle_id"
        where.append("m.name = ?"); args.append(muscle)
        if role in ("main", "also"):
            where.append("em.role = ?"); args.append(role)
    if equipment:
        where.append("v.equipment = ?"); args.append(equipment)
    if level:
        where.append("v.level = ?"); args.append(level)
    sql = f"""SELECT DISTINCT v.* FROM exercises e JOIN v_exercises v ON v.id = e.id {join}
              {('WHERE ' + ' AND '.join(where)) if where else ''} ORDER BY v.name LIMIT ?"""
    return [dict(r) for r in c.execute(sql, args + [max(1, min(100, int(limit)))])]


def exercise(xid: str) -> dict | None:
    c = _catalog()
    if c is None:
        return None
    r = c.execute("SELECT * FROM v_exercises WHERE id = ?", (xid,)).fetchone()
    if not r:
        return None
    out = dict(r)
    out["steps"] = [s[0] for s in c.execute("SELECT text FROM exercise_steps WHERE exercise_id = ? ORDER BY n", (xid,))]
    return out


def catalog_stats() -> dict:
    c = _catalog()
    if c is None:
        return {}
    one = lambda sql: c.execute(sql).fetchone()[0]
    return {"foods": one("SELECT count(*) FROM foods"), "food_groups": one("SELECT count(*) FROM food_groups"),
            "exercises": one("SELECT count(*) FROM exercises"), "muscles": one("SELECT count(*) FROM muscles"),
            "built": int(one("SELECT v FROM meta WHERE k = 'built'"))}


# ---------------------------------------------------------------- accounts.db (private)
MIGRATIONS = [
    # 1: accounts (the table main.py has always made, so an existing file upgrades in place)
    """CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '',
         pw TEXT NOT NULL, license TEXT, sv INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, last_login INTEGER);""",
    # 2: country on the account
    "ALTER TABLE users ADD COLUMN country TEXT;",
    # 3: purchases and the sign-in log, linked to accounts; views and guards
    """
    CREATE TABLE purchases (
      id        INTEGER PRIMARY KEY,
      user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      provider  TEXT NOT NULL CHECK (provider IN ('razorpay', 'razorpay_pass', 'stripe', 'paypal', 'gift', 'admin')),
      ref       TEXT NOT NULL,
      plan      TEXT NOT NULL,
      state     TEXT,
      expires   INTEGER,
      lic_hash  TEXT NOT NULL,
      created   INTEGER NOT NULL,
      updated   INTEGER NOT NULL,
      UNIQUE (provider, ref)
    );
    CREATE INDEX purchases_by_user ON purchases(user_id, expires DESC);
    CREATE INDEX purchases_by_lic  ON purchases(lic_hash);
    CREATE TABLE auth_events (
      id       INTEGER PRIMARY KEY,
      user_id  INTEGER REFERENCES users(id) ON DELETE CASCADE,
      email_k  TEXT,
      ip_k     TEXT,
      kind     TEXT NOT NULL CHECK (kind IN ('signup', 'login', 'logout_all', 'locked')),
      ok       INTEGER NOT NULL CHECK (ok IN (0, 1)),
      at       INTEGER NOT NULL
    );
    CREATE INDEX auth_events_by_email ON auth_events(email_k, at);
    CREATE INDEX auth_events_by_ip    ON auth_events(ip_k, at);
    CREATE INDEX users_by_country     ON users(country);
    -- emails are kept lower-case and trimmed: the database refuses anything else
    CREATE TRIGGER users_email_clean_ins BEFORE INSERT ON users
      WHEN NEW.email <> lower(trim(NEW.email)) OR NEW.email NOT LIKE '%_@_%._%'
      BEGIN SELECT RAISE(ABORT, 'email must be a trimmed, lower-case address'); END;
    CREATE TRIGGER users_email_clean_upd BEFORE UPDATE OF email ON users
      WHEN NEW.email <> lower(trim(NEW.email)) OR NEW.email NOT LIKE '%_@_%._%'
      BEGIN SELECT RAISE(ABORT, 'email must be a trimmed, lower-case address'); END;
    -- a password is only ever stored as an scrypt hash
    CREATE TRIGGER users_pw_hashed_ins BEFORE INSERT ON users WHEN NEW.pw NOT LIKE 's1$%$%'
      BEGIN SELECT RAISE(ABORT, 'password must be hashed'); END;
    CREATE TRIGGER users_pw_hashed_upd BEFORE UPDATE OF pw ON users WHEN NEW.pw NOT LIKE 's1$%$%'
      BEGIN SELECT RAISE(ABORT, 'password must be hashed'); END;
    -- each account with its latest purchase and purchase count (LEFT JOIN + GROUP BY)
    CREATE VIEW v_accounts AS
      SELECT u.id, u.email, u.name, u.country, u.created, u.last_login,
             count(p.id) AS purchases, max(p.expires) AS pro_until,
             (SELECT p2.plan FROM purchases p2 WHERE p2.user_id = u.id ORDER BY p2.expires DESC LIMIT 1) AS last_plan
      FROM users u LEFT JOIN purchases p ON p.user_id = u.id
      GROUP BY u.id;
    -- paying customers by country and plan
    CREATE VIEW v_sales AS
      SELECT coalesce(u.country, '??') AS country, p.plan, p.provider, count(*) AS purchases,
             sum(p.expires > strftime('%s', 'now')) AS active
      FROM purchases p LEFT JOIN users u ON u.id = p.user_id
      GROUP BY country, p.plan, p.provider;
    """,
]


def _acc_conn() -> sqlite3.Connection:
    global _acc
    if _acc is None:
        path = _cfg["accounts"]
        _secure_dir(os.path.dirname(path))
        old_umask = os.umask(0o077)
        try:
            _acc = sqlite3.connect(path, check_same_thread=False)
        finally:
            os.umask(old_umask)
        _harden(_acc)
        _acc.execute("PRAGMA journal_mode = WAL")
        _acc.execute("PRAGMA synchronous = NORMAL")
        _acc.execute("PRAGMA secure_delete = ON")       # deleted rows are overwritten, not left in the file
        _migrate(_acc)
        _secure_file(path)
    return _acc


def _migrate(c: sqlite3.Connection) -> None:
    have = c.execute("PRAGMA user_version").fetchone()[0]
    if have == 0 and c.execute("SELECT 1 FROM sqlite_master WHERE name = 'users'").fetchone():
        cols = [r[1] for r in c.execute("PRAGMA table_info(users)")]
        have = 2 if "country" in cols else 1                  # a file from before migrations were numbered
    for n, sql in enumerate(MIGRATIONS, start=1):
        if n <= have:
            continue
        try:                                                   # each step all-or-nothing, version bumped in the same transaction
            c.executescript(f"BEGIN IMMEDIATE;\n{sql}\nPRAGMA user_version = {int(n)};\nCOMMIT;")
        except Exception:
            c.execute("ROLLBACK") if c.in_transaction else None
            raise


def accounts() -> sqlite3.Connection:
    """The private accounts database (shared connection; callers hold `lock` while writing)."""
    return _acc_conn()


lock = _lock


def record_event(kind: str, ok: bool, *, user_id: int | None = None, email: str | None = None, ip: str | None = None) -> None:
    with _lock:
        c = _acc_conn()
        c.execute("INSERT INTO auth_events (user_id, email_k, ip_k, kind, ok, at) VALUES (?, ?, ?, ?, ?, ?)",
                  (user_id, keyed(email) if email else None, keyed(ip) if ip else None, kind, 1 if ok else 0, int(time.time())))
        c.commit()


def failed_logins(email: str, minutes: int = 15) -> int:
    with _lock:
        return _acc_conn().execute("SELECT count(*) FROM auth_events WHERE email_k = ? AND kind = 'login' AND ok = 0 AND at > ?",
                                   (keyed(email), int(time.time()) - minutes * 60)).fetchone()[0]


def record_purchase(payload: dict, code: str) -> None:
    """Every licence the server issues is a purchase row (one per provider + payment reference, kept up to date)."""
    provider, ref = payload.get("provider"), payload.get("pid") or payload.get("sid") or payload.get("ref")
    if not provider or not ref or provider not in ("razorpay", "razorpay_pass", "stripe", "paypal", "gift", "admin"):
        return
    now = int(time.time())
    with _lock:
        c = _acc_conn()
        c.execute("""INSERT INTO purchases (provider, ref, plan, state, expires, lic_hash, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT (provider, ref) DO UPDATE SET plan = excluded.plan, state = excluded.state, expires = excluded.expires,
                       lic_hash = excluded.lic_hash, updated = excluded.updated""",
                  (provider, str(ref), str(payload.get("plan") or ""), payload.get("state"), payload.get("exp"), lic_hash(code), now, now))
        c.commit()


def link_purchase(user_id: int, code: str) -> None:
    with _lock:
        c = _acc_conn()
        c.execute("UPDATE purchases SET user_id = ? WHERE lic_hash = ? AND user_id IS NULL", (user_id, lic_hash(code)))
        c.commit()


def purchases_of(user_id: int) -> list[dict]:
    with _lock:
        c = _acc_conn()
        rows = c.execute("""SELECT p.plan, p.provider, p.state, p.expires, p.created FROM purchases p JOIN users u ON u.id = p.user_id
                            WHERE u.id = ? ORDER BY p.created DESC LIMIT 50""", (user_id,)).fetchall()
    return [{"plan": r[0], "provider": r[1], "state": r[2], "expires": r[3], "created": r[4]} for r in rows]


def admin_report() -> dict:
    with _lock:
        c = _acc_conn()
        users = c.execute("SELECT count(*) FROM users").fetchone()[0]
        sales = [dict(zip(("country", "plan", "provider", "purchases", "active"), r)) for r in c.execute("SELECT * FROM v_sales ORDER BY purchases DESC LIMIT 100")]
        fails = c.execute("SELECT count(*) FROM auth_events WHERE kind = 'login' AND ok = 0 AND at > ?", (int(time.time()) - 86400,)).fetchone()[0]
        countries = [dict(zip(("country", "accounts"), r)) for r in c.execute("SELECT coalesce(country, '??'), count(*) FROM users GROUP BY country ORDER BY 2 DESC LIMIT 50")]
    return {"accounts": users, "countries": countries, "sales": sales, "failed_logins_24h": fails, "catalog": catalog_stats()}


def housekeeping(keep_days: int = 90, keep_backups: int = 7) -> None:
    """Drop old sign-in events, check the file, and keep a dated online backup (the last `keep_backups`)."""
    with _lock:
        c = _acc_conn()
        c.execute("DELETE FROM auth_events WHERE at < ?", (int(time.time()) - keep_days * 86400,))
        c.commit()
        ok = c.execute("PRAGMA quick_check").fetchone()[0]
        if ok != "ok":
            raise RuntimeError("accounts.db failed its integrity check: " + str(ok))
        bdir = _cfg["backups"]
        if bdir:
            _secure_dir(bdir)
            dest = os.path.join(bdir, time.strftime("accounts-%Y%m%d.db"))
            if not os.path.exists(dest):
                old_umask = os.umask(0o077)
                try:
                    b = sqlite3.connect(dest)
                    c.backup(b)                             # a consistent copy while the server keeps running
                    b.close()
                finally:
                    os.umask(old_umask)
            files = sorted(f for f in os.listdir(bdir) if f.startswith("accounts-") and f.endswith(".db"))
            for f in files[:-keep_backups]:
                os.remove(os.path.join(bdir, f))


def init(accounts_path: str, catalog_path: str | None, secret: str | bytes, backups: str | None = None) -> None:
    _cfg.update(accounts=accounts_path, catalog=catalog_path, secret=secret.encode() if isinstance(secret, str) else secret, backups=backups)
    _acc_conn()
    if catalog_path:
        _secure_dir(os.path.dirname(catalog_path))
        fresh = False
        if os.path.exists(catalog_path):
            try:
                c = sqlite3.connect(f"file:{catalog_path}?mode=ro", uri=True)
                fresh = c.execute("SELECT v FROM meta WHERE k = 'fingerprint'").fetchone()[0] == _source_fingerprint()
                c.close()
            except Exception:
                fresh = False
        if not fresh:
            _build_catalog(catalog_path)
            _local.__dict__.clear()
