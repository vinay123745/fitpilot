"""Google Play Billing for the Play Store app (Python standard library only).

The Android app buys Pro with Google Play (Digital Goods API inside the Trusted Web Activity). It sends the purchase token
here; this module asks Google's Play Developer API whether the subscription is real and active, acknowledges it (Google
refunds purchases that aren't acknowledged within 3 days), and reports the product, expiry and state.

Settings (Render > Environment):
  PLAY_SERVICE_ACCOUNT_JSON  the whole JSON key of a Google Cloud service account that Play Console has invited
                             (Users and permissions: "View financial data" and "Manage orders and subscriptions")
  ANDROID_PACKAGE            the app's package name, e.g. com.fitpilotcoach.app
  PLAY_SKU_MONTHLY / PLAY_SKU_YEARLY   the subscription product IDs (default pro_monthly / pro_yearly)
"""
from __future__ import annotations

import base64
import calendar
import hashlib
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

TOKEN_URL = "https://oauth2.googleapis.com/token"
API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications"
SCOPE = "https://www.googleapis.com/auth/androidpublisher"


class PlayError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- RSA-SHA256 (RS256) signing without third-party packages
def _der(buf: bytes, i: int) -> tuple[int, int, int]:
    """Read one DER element at i: returns (tag, start of contents, end of contents)."""
    tag = buf[i]
    ln = buf[i + 1]
    j = i + 2
    if ln & 0x80:
        n = ln & 0x7F
        ln = int.from_bytes(buf[j:j + n], "big")
        j += n
    return tag, j, j + ln


def _ints(buf: bytes, start: int, end: int) -> list[int]:
    out, i = [], start
    while i < end:
        tag, s, e = _der(buf, i)
        if tag == 0x02:
            out.append(int.from_bytes(buf[s:e], "big"))
        i = e
    return out


def rsa_key(pem: str) -> tuple[int, int]:
    """(n, d) from a PEM private key, PKCS#8 ("BEGIN PRIVATE KEY", as Google issues) or PKCS#1 ("BEGIN RSA PRIVATE KEY")."""
    body = "".join(l for l in pem.strip().splitlines() if l and not l.startswith("-----"))
    der = base64.b64decode(body)
    tag, s, e = _der(der, 0)                      # outer SEQUENCE
    if "BEGIN RSA PRIVATE KEY" in pem:
        nums = _ints(der, s, e)
    else:
        _, vs, ve = _der(der, s)                  # version
        _, as_, ae = _der(der, ve)                # algorithm identifier
        t, os_, oe = _der(der, ae)                # OCTET STRING holding the PKCS#1 key
        if t != 0x04:
            raise ValueError("not an RSA private key")
        _, ks, ke = _der(der, os_)
        nums = _ints(der, ks, ke)
    # RSAPrivateKey: version, n, e, d, p, q, ...
    return nums[1], nums[3]


_SHA256_PREFIX = bytes.fromhex("3031300d060960864801650304020105000420")


def rs256(msg: bytes, n: int, d: int) -> bytes:
    k = (n.bit_length() + 7) // 8
    t = _SHA256_PREFIX + hashlib.sha256(msg).digest()
    em = b"\x00\x01" + b"\xff" * (k - len(t) - 3) + b"\x00" + t
    return pow(int.from_bytes(em, "big"), d, n).to_bytes(k, "big")


def _b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


# ---------------------------------------------------------------- settings and an access token, cached for its hour
_lock = threading.Lock()
_tok: dict = {"value": None, "exp": 0}
http_json = None   # set by main.py to its own HTTP helper; tests replace it


def _sa() -> dict | None:
    raw = os.environ.get("PLAY_SERVICE_ACCOUNT_JSON", "").strip()
    if not raw:
        return None
    try:
        j = json.loads(raw if raw.startswith("{") else base64.b64decode(raw).decode())
        return j if j.get("client_email") and j.get("private_key") else None
    except Exception:
        return None


def package() -> str:
    return os.environ.get("ANDROID_PACKAGE", "").strip() or "com.fitpilotcoach.app"


