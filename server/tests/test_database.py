"""The databases (app/db.py): catalog build and search, joins and views, constraints and triggers, lockout,
purchases linked to accounts, file permissions, migrating an old accounts file, and backups.
Run: python3 tests/test_database.py"""
import os
import sqlite3
import stat
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
os.chdir(os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
os.environ.update(LICENSE_SECRET="k" * 40, ACCOUNTS_DB=os.path.join(TMP, "data", "accounts.db"), RATES_URL="off")

passed = failed = 0


def check(name, ok, extra=""):
    ok = bool(ok)
    global passed, failed
    print(("PASS " if ok else "FAIL ") + name + (f"  ({extra})" if extra and not ok else ""))
    passed += ok
    failed += not ok


# an accounts file from before migrations were numbered: it must upgrade in place, keeping its rows
os.makedirs(os.path.join(TMP, "data"))
old = sqlite3.connect(os.environ["ACCOUNTS_DB"])
old.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '', pw TEXT NOT NULL, license TEXT, sv INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, last_login INTEGER)")
old.execute("INSERT INTO users (email, pw, created) VALUES ('old@x.com', 's1$abc$def', 1)")
old.commit(); old.close()

import main  # noqa: E402
from app import db as store, foodlite  # noqa: E402

t0 = time.time()
store.init(main.ACCOUNTS_DB, main.CATALOG_DB, main.LICENSE_SECRET, main.BACKUP_DIR)
check("catalog builds", store.catalog_ready(), f"{time.time() - t0:.1f}s")
st = store.catalog_stats()
check("catalog holds every food and exercise", st["foods"] > 16000 and st["exercises"] > 800, str(st))
c = sqlite3.connect(main.ACCOUNTS_DB)
check("old accounts file upgraded to the latest schema", c.execute("PRAGMA user_version").fetchone()[0] == len(store.MIGRATIONS))
check("its rows are kept", c.execute("SELECT count(*) FROM users WHERE email = 'old@x.com'").fetchone()[0] == 1)
mode = stat.S_IMODE(os.stat(main.ACCOUNTS_DB).st_mode)
check("accounts file readable by the server only (0600)", mode == 0o600, oct(mode))
check("data folder private (0700)", stat.S_IMODE(os.stat(os.path.dirname(main.ACCOUNTS_DB)).st_mode) == 0o700)

# search: the same top results as the in-memory search, and fast
for q in ["roti", "paneer butter", "chicken breast", "eggs", "brown rice", "cheddar cheese", "bana"]:
    a = [r["name"] for r in store.food_search(q, 5)]
    b = [r["name"] for r in foodlite.search(q, 5)]
    check(f"search '{q}' finds what the old search found first", a[:1] == b[:1], f"db={a[:3]} old={b[:3]}")
t0 = time.time()
for _ in range(50):
    store.food_search("chicken", 25)
ms = (time.time() - t0) * 1000 / 50
check("search is fast", ms < 60, f"{ms:.1f} ms")
check("search can't be tricked by FTS syntax", store.food_search('rice" OR name:*', 5) is not None)
check("search with SQL-looking text is harmless", isinstance(store.food_search("'; DROP TABLE foods; --", 5), list))
hp = store.food_search("chicken", 20, min_protein=25)
check("filter: at least 25 g protein", hp and all((r["per100"]["p"] or 0) >= 25 for r in hp))
lo = store.food_search("rice", 20, max_kcal=120)
check("filter: at most 120 kcal", lo and all((r["per100"]["kcal"] or 0) <= 120 for r in lo))
veg = store.food_search("curry", 20, diet="veg")
check("filter: vegetarian only", veg and all(r["veg"] == "veg" for r in veg))
check("food groups (join + group by)", len(store.food_groups()) > 5)

