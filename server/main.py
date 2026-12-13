"""FitPilot server: the website, secure payments (Razorpay UPI/cards, Stripe cards), Pro licences, the AI chain and ads settings.

Standard library only (Python 3.10+). Every secret comes from environment variables set on the host (Render, GoDaddy, ...),
never from files in this folder. Run:  python3 main.py   (PORT defaults to 8000)

After a payment the server signs a licence code that the phone keeps. The server never trusts the phone about money: it asks
Razorpay or Stripe for the payment's status and amount with your secret keys first.

Email accounts (optional for users): one small SQLite file (ACCOUNTS_DB) holds each account's email, name, a scrypt password
hash and the Pro licence code, so Pro follows the person to a new phone. Passwords are never stored or logged.
"""
from __future__ import annotations

import base64, hashlib, hmac, json, math, sqlite3, mimetypes, os, re, secrets, sys, threading, time, urllib.error, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
WEB = os.path.abspath(os.environ.get("WEB_DIR") or os.path.join(HERE, "web"))     # the app's files
EXTRA = os.path.join(HERE, "public")                                             # standalone.js, config.js, legal pages


def env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def env_int(name: str, default: int) -> int:
    try:
        return int(float(env(name, str(default))))
    except ValueError:
        return default


def env_bool(name: str, default: bool) -> bool:
    v = env(name).lower()
    return default if not v else v in ("1", "true", "yes", "on")


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


# ---------------------------------------------------------------- settings
PUBLIC_URL = env("PUBLIC_URL").rstrip("/")
LICENSE_SECRET = env("LICENSE_SECRET")
SIGNING_OK = len(LICENSE_SECRET) >= 24 and "example" not in LICENSE_SECRET.lower()
RZP_ID, RZP_SECRET = env("RAZORPAY_KEY_ID"), env("RAZORPAY_KEY_SECRET")
# Razorpay International Payments (switch it on in the Razorpay Dashboard: Account & Settings > International payments).
# With it on, people in every country pay through Razorpay in their own currency with Visa, Mastercard, Amex or PayPal;
# India keeps UPI, Google Pay, PhonePe, cards and netbanking. RAZORPAY_INTERNATIONAL=0 keeps Razorpay to India only.
RZP_INTL = env_bool("RAZORPAY_INTERNATIONAL", True)
STRIPE_KEY = env("STRIPE_SECRET_KEY")
TRIAL_DAYS = env_int("TRIAL_DAYS", 7)
FREE_TIER = env_bool("FREE_TIER_ENABLED", True)
FREE_PROMPTS = env_int("FREE_PROMPTS", 3)
PRO_PROMPTS = env_int("PRO_PROMPTS", 100)
DAILY_AI_LIMIT = env_int("DAILY_AI_LIMIT", 150)
IP_DAILY_AI_LIMIT = env_int("IP_DAILY_AI_LIMIT", 1000)
IP_RATE_PER_MIN = env_int("IP_RATE_LIMIT_PER_MIN", 90)
BILLING_RATE_PER_MIN = env_int("BILLING_RATE_PER_MIN", 30)
TRIALS_PER_IP = env_int("TRIALS_PER_IP_PER_DAY", 20)
PAID_AI_DAILY = env_int("PAID_AI_DAILY_LIMIT", 500)
CLIENT_IP_HEADER = env("CLIENT_IP_HEADER", "auto").lower()
ADMIN_KEY = env("ADMIN_KEY")
ACCOUNTS_DB = env("ACCOUNTS_DB") or os.path.join(HERE, "data", "accounts.db")   # on Render: a persistent disk, e.g. /var/data/accounts.db
SESSION_DAYS = env_int("SESSION_DAYS", 90)
AUTH_RATE_PER_MIN = env_int("AUTH_RATE_PER_MIN", 10)
CATALOG_DB = env("CATALOG_DB") or os.path.join(os.path.dirname(ACCOUNTS_DB) or ".", "catalog.db")   # foods and exercises, rebuilt from the shipped data
BACKUP_DIR = env("BACKUP_DIR") or os.path.join(os.path.dirname(ACCOUNTS_DB) or ".", "backups")
LOCKOUT_FAILS = env_int("LOCKOUT_FAILS", 8)          # wrong passwords for one email within 15 minutes before it's paused

with open(os.path.join(HERE, "prices.json"), encoding="utf-8") as f:
    PRICE_TABLE = json.load(f)
PLAN_DAYS = {"monthly": 30, "yearly": 365, "pass1": 31, "pass3": 92, "pass12": 366}
ZERO_DEC = {"JPY", "KRW", "IDR", "VND", "CLP"}
# Prices are set once in US dollars (BASE_USD) and turned into every local currency with the day's exchange rate,
# rounded to a price that looks natural there (₹269, €2.49, ¥459). PRICE_INR_MONTHLY=249 still fixes one by hand.
BASE_USD = dict(PRICE_TABLE.get("base_usd") or {"monthly": 3.0, "yearly": 10.0, "pass1": 3.0, "pass3": 8.0, "pass12": 10.0})
for _k in list(BASE_USD):
    if env(f"PRICE_USD_{_k.upper()}"):
        try:
            BASE_USD[_k] = float(env(f"PRICE_USD_{_k.upper()}"))
        except ValueError:
            pass
RATES_URL = env("RATES_URL", "https://open.er-api.com/v6/latest/USD")   # free daily rates; RATES_URL=off keeps the built-in ones
RATES = {"rates": dict(PRICE_TABLE.get("rates") or {}), "source": "built-in", "at": 0}


def nice_price(cur: str, v: float) -> float:
    """A local price that reads naturally: whole amounts ending in 9 for big numbers, .49/.99 for small ones."""
    if v >= 1000:
        step = 10 ** (len(str(int(v))) - 2)
        return float(max(step, math.floor(v / step + 0.5) * step) - 1)
    if cur in ZERO_DEC or v >= 100:
        return float(max(10, math.floor(v / 10 + 0.5) * 10) - 1)
    if v >= 10:
        return round(max(1, math.floor(v + 0.5)) - 0.01, 2)
    return round(max(0.5, math.floor(v * 2 + 0.5) / 2) - 0.01, 2)


def build_prices() -> None:
    cur_list = sorted({c["currency"] for c in PRICE_TABLE["countries"]} | {"USD"})
    table = {}
    for cur in cur_list:
        r = RATES["rates"].get(cur)
        if not r:
            continue
        table[cur] = {plan: (float(usd) if cur == "USD" else nice_price(cur, usd * float(r))) for plan, usd in BASE_USD.items()}
        for plan in table[cur]:
            v = env(f"PRICE_{cur}_{plan.upper()}")
            if v and cur != "USD":
                try:
                    table[cur][plan] = float(v)
                except ValueError:
                    pass
    PRICE_TABLE["prices"] = table
    for k, p in PRICE_TABLE["passes"].items():
        if "INR" in table and k in table["INR"]:
            p["price"] = table["INR"][k]


def refresh_rates() -> None:
    if RATES_URL.lower() in ("", "off", "none"):
        return
    try:
        j = http("GET", RATES_URL, timeout=15)
        got = j.get("rates") if isinstance(j, dict) else None
        if got and abs(float(got.get("USD", 1)) - 1) < 1e-6:
            fresh = {k: float(v) for k, v in got.items() if k in RATES["rates"] and float(v) > 0}
            # a wild jump (a bad feed) is ignored for that currency
            for k, v in fresh.items():
                old = RATES["rates"].get(k)
                if old and not (old / 3 < v < old * 3):
                    continue
                RATES["rates"][k] = v
            RATES.update(source="live", at=int(time.time()))
            build_prices()
            log("exchange rates updated", len(fresh))
    except Exception as e:
        log("exchange rates: kept the last ones", type(e).__name__)


build_prices()