def skus() -> dict[str, str]:
    return {"monthly": os.environ.get("PLAY_SKU_MONTHLY", "").strip() or "pro_monthly",
            "yearly": os.environ.get("PLAY_SKU_YEARLY", "").strip() or "pro_yearly"}


def ready() -> bool:
    return _sa() is not None


def _request(method: str, url: str, *, form: dict | None = None, data: dict | None = None, token: str | None = None) -> dict:
    if http_json:
        return http_json(method, url, form=form, data=data, token=token)
    headers = {"Accept": "application/json"}
    body = None
    if form is not None:
        body = urllib.parse.urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    elif data is not None:
        body = json.dumps(data).encode()
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read()).get("error", {})
            msg = msg.get("message") if isinstance(msg, dict) else str(msg)
        except Exception:
            msg = ""
        raise PlayError(e.code, msg or f"Google Play answered {e.code}")
    except urllib.error.URLError:
        raise PlayError(503, "Google Play couldn't be reached")


def access_token() -> str:
    sa = _sa()
    if not sa:
        raise PlayError(503, "Google Play billing isn't set up on the server")
    with _lock:
        if _tok["value"] and _tok["exp"] > time.time() + 60:
            return _tok["value"]
        n, d = rsa_key(sa["private_key"])
        now = int(time.time())
        head = _b64u(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
        claims = _b64u(json.dumps({"iss": sa["client_email"], "scope": SCOPE, "aud": sa.get("token_uri") or TOKEN_URL,
                                   "iat": now, "exp": now + 3600}).encode())
        unsigned = f"{head}.{claims}".encode()
        jwt = unsigned.decode() + "." + _b64u(rs256(unsigned, n, d))
        r = _request("POST", sa.get("token_uri") or TOKEN_URL, form={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": jwt})
        _tok.update(value=r["access_token"], exp=now + int(r.get("expires_in", 3600)))
        return _tok["value"]


# ---------------------------------------------------------------- subscriptions
def _parse_time(s: str | None) -> int:
    if not s:
        return 0
    s = s.rstrip("Z").split(".")[0]
    return calendar.timegm(time.strptime(s, "%Y-%m-%dT%H:%M:%S"))


ACTIVE = {"SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"}


def check(token: str, acknowledge: bool = True) -> dict:
    """Ask Google about a purchase token: {plan, sku, expiry, active, cancelled, state, order}."""
    if not token or len(token) > 1000:
        raise PlayError(400, "bad token")
    t = access_token()
    pkg = urllib.parse.quote(package())
    sub = _request("GET", f"{API}/{pkg}/purchases/subscriptionsv2/tokens/{urllib.parse.quote(token, safe='')}", token=t)
    items = sub.get("lineItems") or []
    if not items:
        raise PlayError(402, "no subscription in this purchase")
    item = max(items, key=lambda x: _parse_time(x.get("expiryTime")))
    sku = item.get("productId")
    by_sku = {v: k for k, v in skus().items()}
    if sku not in by_sku:
        raise PlayError(402, "unknown product " + str(sku))
    state = sub.get("subscriptionState", "")
    expiry = _parse_time(item.get("expiryTime"))
    if acknowledge and state in ACTIVE and sub.get("acknowledgementState") == "ACKNOWLEDGEMENT_STATE_PENDING":
        _request("POST", f"{API}/{pkg}/purchases/subscriptions/{urllib.parse.quote(sku)}/tokens/{urllib.parse.quote(token, safe='')}:acknowledge",
                 data={}, token=t)
    auto = (item.get("autoRenewingPlan") or {}).get("autoRenewEnabled")
    return {"plan": by_sku[sku], "sku": sku, "expiry": expiry, "active": state in ACTIVE and expiry > time.time(),
            "cancelled": auto is False or state == "SUBSCRIPTION_STATE_CANCELED", "state": state,
            "order": sub.get("latestOrderId")}


def manage_url(sku: str | None = None) -> str:
    q = {"package": package()}
    if sku:
        q["sku"] = sku
    return "https://play.google.com/store/account/subscriptions?" + urllib.parse.urlencode(q)