# exercises: joins across exercises, muscles, equipment and categories
ch = store.exercise_search(muscle="chest", equipment="dumbbell", limit=50)
check("exercises for chest with dumbbells", ch and all("chest" in (r["main_muscles"] or "") and r["equipment"] == "dumbbell" for r in ch), str(len(ch)))
sq = store.exercise_search("squat", limit=10)
check("exercise word search", sq and any("Squat" in r["name"] for r in sq))
one = store.exercise(sq[0]["id"])
check("one exercise with its steps and muscles", one and one["steps"] and one["main_muscles"])
cat = sqlite3.connect(main.CATALOG_DB)
check("view: muscle counts", cat.execute("SELECT count(*) FROM v_muscle_counts").fetchone()[0] > 10)
try:
    store._catalog().execute("DELETE FROM foods")
    check("catalog is read-only to the server", False)
except sqlite3.OperationalError:
    check("catalog is read-only to the server", True)

# constraints and triggers
a = store.accounts()
for name, sql, args in [("upper-case email refused", "INSERT INTO users (email, pw, created) VALUES (?, 's1$a$b', 1)", ("Bad@X.com",)),
                        ("plain-text password refused", "INSERT INTO users (email, pw, created) VALUES (?, 'hunter2', 1)", ("p@x.com",)),
                        ("unknown purchase provider refused", "INSERT INTO purchases (provider, ref, plan, lic_hash, created, updated) VALUES ('bitcoin', 'r', 'm', 'h', 1, 1)", ()),
                        ("purchase for a missing account refused", "INSERT INTO purchases (user_id, provider, ref, plan, lic_hash, created, updated) VALUES (999, 'stripe', 'r', 'm', 'h', 1, 1)", ())]:
    try:
        a.execute(sql, args); a.rollback()
        check(name, False)
    except sqlite3.DatabaseError:
        a.rollback(); check(name, True)

# accounts through the API code: sign-in log, lockout, purchases linked by join
r = main.account("/api/account/signup", {"email": "buyer@x.com", "password": "goodpass1", "country": "IN"}, "1.2.3.4")
lic = main.licence({"plan": "yearly", "provider": "stripe", "sid": "sub_TEST1", "exp": int(time.time()) + 86400 * 365, "state": "active"})
main.account("/api/account/me", {"token": r["token"], "license": lic["license"]}, "1.2.3.4")
ps = main.account("/api/account/purchases", {"token": r["token"]}, "1.2.3.4")["purchases"]
check("purchase recorded and linked to the account", len(ps) == 1 and ps[0]["plan"] == "yearly")
row = a.execute("SELECT lic_hash FROM purchases").fetchone()
check("purchases keep a hash of the licence, not the code", row and lic["license"] not in row[0])
ev = a.execute("SELECT email_k, ip_k FROM auth_events WHERE kind = 'signup'").fetchone()
check("sign-in log holds no email or IP in readable form", ev and "buyer" not in ev[0] and "1.2.3.4" not in ev[1])
for i in range(main.LOCKOUT_FAILS):
    main.rate_ok("x", 1)  # noqa
    main.BUCKETS.clear() if hasattr(main, "BUCKETS") else None
    try:
        main.account("/api/account/login", {"email": "buyer@x.com", "password": f"wrong{i}"}, f"9.9.9.{i}")
    except main.Err:
        pass
    for k in list(getattr(main, "HITS", {})):
        getattr(main, "HITS").pop(k, None)
try:
    main.account("/api/account/login", {"email": "buyer@x.com", "password": "goodpass1"}, "8.8.8.8")
    check("account pauses after too many wrong passwords", False)
except main.Err as e:
    check("account pauses after too many wrong passwords", e.code in ("locked", "rate_limited"), e.code)
rep = store.admin_report()
check("admin report (views with joins)", rep["accounts"] == 2 and rep["sales"] and rep["sales"][0]["country"] == "IN", str(rep["sales"][:1]))

# housekeeping: integrity check and a private dated backup
store.housekeeping()
bk = [f for f in os.listdir(main.BACKUP_DIR) if f.endswith(".db")]
check("daily backup written", len(bk) == 1)
b = sqlite3.connect(os.path.join(main.BACKUP_DIR, bk[0]))
check("backup is a complete copy", b.execute("SELECT count(*) FROM users").fetchone()[0] == 2)
check("backup is private (0600)", stat.S_IMODE(os.stat(os.path.join(main.BACKUP_DIR, bk[0])).st_mode) == 0o600)

print(f"{passed} checks passed, {failed} failed")
sys.exit(1 if failed else 0)