def promo_codes() -> dict:
    """PROMO_CODES=LAUNCH20=20,FRIENDS=50@2026-12-31"""
    out = {}
    for part in env("PROMO_CODES").split(","):
        m = re.fullmatch(r"\s*([A-Za-z0-9_-]{2,24})\s*=\s*(\d{1,2})\s*(?:@\s*(\d{4}-\d{2}-\d{2}))?\s*", part)
        if m and 1 <= int(m.group(2)) <= 90:
            until = m.group(3)
            if until and time.strftime("%Y-%m-%d") > until:
                continue
            out[m.group(1).upper()] = {"percent": int(m.group(2)), "until": until}
    return out


def price_of(cur: str, plan: str, promo: str | None) -> float:
    v = float(PRICE_TABLE["prices"][cur][plan])
    pc = promo_codes().get(str(promo or "").upper())
    if pc:
        dec = 0 if cur in ZERO_DEC or cur == "INR" else 2
        f = 10 ** dec
        v = max(round(v * (100 - pc["percent"]) / 100 * f) / f, 1 if not dec else 0.5)
    return v


def minor(cur: str, v: float) -> int:
    return int(round(v)) if cur in ZERO_DEC else int(round(v * 100))


def providers() -> list[str]:
    if not SIGNING_OK:
        return []
    out = []
    if RZP_ID and RZP_SECRET:
        out.append("razorpay")
    if STRIPE_KEY:
        out.append("stripe")
    if play.ready():
        out.append("play")      # Google Play Billing: only the Play Store app uses it
    return out


# ---------------------------------------------------------------- signing (licences and trials)
def b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def sign(kind: str, payload: dict) -> str:
    body = b64e(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode())
    mac = hmac.new(LICENSE_SECRET.encode(), f"{kind}.{body}".encode(), hashlib.sha256).digest()
    return f"{kind}.{body}.{b64e(mac)}"


def unsign(kind: str, token: str) -> dict | None:
    if not SIGNING_OK or not isinstance(token, str) or len(token) > 4096:
        return None
    parts = token.strip().split(".")
    if len(parts) != 3 or parts[0] != kind:
        return None
    want = hmac.new(LICENSE_SECRET.encode(), f"{kind}.{parts[1]}".encode(), hashlib.sha256).digest()
    try:
        if not hmac.compare_digest(want, b64d(parts[2])):
            return None
        return json.loads(b64d(parts[1]))
    except Exception:
        return None


def licence(p: dict) -> dict:
    """The licence object the app keeps: the signed code plus readable fields."""
    p = dict(p)
    p["iat"] = int(time.time())
    code = sign("FP1", p)
    try:
        db(); store.record_purchase(p, code)
    except Exception as e:
        log("purchase record failed", type(e).__name__)
    out = {k: p.get(k) for k in ("plan", "provider", "exp", "renews", "ends", "prepaid", "cancelled", "paid", "state")}
    out.update(license=code, active=p.get("exp", 0) > time.time() and p.get("state") != "refunded")
    return out


# ---------------------------------------------------------------- email accounts
EMAIL_RE = re.compile(r"^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$")
from app import db as store
from app import play
DB_LOCK = store.lock
DUMMY_HASH = None


def db() -> sqlite3.Connection:
    """The private accounts database (app/db.py: migrations, foreign keys, triggers, 0600 file, secure delete)."""
    from app import db as store
    if store._cfg["accounts"] is None:
        store.init(ACCOUNTS_DB, None, LICENSE_SECRET or "", BACKUP_DIR)
    return store.accounts()


def clean_country(v) -> str | None:
    c = str(v or "").strip().upper()
    return c if any(x["code"] == c for x in PRICE_TABLE["countries"]) else None


def pw_hash(pw: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    d = hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1, dklen=32, maxmem=64 * 1024 * 1024)
    return f"s1${b64e(salt)}${b64e(d)}"


def pw_ok(pw: str, stored: str) -> bool:
    try:
        _, s, d = stored.split("$")
        return hmac.compare_digest(pw_hash(pw, b64d(s)).split("$")[2], d)
    except Exception:
        return False


def clean_email(v) -> str:
    e = str(v or "").strip().lower()
    if len(e) > 254 or not EMAIL_RE.match(e):
        raise Err(400, "bad_email", "Enter a valid email address.")
    return e


def clean_pw(v) -> str:
    pw = str(v or "")
    if len(pw) < 8:
        raise Err(400, "weak_password", "Use at least 8 characters for your password.")
    if len(pw) > 200:
        raise Err(400, "weak_password", "That password is too long.")
    return pw


def acct_out(row) -> dict:
    with DB_LOCK:
        c = db().execute("SELECT country FROM users WHERE id = ?", (row[0],)).fetchone()
    return {"email": row[1], "name": row[2], "country": c[0] if c else None}


def session(row) -> dict:
    now = int(time.time())
    tok = sign("FPA", {"u": row[0], "sv": row[3], "iat": now, "exp": now + SESSION_DAYS * 86400})
    return {"token": tok, "account": acct_out(row), "license": lic_out(row[4])}


def lic_out(code):
    p = unsign("FP1", code or "")
    if not p:
        return None
    out = {k: p.get(k) for k in ("plan", "provider", "exp", "renews", "ends", "prepaid", "cancelled", "paid", "state")}
    out.update(license=code, active=p.get("exp", 0) > time.time() and p.get("state") != "refunded")
    return out


def who(token) -> tuple:
    p = unsign("FPA", str(token or ""))
    if not p or p.get("exp", 0) < time.time():
        raise Err(401, "signed_out", "Your session has ended. Log in again.")
    with DB_LOCK:
        row = db().execute("SELECT id, email, name, sv, license FROM users WHERE id = ?", (p.get("u"),)).fetchone()
    if not row or row[3] != p.get("sv"):
        raise Err(401, "signed_out", "Your session has ended. Log in again.")
    return row


def keep_license(uid: int, code) -> None:
    """Remember the better of the account's licence and this one (the later expiry wins)."""
    new = unsign("FP1", str(code or ""))
    if not new:
        return
    with DB_LOCK:
        cur = db().execute("SELECT license FROM users WHERE id = ?", (uid,)).fetchone()
        old = unsign("FP1", (cur or [None])[0] or "")
        if not old or new.get("exp", 0) >= old.get("exp", 0):
            db().execute("UPDATE users SET license = ? WHERE id = ?", (str(code), uid)); db().commit()
    store.link_purchase(uid, str(code))


