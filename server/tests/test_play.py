"""Google Play Billing: the server's own RS256 signing, token checks, acknowledgement and licences (no network)."""
import json, os, subprocess, sys, tempfile, time
D = tempfile.mkdtemp()
subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", D + "/k.pem"], check=True, capture_output=True)
subprocess.run(["openssl", "pkey", "-in", D + "/k.pem", "-pubout", "-out", D + "/pub.pem"], check=True, capture_output=True)
pem = open(D + "/k.pem").read()
os.environ.update(LICENSE_SECRET="test-secret-0123456789abcdefXYZ", ACCOUNTS_DB=D + "/a.db", ANDROID_PACKAGE="com.fitpilotcoach.app",
                  PLAY_SERVICE_ACCOUNT_JSON=json.dumps({"client_email": "fp@x.iam.gserviceaccount.com", "private_key": pem, "token_uri": "https://oauth2.googleapis.com/token"}))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import main
from app import play
ok = 0
def check(name, cond):
    global ok
    print(("PASS " if cond else "FAIL ") + name)
    if not cond: raise SystemExit(1)
    ok += 1

n, d = play.rsa_key(pem)
sig = play.rs256(b"hello play", n, d)
open(D + "/m", "wb").write(b"hello play"); open(D + "/s", "wb").write(sig)
r = subprocess.run(["openssl", "dgst", "-sha256", "-verify", D + "/pub.pem", "-signature", D + "/s", D + "/m"], capture_output=True, text=True)
check("RS256 signature verifies with openssl", "Verified OK" in r.stdout)

calls = []
future = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() + 30 * 86400))
past = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 86400))
SUBS = {
    "tok_active_xxxxxxxxxxxxxxxxx": {"subscriptionState": "SUBSCRIPTION_STATE_ACTIVE", "acknowledgementState": "ACKNOWLEDGEMENT_STATE_PENDING", "latestOrderId": "GPA.1",
                                     "lineItems": [{"productId": "pro_yearly", "expiryTime": future, "autoRenewingPlan": {"autoRenewEnabled": True}}]},
    "tok_expired_xxxxxxxxxxxxxxxx": {"subscriptionState": "SUBSCRIPTION_STATE_EXPIRED", "lineItems": [{"productId": "pro_monthly", "expiryTime": past}]},
    "tok_other_app_xxxxxxxxxxxxxx": {"subscriptionState": "SUBSCRIPTION_STATE_ACTIVE", "lineItems": [{"productId": "coins_100", "expiryTime": future}]},
}
def fake(method, url, form=None, data=None, token=None):
    calls.append((method, url))
    if url.endswith("/token"):
        jwt = form["assertion"].split(".")
        check("token request carries a signed JWT for the service account", form["grant_type"].endswith("jwt-bearer") and len(jwt) == 3)
        return {"access_token": "ya29.test", "expires_in": 3600}
    assert token == "ya29.test"
    if ":acknowledge" in url: return {}
    t = url.rsplit("/", 1)[1]
    if t not in SUBS: raise play.PlayError(404, "not found")
    return SUBS[t]
play.http_json = fake

L = main.play_verify({"token": "tok_active_xxxxxxxxxxxxxxxxx"})["license"]
check("active yearly subscription unlocks Pro", L["active"] and L["plan"] == "yearly" and L["provider"] == "play")
check("new purchase is acknowledged with Google", any(":acknowledge" in u for _, u in calls))
check("licence is signed by the server", main.unsign("FP1", L["license"])["tok"] == "tok_active_xxxxxxxxxxxxxxxxx")
for bad, name in (("tok_expired_xxxxxxxxxxxxxxxx", "expired subscription refused"), ("tok_other_app_xxxxxxxxxxxxxx", "another product refused"),
                  ("tok_missing_xxxxxxxxxxxxxxxx", "unknown token refused"), ("x", "malformed token refused")):
    try: main.play_verify({"token": bad}); check(name, False)
    except main.Err: check(name, True)
check("refresh keeps an active subscription on", main.refresh(L["license"])["active"])
SUBS["tok_active_xxxxxxxxxxxxxxxxx"]["subscriptionState"] = "SUBSCRIPTION_STATE_EXPIRED"
check("refresh switches Pro off when Google says it ended", not main.refresh(L["license"])["active"])
check("access token is cached (one token request)", sum(1 for _, u in calls if u.endswith("/token")) == 1)
check("manage opens Google Play subscriptions", "play.google.com/store/account/subscriptions" in main.manage(L["license"])["url"])
check("Play shows in the server's payment providers", "play" in main.providers() and main.config()["play"]["skus"]["yearly"] == "pro_yearly")
print(f"{ok} checks passed")
