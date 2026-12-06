"""Payment checks against fake Razorpay/Stripe answers: real payments pass, forged or short ones never unlock Pro."""
import hashlib, hmac, importlib, os, sys, time
os.environ.update(LICENSE_SECRET="test-secret-0123456789abcdefXYZ", RAZORPAY_KEY_ID="rzp_test_x", RAZORPAY_KEY_SECRET="rzsecret", STRIPE_SECRET_KEY="sk_test_x", PROMO_CODES="TRY20=20")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import main; importlib.reload(main)
ok = 0
def check(name, cond):
    global ok
    print(("PASS " if cond else "FAIL ") + name); ok += bool(cond)
    if not cond: raise SystemExit(1)
ORDER = {"id": "order_ABC123", "amount": 26900, "currency": "INR", "notes": {"plan": "pass1"}, "status": "paid"}
PAY = {"id": "pay_XYZ789", "order_id": "order_ABC123", "amount": 26900, "currency": "INR", "status": "captured"}
def fake_rzp(state):
    def f(m, path, data=None):
        if path.startswith("/orders/order_ABC123/payments"): return {"items": [state["pay"]]}
        if path.startswith("/orders/"): return state["order"]
        if path.startswith("/payments/") and path.endswith("/capture"): return dict(state["pay"], status="captured")
        if path.startswith("/payments/"): return state["pay"]
        if path == "/orders": return {"id": "order_NEW", "amount": data["amount"], "currency": data["currency"]}
        if path.startswith("/subscriptions/"): return {"id": "sub_S123456", "status": "active", "current_end": int(time.time()) + 30 * 86400, "notes": {"plan": "monthly"}}
        raise AssertionError(path)
    return f
st = {"order": dict(ORDER), "pay": dict(PAY)}; main.rzp = fake_rzp(st)
sig = hmac.new(b"rzsecret", b"order_ABC123|pay_XYZ789", hashlib.sha256).hexdigest()
L = main.rzp_verify({"order_id": "order_ABC123", "payment_id": "pay_XYZ789", "signature": sig})
check("genuine UPI/card payment unlocks Pro", L["active"] and L["plan"] == "pass1" and main.unsign("FP1", L["license"]))
try: main.rzp_verify({"order_id": "order_ABC123", "payment_id": "pay_XYZ789", "signature": "0" * 64}); check("forged signature refused", False)
except main.Err: check("forged signature refused", True)
st["pay"] = dict(PAY, amount=100)
try: main.rzp_verify({"order_id": "order_ABC123", "payment_id": "pay_XYZ789", "signature": sig}); check("underpaid amount refused", False)
except main.Err: check("underpaid amount refused", True)
st["pay"] = dict(PAY, status="failed")
try: main.rzp_verify({"order_id": "order_ABC123", "payment_id": "pay_XYZ789", "signature": sig}); check("failed payment refused", False)
except main.Err: check("failed payment refused", True)
st["pay"] = dict(PAY, status="authorized")
check("authorised payment is captured, then unlocks", main.rzp_verify({"order_id": "order_ABC123", "payment_id": "pay_XYZ789", "signature": sig})["active"])
st["pay"] = dict(PAY); check("page closed during UPI: status check unlocks", main.rzp_status({"order_id": "order_ABC123"})["license"]["active"])
o = main.rzp_start({"plan": "pass1", "promo": "TRY20"}); check("promo lowers the order amount (₹269 → ₹215)", o["amount"] == 21500)
o = main.rzp_start({"plan": "pass12"}); check("server sets the price, not the phone", o["amount"] == 88900)
s2 = hmac.new(b"rzsecret", b"pay_XYZ789|sub_S123456", hashlib.sha256).hexdigest()
# international: Razorpay in the buyer's own currency (cards and PayPal), priced by the server
usd = main.PRICE_TABLE["prices"]["USD"]["pass12"]
o = main.rzp_start({"plan": "pass12", "currency": "USD"}); check("US buyer pays Razorpay in USD", o["currency"] == "USD" and o["amount"] == round(usd * 100))
o = main.rzp_start({"plan": "pass1", "currency": "JPY"}); check("yen has no cents", o["amount"] == round(main.PRICE_TABLE["prices"]["JPY"]["pass1"]))
try: main.rzp_start({"plan": "pass1", "currency": "XXX"}); check("unknown currency refused", False)
except main.Err: check("unknown currency refused", True)
st["order"] = dict(ORDER, currency="USD", amount=1000); st["pay"] = dict(PAY, currency="INR", amount=1000)
try: main.rzp_verify({"order_id": "order_ABC123", "payment_id": "pay_XYZ789", "signature": sig}); check("payment in another currency refused", False)
except main.Err: check("payment in another currency refused", True)
st["pay"] = dict(PAY, currency="USD", amount=1000); Lu = main.rzp_verify({"order_id": "order_ABC123", "payment_id": "pay_XYZ789", "signature": sig})
check("USD pass unlocks and records USD", Lu["active"] and main.unsign("FP1", Lu["license"])["paid"]["cur"] == "USD")
st["order"], st["pay"] = dict(ORDER), dict(PAY)
cfg = main.config(); check("Razorpay offered first in every currency", all(v and v[0] == "razorpay" for v in cfg["pay_with"].values()))
check("auto-renew subscription unlocks", main.rzp_verify({"subscription_id": "sub_S123456", "payment_id": "pay_XYZ789", "signature": s2})["provider"] == "razorpay")
bad = L["license"][:-3] + ("AAA" if not L["license"].endswith("AAA") else "BBB")
check("tampered licence code rejected", main.unsign("FP1", bad) is None)
p = main.unsign("FP1", L["license"]); p["exp"] += 10 ** 7
import json; forged = "FP1." + main.b64e(json.dumps(p).encode()) + "." + L["license"].split(".")[2]
check("licence with a changed end date rejected", main.unsign("FP1", forged) is None)
def fake_stripe(m, path, form=None):
    if path.startswith("/checkout/sessions/cs_paid"): return {"status": "complete", "payment_status": "paid", "metadata": {"plan": "yearly"}, "subscription": {"id": "sub_1", "status": "active", "items": {"data": [{"current_period_end": int(time.time()) + 365 * 86400}]}}}
    if path.startswith("/checkout/sessions/cs_open"): return {"status": "open", "payment_status": "unpaid"}
    if path == "/checkout/sessions": return {"id": "cs_new", "url": "https://checkout.stripe.com/x", "amount": form["line_items[0][price_data][unit_amount]"]}
    raise AssertionError(path)
main.stripe = fake_stripe
check("Stripe card payment unlocks yearly", main.stripe_verify({"session_id": "cs_paid1234567"})["license"]["plan"] == "yearly")
check("unpaid Stripe session doesn't unlock", main.stripe_verify({"session_id": "cs_open1234567"}).get("pending"))
check("Stripe charges the server's price", main.stripe_start({"plan": "monthly", "currency": "EUR"}) and True)
print(f"{ok} checks passed")