def account(u: str, body: dict, ip: str) -> dict:
    if not SIGNING_OK:
        raise Err(503, "accounts_off", "Accounts aren't switched on yet.")
    global DUMMY_HASH
    if u in ("/api/account/signup", "/api/account/login"):
        if not rate_ok("auth:" + ip, AUTH_RATE_PER_MIN):
            raise Err(429, "rate_limited", "Too many tries. Wait a minute and try again.")
        email = clean_email(body.get("email"))
        if not rate_ok("authmail:" + email, AUTH_RATE_PER_MIN):
            raise Err(429, "rate_limited", "Too many tries for this email. Wait a minute and try again.")
    if u == "/api/account/signup":
        pw = clean_pw(body.get("password"))
        name = re.sub(r"\s+", " ", str(body.get("name") or "")).strip()[:60]
        if bump("signup:" + ip) > 30:
            raise Err(429, "rate_limited", "Too many new accounts from this network today.")
        h = pw_hash(pw)
        with DB_LOCK:
            try:
                c = db().execute("INSERT INTO users (email, name, pw, created, last_login, country) VALUES (?, ?, ?, ?, ?, ?)", (email, name, h, int(time.time()), int(time.time()), clean_country(body.get("country"))))
                db().commit()
            except sqlite3.IntegrityError:
                raise Err(409, "email_taken", "There's already an account with this email. Log in instead.")
            row = db().execute("SELECT id, email, name, sv, license FROM users WHERE id = ?", (c.lastrowid,)).fetchone()
        keep_license(row[0], body.get("license"))
        store.record_event("signup", True, user_id=row[0], email=email, ip=ip)
        log("account created", row[0])
        return session(db().execute("SELECT id, email, name, sv, license FROM users WHERE id = ?", (row[0],)).fetchone())
    if u == "/api/account/login":
        pw = str(body.get("password") or "")[:200]
        if store.failed_logins(email) >= LOCKOUT_FAILS:
            store.record_event("locked", False, email=email, ip=ip)
            raise Err(429, "locked", "Too many wrong passwords for this email. Wait 15 minutes and try again.")
        with DB_LOCK:
            row = db().execute("SELECT id, email, name, sv, license, pw FROM users WHERE email = ?", (email,)).fetchone()
        if DUMMY_HASH is None:
            DUMMY_HASH = pw_hash(secrets.token_hex(8))
        good = pw_ok(pw, row[5] if row else DUMMY_HASH)   # same work whether or not the email exists
        if not row or not good:
            store.record_event("login", False, user_id=row[0] if row else None, email=email, ip=ip)
            raise Err(401, "bad_login", "That email or password isn't right.")
        store.record_event("login", True, user_id=row[0], email=email, ip=ip)
        with DB_LOCK:
            db().execute("UPDATE users SET last_login = ? WHERE id = ?", (int(time.time()), row[0])); db().commit()
        keep_license(row[0], body.get("license"))
        with DB_LOCK:
            row = db().execute("SELECT id, email, name, sv, license FROM users WHERE id = ?", (row[0],)).fetchone()
        return session(row)
    if u == "/api/account/me":
        row = who(body.get("token"))
        if body.get("license"):
            keep_license(row[0], body.get("license"))
            row = who(body.get("token"))
        if "country" in body and clean_country(body.get("country")):
            with DB_LOCK:
                db().execute("UPDATE users SET country = ? WHERE id = ?", (clean_country(body.get("country")), row[0])); db().commit()
        return {"account": acct_out(row), "license": lic_out(row[4])}
    if u == "/api/account/logout_all":
        row = who(body.get("token"))
        with DB_LOCK:
            db().execute("UPDATE users SET sv = sv + 1 WHERE id = ?", (row[0],)); db().commit()
        store.record_event("logout_all", True, user_id=row[0], ip=ip)
        return {"ok": True}
    if u == "/api/account/purchases":
        row = who(body.get("token"))
        return {"purchases": store.purchases_of(row[0])}
    if u == "/api/account/delete":
        # deletes the account for good (Google Play requires this in the app and on the web). The password is asked again;
        # sign-in history goes with it; payment records stay for the accounts the law requires, no longer linked to anyone.
        if not rate_ok("auth:" + ip, AUTH_RATE_PER_MIN):
            raise Err(429, "rate_limited", "Too many tries. Wait a minute and try again.")
        row = who(body.get("token"))
        with DB_LOCK:
            h = db().execute("SELECT pw FROM users WHERE id = ?", (row[0],)).fetchone()
        if not h or not pw_ok(str(body.get("password") or "")[:200], h[0]):
            store.record_event("login", False, user_id=row[0], ip=ip)   # a wrong password, logged like a failed login
            raise Err(401, "bad_login", "That password isn't right.")
        with DB_LOCK:
            db().execute("DELETE FROM users WHERE id = ?", (row[0],)); db().commit()
        log("account deleted", row[0])
        return {"ok": True, "deleted": True}
    raise Err(404, "not_found", "Unknown request.")


# ---------------------------------------------------------------- outbound HTTP
class Upstream(Exception):
    def __init__(self, status: int, body):
        super().__init__(f"upstream {status}")
        self.status, self.body = status, body


def http(method: str, url: str, *, headers=None, form=None, data=None, timeout=25):
    h = dict(headers or {})
    body = None
    if form is not None:
        body = urllib.parse.urlencode(form).encode()
        h["Content-Type"] = "application/x-www-form-urlencoded"
    elif data is not None:
        body = json.dumps(data).encode()
        h["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw or b"{}")
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            j = json.loads(raw)
        except Exception:
            j = {"raw": raw[:300].decode("utf-8", "replace")}
        raise Upstream(e.code, j)


def rzp(method: str, path: str, data=None):
    auth = base64.b64encode(f"{RZP_ID}:{RZP_SECRET}".encode()).decode()
    return http(method, "https://api.razorpay.com/v1" + path, headers={"Authorization": "Basic " + auth}, data=data)


def stripe(method: str, path: str, form=None):
    return http(method, "https://api.stripe.com/v1" + path, headers={"Authorization": "Bearer " + STRIPE_KEY}, form=form)


# ---------------------------------------------------------------- errors the app understands
class Err(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


PAY_FAIL = "We couldn't confirm that payment with the payment service. If money left your account, it will be refunded automatically."


# ---------------------------------------------------------------- Razorpay: UPI (Google Pay, PhonePe, Amazon Pay, any UPI app) and cards
RZP_PLANS: dict[str, str] = {}
RZP_LOCK = threading.Lock()


RZP_ZERO_DEC = {"JPY", "KRW", "VND", "CLP", "PYG", "UGX", "XAF", "XOF"}   # Razorpay's currencies without cents (IDR has 2)


def rzp_minor(cur: str, v: float) -> int:
    return int(round(v)) if cur in RZP_ZERO_DEC else int(round(v * 100))


def rzp_currency(cur: str) -> str:
    cur = str(cur or "INR").upper()
    if cur not in PRICE_TABLE["prices"] or (cur != "INR" and not RZP_INTL):
        raise Err(400, "bad_plan", "That currency isn't available.")
    return cur


def rzp_plan(plan: str, amount: int, cur: str = "INR") -> str:
    pinned = env(f"RAZORPAY_PLAN_{plan.upper()}") if cur == "INR" else ""
    if pinned and amount == rzp_minor("INR", PRICE_TABLE["prices"]["INR"][plan]):
        return pinned
    key = f"{plan}:{cur}:{amount}"
    with RZP_LOCK:
        if key not in RZP_PLANS:
            p = rzp("POST", "/plans", {"period": "monthly" if plan == "monthly" else "yearly", "interval": 1,
                                        "item": {"name": f"FitPilot Pro {plan}", "amount": amount, "currency": cur}})
            RZP_PLANS[key] = p["id"]
            log(f"Razorpay plan created: {plan} {cur} {amount} = {p['id']}" + (f" (set RAZORPAY_PLAN_{plan.upper()} to keep it)" if cur == "INR" else ""))
        return RZP_PLANS[key]


def rzp_start(body: dict) -> dict:
    plan, promo = body.get("plan"), body.get("promo")
    if plan not in PLAN_DAYS:
        raise Err(400, "bad_plan", "Pick a plan first.")
    cur = rzp_currency(body.get("currency"))
    amount = rzp_minor(cur, price_of(cur, plan, promo))
    notes = {"plan": plan, "promo": str(promo or "")[:24], "currency": cur}
    if plan in ("monthly", "yearly"):
        sub = rzp("POST", "/subscriptions", {"plan_id": rzp_plan(plan, amount, cur), "total_count": 120 if plan == "monthly" else 10,
                                              "customer_notify": 1, "notes": notes})
        return {"key": RZP_ID, "subscription_id": sub["id"], "amount": amount, "currency": cur}
    order = rzp("POST", "/orders", {"amount": amount, "currency": cur, "receipt": "fp_" + secrets.token_hex(6), "notes": notes})
    return {"key": RZP_ID, "order_id": order["id"], "amount": amount, "currency": cur}


def rzp_pass_licence(order: dict, pay: dict) -> dict:
    plan = (order.get("notes") or {}).get("plan")
    if plan not in ("pass1", "pass3", "pass12"):
        raise Err(402, "failed", PAY_FAIL)
    if pay.get("order_id") != order["id"] or int(pay.get("amount", -1)) != int(order["amount"]) or pay.get("currency") != order.get("currency"):
        raise Err(402, "failed", PAY_FAIL)
    if pay.get("status") == "authorized":                       # automatic capture is off: capture it ourselves
        pay = rzp("POST", f"/payments/{pay['id']}/capture", {"amount": order["amount"], "currency": order.get("currency") or "INR"})
    if pay.get("status") != "captured":
        raise Err(402, "failed", PAY_FAIL)
    now = int(time.time())
    days = PLAN_DAYS[plan]
    log("licence issued: razorpay pass", plan, pay["id"][-6:])
    return licence({"plan": plan, "provider": "razorpay_pass", "pid": pay["id"], "prepaid": True, "ends": now + days * 86400,
                    "exp": now + (days + 3) * 86400, "paid": {"at": now, "amount": order["amount"] / (1 if order.get("currency") in RZP_ZERO_DEC else 100), "cur": order.get("currency") or "INR"}})


def rzp_sub_licence(sub: dict) -> dict:
    plan = (sub.get("notes") or {}).get("plan") or "monthly"
    if sub.get("status") not in ("active", "authenticated", "pending"):
        raise Err(402, "failed", PAY_FAIL)
    now = int(time.time())
    end = int(sub.get("current_end") or 0) or now + PLAN_DAYS[plan] * 86400
    return licence({"plan": plan, "provider": "razorpay", "sid": sub["id"], "renews": end, "exp": end + 3 * 86400,
                    "cancelled": bool(sub.get("ended_at")) or sub.get("status") == "cancelled"})


def rzp_verify(body: dict) -> dict:
    pid, sig = str(body.get("payment_id") or ""), str(body.get("signature") or "")
    oid, sid = str(body.get("order_id") or ""), str(body.get("subscription_id") or "")
    if not re.fullmatch(r"pay_\w{6,40}", pid) or not sig:
        raise Err(400, "failed", PAY_FAIL)
    msg = f"{oid}|{pid}" if oid else f"{pid}|{sid}"
    want = hmac.new(RZP_SECRET.encode(), msg.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(want, sig):
        log("razorpay signature mismatch")
        raise Err(402, "failed", PAY_FAIL)
    if oid:
        return rzp_pass_licence(rzp("GET", f"/orders/{urllib.parse.quote(oid)}"), rzp("GET", f"/payments/{urllib.parse.quote(pid)}"))
    if not re.fullmatch(r"sub_\w{6,40}", sid):
        raise Err(400, "failed", PAY_FAIL)
    return rzp_sub_licence(rzp("GET", f"/subscriptions/{urllib.parse.quote(sid)}"))


def rzp_status(body: dict) -> dict:
    """The person paid in their UPI app and the page closed before it came back: ask Razorpay directly."""
    oid, sid = str(body.get("order_id") or ""), str(body.get("subscription_id") or "")
    if re.fullmatch(r"order_\w{6,40}", oid):
        order = rzp("GET", f"/orders/{oid}")
        for pay in rzp("GET", f"/orders/{oid}/payments").get("items", []):
            if pay.get("status") in ("captured", "authorized"):
                return {"license": rzp_pass_licence(order, pay)}
        return {"pending": order.get("status") != "paid"}
    if re.fullmatch(r"sub_\w{6,40}", sid):
        sub = rzp("GET", f"/subscriptions/{sid}")
        if sub.get("status") == "active":
            return {"license": rzp_sub_licence(sub)}
        return {"pending": sub.get("status") in ("created", "authenticated", "pending")}
    raise Err(400, "bad_request", "Nothing to check.")


# ---------------------------------------------------------------- Stripe: cards, Google Pay, Apple Pay (every other country)
def stripe_start(body: dict) -> dict:
    plan, cur, promo = body.get("plan"), str(body.get("currency") or "USD").upper(), body.get("promo")
    if plan not in ("monthly", "yearly") or cur not in PRICE_TABLE["prices"] or "stripe" not in PRICE_TABLE["pay_with"].get(cur, []):
        raise Err(400, "bad_plan", "That plan or currency isn't available.")
    base = PUBLIC_URL or body.get("_origin") or ""
    form = {
        "mode": "subscription",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": cur.lower(),
        "line_items[0][price_data][unit_amount]": str(minor(cur, price_of(cur, plan, promo))),
        "line_items[0][price_data][recurring][interval]": "month" if plan == "monthly" else "year",
        "line_items[0][price_data][product_data][name]": "FitPilot Pro " + ("Monthly" if plan == "monthly" else "Yearly"),
        "metadata[plan]": plan, "subscription_data[metadata][plan]": plan,
        "success_url": base + "/?fp_stripe={CHECKOUT_SESSION_ID}",
        "cancel_url": base + "/?fp_stripe_cancel=1",
    }
    if env_bool("STRIPE_AUTOMATIC_TAX", False):
        form["automatic_tax[enabled]"] = "true"
    s = stripe("POST", "/checkout/sessions", form)
    return {"url": s["url"], "session_id": s["id"]}


def stripe_sub_licence(sub: dict, plan: str | None = None) -> dict:
    plan = plan or (sub.get("metadata") or {}).get("plan") or "monthly"
    item = ((sub.get("items") or {}).get("data") or [{}])[0]
    end = int(sub.get("current_period_end") or item.get("current_period_end") or 0) or int(time.time()) + PLAN_DAYS[plan] * 86400
    ok = sub.get("status") in ("active", "trialing", "past_due")
    return licence({"plan": plan, "provider": "stripe", "sid": sub["id"], "renews": end, "exp": end + 3 * 86400 if ok else int(time.time()) - 1,
                    "cancelled": bool(sub.get("cancel_at_period_end")) or sub.get("status") == "canceled", "state": sub.get("status")})


def stripe_verify(body: dict) -> dict:
    sid = str(body.get("session_id") or "")
    if not re.fullmatch(r"cs_\w{10,120}", sid):
        raise Err(400, "failed", PAY_FAIL)
    s = stripe("GET", f"/checkout/sessions/{sid}?expand[]=subscription")
    if s.get("status") != "complete" or s.get("payment_status") not in ("paid", "no_payment_required"):
        return {"pending": True}
    sub = s.get("subscription")
    if not isinstance(sub, dict):
        raise Err(402, "failed", PAY_FAIL)
    log("licence issued: stripe", (s.get("metadata") or {}).get("plan"))
    return {"license": stripe_sub_licence(sub, (s.get("metadata") or {}).get("plan"))}


# ---------------------------------------------------------------- Google Play Billing (the Play Store app)
def play_licence(tok: str, info: dict) -> dict:
    return licence({"plan": info["plan"], "provider": "play", "tok": tok, "renews": info["expiry"],
                    "exp": info["expiry"] + 3 * 86400 if info["active"] else int(time.time()) - 1,
                    "cancelled": info["cancelled"], "state": info["state"].replace("SUBSCRIPTION_STATE_", "").lower()})


def play_verify(body: dict) -> dict:
    tok = str(body.get("token") or "")
    if not re.fullmatch(r"[\w.\-]{20,1000}", tok):
        raise Err(400, "failed", PAY_FAIL)
    try:
        info = play.check(tok)
    except play.PlayError as e:
        log("play verify failed", e.status, str(e)[:80])
        raise Err(402 if e.status < 500 else 502, "failed", "Google Play couldn't confirm that purchase. If you were charged, Google refunds it automatically.")
    if not info["active"]:
        raise Err(402, "failed", "That Google Play subscription isn't active.")
    log("licence issued: play", info["plan"])
    return {"license": play_licence(tok, info)}


# ---------------------------------------------------------------- licence upkeep: refresh, cancel, history
def refresh(code: str) -> dict:
    p = unsign("FP1", code)
    if not p:
        raise Err(400, "bad_license", "That licence code isn't valid.")
    try:
        if p.get("provider") == "razorpay" and p.get("sid") and RZP_SECRET:
            return rzp_sub_licence(rzp("GET", f"/subscriptions/{p['sid']}"))
        if p.get("provider") == "stripe" and p.get("sid") and STRIPE_KEY:
            return stripe_sub_licence(stripe("GET", f"/subscriptions/{p['sid']}"), p.get("plan"))
        if p.get("provider") == "play" and p.get("tok") and play.ready():
            try:
                return play_licence(p["tok"], play.check(p["tok"]))
            except play.PlayError as e:
                if e.status in (400, 402, 404, 410):
                    p.update(exp=int(time.time()) - 1)
                return licence(p)
        if p.get("provider") == "razorpay_pass" and p.get("pid") and RZP_SECRET:
            pay = rzp("GET", f"/payments/{p['pid']}")
            if pay.get("status") == "refunded" or pay.get("amount_refunded"):
                p.update(state="refunded", exp=int(time.time()) - 1)
            return licence(p)
    except Upstream as e:
        log("licence check failed upstream", e.status)
    except Err:
        p.update(exp=int(time.time()) - 1)
        return licence(p)
    return licence(p)          # the provider can't be reached: keep the signed licence as it was


def cancel(code: str) -> dict:
    p = unsign("FP1", code)
    if not p:
        raise Err(400, "bad_license", "That licence code isn't valid.")
    if p.get("provider") == "razorpay" and p.get("sid"):
        rzp("POST", f"/subscriptions/{p['sid']}/cancel", {"cancel_at_cycle_end": 1})
    elif p.get("provider") == "stripe" and p.get("sid"):
        stripe("POST", f"/subscriptions/{p['sid']}", {"cancel_at_period_end": "true"})
    elif p.get("provider") == "play":
        raise Err(400, "play", "Cancel it in the Google Play Store: Play Store > Profile > Payments & subscriptions > Subscriptions.")
    else:
        raise Err(400, "none", "A pass is paid once, so there's nothing to cancel. It simply ends.")
    p["cancelled"] = True
    return licence(p)


def history(code: str) -> dict:
    p = unsign("FP1", code)
    if not p:
        raise Err(400, "none", "No purchase on this device.")
    rows = []
    try:
        if p.get("provider") == "razorpay_pass" and p.get("pid"):
            x = rzp("GET", f"/payments/{p['pid']}")
            rows.append({"id": x["id"], "date": x.get("created_at"), "amount": x.get("amount", 0) / 100, "currency": x.get("currency"), "status": x.get("status"), "receipt": None, "pdf": None})
        elif p.get("provider") == "razorpay" and p.get("sid"):
            for x in rzp("GET", f"/invoices?subscription_id={p['sid']}").get("items", []):
                rows.append({"id": x["id"], "date": x.get("paid_at") or x.get("date"), "amount": x.get("amount_paid", 0) / 100, "currency": x.get("currency"), "status": x.get("status"), "receipt": x.get("short_url"), "pdf": None})
        elif p.get("provider") == "stripe" and p.get("sid"):
            for x in stripe("GET", f"/invoices?subscription={p['sid']}&limit=24").get("data", []):
                cur = str(x.get("currency", "usd")).upper()
                rows.append({"id": x["id"], "date": x.get("created"), "amount": x.get("amount_paid", 0) / (1 if cur in ZERO_DEC else 100), "currency": cur, "status": x.get("status"), "receipt": x.get("hosted_invoice_url"), "pdf": x.get("invoice_pdf")})
    except Upstream as e:
        log("history upstream", e.status)
    return {"provider": p.get("provider"), "plan": p.get("plan"), "payments": rows,
            "business": {"name": env("BUSINESS_NAME", "FitPilot"), "address": env("BUSINESS_ADDRESS"), "tax_id": env("BUSINESS_TAX_ID"), "product": "FitPilot Pro", "url": PUBLIC_URL or None}}


def manage(code: str) -> dict:
    p = unsign("FP1", code)
    if not p or p.get("prepaid"):
        raise Err(400, "none", "A pass is paid once, so there's no payment method to change.")
    if p.get("provider") == "play":
        return {"url": play.manage_url(play.skus().get(p.get("plan")))}
    if p.get("provider") == "stripe" and p.get("sid"):
        sub = stripe("GET", f"/subscriptions/{p['sid']}")
        s = stripe("POST", "/billing_portal/sessions", {"customer": sub["customer"], "return_url": PUBLIC_URL or "/"})
        return {"url": s["url"]}
    if p.get("provider") == "razorpay" and p.get("sid"):
        sub = rzp("GET", f"/subscriptions/{p['sid']}")
        return {"url": sub.get("short_url")}
    raise Err(400, "none", "Nothing to manage.")


# ---------------------------------------------------------------- AI: free keys first, paid backups after, FitPilot's own engine last
def _p(name, url, model, vision=False, paid=False, key_env=None):
    return {"name": name, "url": url, "model": env(f"{name.upper()}_MODEL", model), "vision": vision, "paid": paid,
            "key": env(key_env or f"{name.upper()}_API_KEY")}


def ai_chain() -> list[dict]:
    cf_acct = env("CLOUDFLARE_ACCOUNT_ID")
    chain = [
        _p("gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-2.5-flash", True),
        _p("groq", "https://api.groq.com/openai/v1/chat/completions", "llama-3.3-70b-versatile"),
        _p("mistral", "https://api.mistral.ai/v1/chat/completions", "mistral-small-latest", True),
        _p("cloudflare", f"https://api.cloudflare.com/client/v4/accounts/{cf_acct}/ai/v1/chat/completions", "@cf/meta/llama-3.3-70b-instruct-fp8-fast", key_env="CLOUDFLARE_API_TOKEN"),
        _p("zai", "https://api.z.ai/api/paas/v4/chat/completions", "glm-4.5-flash"),
        _p("nvidia", "https://integrate.api.nvidia.com/v1/chat/completions", "meta/llama-3.3-70b-instruct"),
        _p("llm7", "https://api.llm7.io/v1/chat/completions", "default"),
        _p("openrouter", "https://openrouter.ai/api/v1/chat/completions", "meta-llama/llama-3.3-70b-instruct:free"),
        _p("modelscope", "https://api-inference.modelscope.cn/v1/chat/completions", "Qwen/Qwen2.5-72B-Instruct"),
        _p("glm", "https://open.bigmodel.cn/api/paas/v4/chat/completions", "glm-4-flash"),
        _p("ollama", "https://ollama.com/v1/chat/completions", "gpt-oss:120b"),
        _p("cerebras", "https://api.cerebras.ai/v1/chat/completions", "llama-3.3-70b"),
        _p("sambanova", "https://api.sambanova.ai/v1/chat/completions", "Meta-Llama-3.3-70B-Instruct"),
        _p("deepseek", "https://api.deepseek.com/chat/completions", "deepseek-chat", paid=True),
        _p("openai", "https://api.openai.com/v1/chat/completions", "gpt-5.4-mini", True, paid=True),
        _p("xai", "https://api.x.ai/v1/chat/completions", "grok-4.3", True, paid=True),
    ]
    if cf_acct == "":
        chain = [c for c in chain if c["name"] != "cloudflare"]
    for i in range(1, 6):
        if env(f"AI_EXTRA_{i}_URL") and env(f"AI_EXTRA_{i}_MODEL"):
            u = env(f"AI_EXTRA_{i}_URL").rstrip("/")
            chain.append({"name": f"extra{i}", "url": u if u.endswith("/chat/completions") else u + "/chat/completions", "model": env(f"AI_EXTRA_{i}_MODEL"),
                          "vision": env_bool(f"AI_EXTRA_{i}_VISION", False), "paid": False, "key": env(f"AI_EXTRA_{i}_KEY")})
    order = [x.strip() for x in env("AI_CHAIN").split(",") if x.strip()]
    if order:
        chain = [c for n in order for c in chain if c["name"] == n] + [c for c in chain if c["name"].startswith("extra")]
    return [c for c in chain if c["key"] or c["name"].startswith("extra")]


REST: dict[str, float] = {}          # provider -> resting until (epoch)
COUNTS: dict[str, int] = {}          # per-day counters: "ai:<device>", "ip:<ip>", "trial:<ip>", "paid"
COUNT_DAY = [time.strftime("%Y-%m-%d")]
LOCK = threading.Lock()


def bump(key: str, n: int = 1) -> int:
    with LOCK:
        today = time.strftime("%Y-%m-%d")
        if COUNT_DAY[0] != today:
            COUNTS.clear(); COUNT_DAY[0] = today
        COUNTS[key] = COUNTS.get(key, 0) + n
        return COUNTS[key]


def count(key: str) -> int:
    with LOCK:
        return COUNTS.get(key, 0) if COUNT_DAY[0] == time.strftime("%Y-%m-%d") else 0


def to_messages(prompt, as_json: bool, images: list[str]) -> list[dict]:
    turns = [{"role": "user", "content": prompt}] if isinstance(prompt, str) else [
        {"role": "assistant" if t.get("role") == "assistant" else "user", "content": str(t.get("content", ""))} for t in prompt if isinstance(t, dict)]
    if not turns:
        raise Err(400, "bad_request", "Nothing to answer.")
    if images:
        last = turns[-1]
        last["content"] = [{"type": "text", "text": last["content"]}] + [{"type": "image_url", "image_url": {"url": u}} for u in images]
    sys_msg = "You are FitPilot's assistant. Be accurate, brief and practical. General fitness guidance only, never medical advice."
    if as_json:
        sys_msg += " Reply with one valid JSON value only: no prose, no code fences."
    return [{"role": "system", "content": sys_msg}] + turns


def parse_json(text: str):
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try:
        return json.loads(t)
    except Exception:
        m = re.search(r"(\{.*\}|\[.*\])", t, re.S)
        if m:
            return json.loads(m.group(1))
        raise


def ask_ai(prompt, as_json: bool, images: list[str], fast: bool):
    msgs = to_messages(prompt, as_json, images)
    last_err = "unavailable"
    for p in ai_chain():
        if REST.get(p["name"], 0) > time.time() or (images and not p["vision"]):
            continue
        if p["paid"] and (PAID_AI_DAILY <= 0 or count("paid") >= PAID_AI_DAILY):
            continue
        headers = {"Authorization": "Bearer " + p["key"]} if p["key"] else {}
        if p["name"] == "openrouter":
            headers.update({"HTTP-Referer": PUBLIC_URL or "https://fitpilot.app", "X-Title": "FitPilot"})
        try:
            r = http("POST", p["url"], headers=headers, data={"model": p["model"], "messages": msgs, "temperature": 0.4, "max_tokens": 1800}, timeout=45)
            text = (((r.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
            if isinstance(text, list):
                text = "".join(x.get("text", "") for x in text if isinstance(x, dict))
            text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
            if not text:
                continue
            if p["paid"]:
                bump("paid")
            if as_json:
                try:
                    return {"value": parse_json(text), "via": p["name"]}
                except Exception:
                    continue
            return {"text": text, "via": p["name"]}
        except Upstream as e:
            rest = {429: 60, 401: 3600, 403: 3600, 402: 6 * 3600, 404: 6 * 3600}.get(e.status, 30)
            REST[p["name"]] = time.time() + rest
            last_err = "busy"
            log(f"ai {p['name']} -> {e.status}, resting {rest}s")
        except Exception as e:
            REST[p["name"]] = time.time() + 30
            log(f"ai {p['name']} failed: {type(e).__name__}")
    raise Err(503, last_err, "The online AI is busy right now.")


def engine(task: dict, prompt):
    """FitPilot's own engine (food tables, planner, coach): no AI provider needed."""
    from app import brain   # imported lazily: it loads its food tables on first use
    kind = str((task or {}).get("kind") or "")
    turns = [{"role": "user", "content": prompt}] if isinstance(prompt, str) else [t for t in (prompt or []) if isinstance(t, dict)]
    r = brain.run(kind, (task or {}).get("data") or {}, turns, str((task or {}).get("lang") or "en")[:2], force=True)
    if not r:
        raise Err(503, "unavailable", "The engine can't answer that one.")
    return r


# ---------------------------------------------------------------- screen translations for languages the app doesn't ship with
LANG_NAMES = {"bn": "Bengali", "mr": "Marathi", "te": "Telugu", "ta": "Tamil", "gu": "Gujarati", "kn": "Kannada", "ml": "Malayalam", "pa": "Punjabi", "or": "Odia",
              "as": "Assamese", "ur": "Urdu", "ne": "Nepali", "si": "Sinhala", "ar": "Arabic", "fr": "French", "de": "German", "pt": "Portuguese (Brazil)",
              "pt-PT": "Portuguese (Portugal)", "it": "Italian", "ru": "Russian", "ja": "Japanese", "ko": "Korean", "zh-TW": "Chinese (Traditional)",
              "id": "Indonesian", "ms": "Malay", "vi": "Vietnamese", "th": "Thai", "fil": "Filipino", "tr": "Turkish", "fa": "Persian", "he": "Hebrew",
              "nl": "Dutch", "pl": "Polish", "uk": "Ukrainian", "ro": "Romanian", "el": "Greek", "cs": "Czech", "hu": "Hungarian", "sv": "Swedish",
              "da": "Danish", "no": "Norwegian", "fi": "Finnish", "sw": "Swahili", "am": "Amharic", "ha": "Hausa", "yo": "Yoruba", "zu": "Zulu", "af": "Afrikaans"}
MT_DIR = os.path.join(HERE, "mtcache")
MT_CACHE: dict[str, dict] = {}
MT_LOCK = threading.Lock()


def mt_load(lang: str) -> dict:
    with MT_LOCK:
        if lang not in MT_CACHE:
            try:
                with open(os.path.join(MT_DIR, lang + ".json"), encoding="utf-8") as f:
                    MT_CACHE[lang] = json.load(f)
            except Exception:
                MT_CACHE[lang] = {}
        return MT_CACHE[lang]


def holes(x: str) -> str:
    return ",".join(sorted(re.findall(r"\{\d+\}", x)))


def translate(body: dict, ip: str) -> dict:
    lang, strings = str(body.get("lang") or ""), body.get("strings")
    if lang not in LANG_NAMES or not isinstance(strings, list):
        raise Err(400, "bad_request", "Unknown language.")
    strings = [x for x in strings if isinstance(x, str) and 0 < len(x) <= 400][:80]
    cache = mt_load(lang)
    out = {k: cache[k] for k in strings if k in cache}
    todo = [k for k in strings if k not in out]
    if todo:
        if bump("mt:" + ip) > 400:
            raise Err(429, "rate_limited", "Too many translations from this network today.")
        prompt = (f"Translate these screen texts from FitPilot, a fitness and nutrition app, into {LANG_NAMES[lang]}. Rules: keep placeholders like {{0}} and {{1}} exactly; "
                  "keep \"FitPilot\", \"Pro\" and units (kg, g, kcal, cm, lb) as they are; keep exercise names in English; short, natural app wording.\n"
                  "Reply with one JSON object only, mapping each original text (exactly as given) to its translation.\nTexts: " + json.dumps(todo, ensure_ascii=False))
        got = ask_ai(prompt, True, [], True).get("value")
        if isinstance(got, dict):
            new = {k: v.strip() for k, v in got.items() if k in todo and isinstance(v, str) and v.strip() and len(v) < 900 and holes(v) == holes(k)}
            out.update(new)
            if new:
                with MT_LOCK:
                    cache.update(new)
                    try:
                        os.makedirs(MT_DIR, exist_ok=True)
                        tmp = os.path.join(MT_DIR, lang + ".tmp")
                        with open(tmp, "w", encoding="utf-8") as f:
                            json.dump(cache, f, ensure_ascii=False)
                        os.replace(tmp, os.path.join(MT_DIR, lang + ".json"))
                    except OSError:
                        pass
    return {"map": out}


# ---------------------------------------------------------------- who is asking: Pro, trial or free
def tier(h: dict) -> str:
    lic = unsign("FP1", h.get("x-fp-license", ""))
    if lic and lic.get("exp", 0) > time.time() and lic.get("state") != "refunded":
        return "pro"
    t = unsign("FPT", h.get("x-fp-trial", ""))
    if t and t.get("start", 0) + TRIAL_DAYS * 86400 > time.time():
        return "trial"
    return "free"


# ---------------------------------------------------------------- the web server
SEC_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=(self), payment=(self \"https://checkout.razorpay.com\")",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
}
RATE: dict[str, list[float]] = {}


def rate_ok(key: str, per_min: int) -> bool:
    now = time.time()
    with LOCK:
        q = [t for t in RATE.get(key, []) if now - t < 60]
        if len(q) >= per_min:
            RATE[key] = q
            return False
        q.append(now)
        RATE[key] = q
        if len(RATE) > 50000:
            RATE.clear()
        return True


def assetlinks() -> list:
    pkg = env("ANDROID_PACKAGE") or "com.fitpilotcoach.app"
    prints = [x.strip().upper() for x in (env("ANDROID_SHA256") or "").split(",") if re.fullmatch(r"[0-9A-Fa-f:]{95}", x.strip())]
    if not prints:
        return []
    return [{"relation": ["delegate_permission/common.handle_all_urls"],
             "target": {"namespace": "android_app", "package_name": pkg, "sha256_cert_fingerprints": prints}}]


def config() -> dict:
    ps = providers()
    rz = "razorpay" in ps   # Razorpay first everywhere it can take the currency, then Stripe where it's set up
    pay_with = {c: (["razorpay"] if rz and (c == "INR" or RZP_INTL) else []) + [p for p in v if p in ps and p != "razorpay"]
                for c, v in PRICE_TABLE["pay_with"].items()}
    ads_client = env("ADSENSE_CLIENT")
    slots = {k: env(f"ADSENSE_SLOT_{k.upper()}") for k in ("banner", "side", "big", "rail", "under")}
    return {
        "enabled": bool(ps), "providers": ps, "currencies": {"razorpay": "INR", "stripe": "USD"}, "razorpay_international": RZP_INTL,
        "prices": PRICE_TABLE["prices"], "pay_with": pay_with, "passes": PRICE_TABLE["passes"] if "razorpay" in ps else {},
        "countries": PRICE_TABLE["countries"], "base": "USD", "base_usd": BASE_USD, "rates_source": RATES["source"], "rates_at": RATES["at"], "trial_days": TRIAL_DAYS, "promos": bool(promo_codes()),
        "razorpay_key": RZP_ID if "razorpay" in ps else None,
        "play": {"skus": play.skus(), "package": play.package()} if "play" in ps else None,
        "play_url": env("PLAY_STORE_URL") or None,   # set once the app is live on Google Play: the website's Download goes there
        "ads": {"free_tier": FREE_TIER, "free_prompts": FREE_PROMPTS, "pro_prompts": PRO_PROMPTS,
                "ads": {"enabled": FREE_TIER, "house": not ads_client, "free_every": 1, "trial_every": 1, "banner_seconds": 30,
                        "adsense": {"client": ads_client, "slots": slots} if ads_client else None}},
    }


class H(BaseHTTPRequestHandler):
    server_version = "FitPilot"
    sys_version = ""

    def log_message(self, fmt, *a):
        pass

    def ip(self) -> str:
        ip = self.client_address[0]
        hdr = None if CLIENT_IP_HEADER == "none" else ("cf-connecting-ip" if CLIENT_IP_HEADER == "auto" else CLIENT_IP_HEADER)
        if hdr and self.headers.get(hdr):
            ip = self.headers.get(hdr).split(",")[0].strip()
        elif CLIENT_IP_HEADER == "auto" and self.headers.get("x-forwarded-for"):
            ip = self.headers.get("x-forwarded-for").split(",")[0].strip()
        if ":" in ip:                         # IPv6: count by /64
            ip = ":".join(ip.split(":")[:4])
        return ip[:64]

    def send(self, status: int, body, ctype="application/json; charset=utf-8", extra=None):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        for k, v in {**SEC_HEADERS, **(extra or {})}.items():
            self.send_header(k, v)
        if self.headers.get("x-forwarded-proto", "") == "https" or PUBLIC_URL.startswith("https"):
            self.send_header("Strict-Transport-Security", "max-age=31536000")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    # ---- static files
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if not rate_ok("ip:" + self.ip(), IP_RATE_PER_MIN * 4):
            return self.send(429, {"code": "rate_limited", "message": "Too many requests. Try again in a minute."})
        if u.path == "/api/config":
            return self.send(200, config(), extra={"Cache-Control": "no-store"})
        if u.path == "/.well-known/assetlinks.json":   # lets the Play Store app open the site full screen, with no browser bar
            return self.send(200, assetlinks(), extra={"Cache-Control": "max-age=3600"})
        if u.path == "/api/foods":
            qs = urllib.parse.parse_qs(u.query)
            g = lambda k, n=60: (qs.get(k, [""])[0] or "").strip()[:n] or None
            num = lambda k: (lambda v: float(v) if v and re.fullmatch(r"\d{1,4}(\.\d{1,2})?", v) else None)(g(k, 8))
            q = g("q", 80) or ""
            res = store.food_search(q, 25, group=g("group"), diet=g("diet", 12), source=g("source", 12), min_protein=num("min_protein"), max_kcal=num("max_kcal")) if q else []
            if res is None:                                   # no catalog yet: the in-memory search
                from app import foodlite
                res = foodlite.search(q, 25)
            return self.send(200, {"results": res, "credit": None})
        if u.path == "/api/foods/groups":
            return self.send(200, {"groups": store.food_groups()}, extra={"Cache-Control": "public, max-age=3600"})
        if u.path == "/api/exercises":
            qs = urllib.parse.parse_qs(u.query)
            g = lambda k: (qs.get(k, [""])[0] or "").strip()[:60] or None
            return self.send(200, {"results": store.exercise_search(g("q") or "", muscle=g("muscle"), equipment=g("equipment"), level=g("level"),
                                                                    role=g("role") or "main", limit=int(g("limit") or 30) if (g("limit") or "30").isdigit() else 30)})
        if u.path.startswith("/api/exercises/"):
            x = store.exercise(urllib.parse.unquote(u.path.rsplit("/", 1)[1])[:80])
            return self.send(200, x) if x else self.send(404, {"code": "not_found", "message": "No such exercise."})
        if u.path == "/api/admin/report":
            given = self.headers.get("X-Admin-Key", "")
            if not ADMIN_KEY or len(ADMIN_KEY) < 16 or not hmac.compare_digest(given, ADMIN_KEY):
                return self.send(404, b"Not found", "text/plain; charset=utf-8")
            return self.send(200, store.admin_report(), extra={"Cache-Control": "no-store"})
        if u.path == "/health":
            ch = ai_chain()
            return self.send(200, {"ok": True, "payments": providers(), "signing": SIGNING_OK, "free_ai": [c["name"] for c in ch if not c["paid"]],
                                   "paid_ai": [c["name"] for c in ch if c["paid"]], "photo_ai": [c["name"] for c in ch if c["vision"]],
                                   "resting": sorted(k for k, t in REST.items() if t > time.time()), "ads": bool(env("ADSENSE_CLIENT"))})
        path = urllib.parse.unquote(u.path)
        if path in ("", "/"):
            path = "/index.html"
        for root in (EXTRA, WEB):
            full = os.path.realpath(os.path.join(root, path.lstrip("/")))
            if not full.startswith(os.path.realpath(root) + os.sep) or "/." in path:
                continue
            if os.path.isdir(full):
                full = os.path.join(full, "index.html")
            if os.path.isfile(full):
                ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
                if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml", "application/manifest+json"):
                    ctype += "; charset=utf-8"
                if full.endswith(".webmanifest"):
                    ctype = "application/manifest+json; charset=utf-8"
                with open(full, "rb") as f:
                    data = f.read()
                if root == EXTRA and full.endswith(".html"):      # the info pages: your business details from the host's settings
                    import html as _h
                    addr = env("BUSINESS_ADDRESS")
                    for k, v in {"BUSINESS_NAME": env("BUSINESS_NAME", "FitPilot"), "BUSINESS_EMAIL": env("BUSINESS_EMAIL", "support@fitpilotcoach.com"),
                                 "BUSINESS_ADDRESS": addr or "India", "BUSINESS_ADDRESS_LINE": (", " + addr) if addr else "",
                                 "UPDATED": env("LEGAL_UPDATED", "13 December 2026")}.items():
                        data = data.replace(("{{" + k + "}}").encode(), _h.escape(v).encode())
                cache = "no-cache" if full.endswith((".html", "standalone.js", "config.js")) else "public, max-age=86400"
                return self.send(200, data, ctype, {"Cache-Control": cache})
        return self.send(404, b"Not found", "text/plain; charset=utf-8")

    # ---- the API
    def do_POST(self):
        u = urllib.parse.urlsplit(self.path).path
        ip = self.ip()
        if self.headers.get("origin") and PUBLIC_URL and self.headers.get("origin").rstrip("/") != PUBLIC_URL:
            return self.send(403, {"code": "forbidden", "message": "Not allowed from this site."})
        limit = 30 * 1024 * 1024 if u == "/api/ai" else 256 * 1024
        try:
            n = int(self.headers.get("content-length") or 0)
        except ValueError:
            n = -1
        if n < 0 or n > limit:
            return self.send(413, {"code": "too_large", "message": "That request is too big."})
        try:
            body = json.loads(self.rfile.read(n) or b"{}") if n else {}
            if not isinstance(body, dict):
                raise ValueError
        except Exception:
            return self.send(400, {"code": "bad_request", "message": "That request wasn't understood."})
        h = {k.lower(): v for k, v in self.headers.items()}
        try:
            if u.startswith("/api/pay/") or u.startswith("/api/license/") or u in ("/api/trial", "/api/promo"):
                if not rate_ok("bill:" + ip, BILLING_RATE_PER_MIN):
                    raise Err(429, "rate_limited", "Too many tries. Wait a minute and try again.")
            if not rate_ok("ip:" + ip, IP_RATE_PER_MIN):
                raise Err(429, "rate_limited", "Too many requests. Try again in a minute.")
            return self.send(200, self.route(u, body, h, ip))
        except Err as e:
            return self.send(e.status, {"code": e.code, "message": e.message})
        except Upstream as e:
            log("upstream error", u, e.status, str(e.body)[:200])
            return self.send(502, {"code": "failed", "message": PAY_FAIL if "/pay/" in u else "Something went wrong on our side. Try again."})
        except Exception as e:
            log("error", u, type(e).__name__, str(e)[:200])
            return self.send(500, {"code": "server_error", "message": "Something went wrong on our side. Try again."})

    def route(self, u: str, body: dict, h: dict, ip: str):
        need_pay = lambda p: (_ for _ in ()).throw(Err(503, "payments_off", "Payments aren't switched on yet.")) if p not in providers() else None
        if u == "/api/trial":
            old = unsign("FPT", str(body.get("token") or ""))
            if old:
                return {"token": body["token"], "start": old["start"], "days": TRIAL_DAYS}
            if not SIGNING_OK:
                return {"token": None, "start": int(time.time()), "days": TRIAL_DAYS}
            if bump("trial:" + ip) > TRIALS_PER_IP:
                raise Err(429, "rate_limited", "Too many new trials from this network today.")
            start = int(time.time())
            return {"token": sign("FPT", {"start": start, "d": secrets.token_hex(4)}), "start": start, "days": TRIAL_DAYS}
        if u == "/api/promo":
            pc = promo_codes().get(str(body.get("code") or "").strip().upper())
            if not pc:
                raise Err(400, "bad_promo", "That code isn't valid or has expired.")
            return {"code": str(body["code"]).strip().upper(), "percent": pc["percent"], "until": pc["until"]}
        if u == "/api/pay/razorpay/start":
            need_pay("razorpay"); return rzp_start(body)
        if u == "/api/pay/razorpay/verify":
            need_pay("razorpay"); return {"license": rzp_verify(body)}
        if u == "/api/pay/razorpay/status":
            need_pay("razorpay"); return rzp_status(body)
        if u == "/api/pay/stripe/start":
            need_pay("stripe"); body["_origin"] = h.get("origin", ""); return stripe_start(body)
        if u == "/api/pay/stripe/verify":
            need_pay("stripe"); return stripe_verify(body)
        if u == "/api/pay/play/verify":
            need_pay("play"); return play_verify(body)
        if u == "/api/license/refresh":
            return {"license": refresh(str(body.get("license") or ""))}
        if u == "/api/license/cancel":
            return {"license": cancel(str(body.get("license") or ""))}
        if u == "/api/license/history":
            return history(str(body.get("license") or ""))
        if u == "/api/license/manage":
            return manage(str(body.get("license") or ""))
        if u == "/api/engine":
            return engine(body.get("task") or {}, body.get("prompt"))
        if u == "/api/ai":
            return self.ai(body, h, ip)
        if u == "/api/translate":
            return translate(body, ip)
        if u.startswith("/api/account/"):
            return account(u, body, ip)
        raise Err(404, "not_found", "Unknown request.")

    def ai(self, body: dict, h: dict, ip: str):
        who = tier(h)
        dev = re.sub(r"[^\w-]", "", h.get("x-fp-device", ""))[:64] or "ip-" + ip
        cap = FREE_PROMPTS if who == "free" else min(PRO_PROMPTS, DAILY_AI_LIMIT)
        if who == "free" and not FREE_TIER:
            raise Err(402, "payment_required", "Your free trial has ended. Upgrade to FitPilot Pro to keep using the AI.")
        if count("ai:" + dev) >= cap or (who == "free" and count("aifree:" + ip) >= FREE_PROMPTS * 10):
            code = "free_limit" if who == "free" else "pro_limit"
            raise Err(429, code, "You've used today's free AI prompts. They come back at midnight." if who == "free" else "You've reached today's AI limit. It resets tomorrow.")
        if count("aiip:" + ip) >= IP_DAILY_AI_LIMIT:
            raise Err(429, "daily_limit", "Too many AI requests from this network today.")
        images = [u for u in (body.get("images") or []) if isinstance(u, str) and u.startswith("data:image/")][:4]
        out = ask_ai(body.get("prompt"), bool(body.get("json")), images, body.get("modelTier") == "quick")
        bump("ai:" + dev); bump("aiip:" + ip)
        if who == "free":
            bump("aifree:" + ip)
        return out


def main():
    port = env_int("PORT", 8000)
    if not SIGNING_OK:
        log("LICENSE_SECRET is missing or shorter than 24 characters: payments stay OFF (FitPilot is free for everyone).")
    log(f"FitPilot on :{port} · payments: {providers() or 'off'} · AI providers: {[c['name'] for c in ai_chain()] or 'none (FitPilot engine only)'}")
    try:
        store.init(ACCOUNTS_DB, CATALOG_DB, LICENSE_SECRET or "", BACKUP_DIR)
        log("databases ready", store.catalog_stats())
    except Exception as e:
        log("database setup problem", type(e).__name__, str(e)[:120])

    def db_loop():      # old sign-in events out, integrity check, one dated backup a day
        while True:
            try:
                store.housekeeping()
            except Exception as e:
                log("database housekeeping problem", type(e).__name__, str(e)[:120])
            time.sleep(24 * 3600)
    threading.Thread(target=db_loop, daemon=True).start()

    def rates_loop():   # today's exchange rates now, then every 12 hours
        while True:
            refresh_rates()
            time.sleep(12 * 3600)
    threading.Thread(target=rates_loop, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()


if __name__ == "__main__":
    main()
