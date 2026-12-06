/* FitPilot on its own website (served by server/main.py): real payments, Pro licences, the server's AI and ads.
   Loaded before the app. It reuses the page's built-in on-device parts (storage on this phone, FitPilot's food and coach
   engine, food search) and replaces the stand-ins for payments, ads and the AI with the real ones. Nothing secret lives here:
   every key stays on the server. */
(function () {
  "use strict";
  if (!/^https?:$/.test(location.protocol)) return;
  var API = location.origin;
  var LS = { get: function (k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } },
    set: function (k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  var now = function () { return Math.floor(Date.now() / 1000); };
  var device = LS.get("fp:device"); if (!device) { device = "d" + Math.random().toString(36).slice(2) + Date.now().toString(36); LS.set("fp:device", device); }
  var lic = LS.get("fp:lic"), trialTok = LS.get("fp:trialTok"), trialInfo = LS.get("fp:trialInfo"), cfgP = null;

  function call(path, body, extraHeaders) {
    var h = { "Content-Type": "application/json", "X-FP-Device": device };
    if (lic && lic.license) h["X-FP-License"] = lic.license;
    if (trialTok) h["X-FP-Trial"] = trialTok;
    for (var k in extraHeaders || {}) h[k] = extraHeaders[k];
    return fetch(API + path, { method: "POST", headers: h, body: JSON.stringify(body || {}), credentials: "same-origin" })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw { code: j.code || "failed", message: j.message || "Something went wrong. Try again.", status: r.status }; return j; }); },
        function () { throw { code: "offline", message: "You're offline. Check your connection and try again." }; });
  }
  // The Google Play app (a Trusted Web Activity) opens /?source=play. Google Play doesn't allow selling Pro through another
  // payment service inside a Play app, so there the app sells nothing and doesn't point anywhere else to buy:
  // people who already have Pro sign in or restore it. The website keeps selling with Razorpay as before.
  // (kept for this app session only: the Play app and Chrome share the site's storage, and the website in Chrome still sells)
  var STORE = (function () { try { var q = new URLSearchParams(location.search).get("source"), r = document.referrer || "";
    if (q === "play" || r.indexOf("android-app://") === 0) sessionStorage.setItem("fp:store", "play"); return sessionStorage.getItem("fp:store") === "play"; } catch (e) { return false; } })();
  if (STORE) document.documentElement.classList.add("store-app");
  // In the Play app, Pro is sold with Google Play Billing (Digital Goods API + Payment Request in the Trusted Web Activity).
  // Prices come from Google Play in the person's own currency. Without Play billing (an old Play Store, or the server not
  // set up for it) the Play app sells nothing.
  var PLAY = "https://play.google.com/billing", dgsP = null;
  function dgs() {
    if (!dgsP) dgsP = STORE && "getDigitalGoodsService" in window ? window.getDigitalGoodsService(PLAY).catch(function () { return null; }) : Promise.resolve(null);
    return dgsP;
  }
  function storeConfig(c) {
    if (!STORE || !c) return c;
    var off = function () { c.enabled = false; c.providers = []; c.pay_with = {}; c.passes = {}; c.store = "play"; return c; };
    if (!c.play || (c.providers || []).indexOf("play") < 0) return off();
    return dgs().then(function (svc) {
      if (!svc) return off();
      var ids = [c.play.skus.monthly, c.play.skus.yearly];
      return svc.getDetails(ids).then(function (items) {
        var by = {}; (items || []).forEach(function (d) { by[d.itemId] = d; });
        var m = by[ids[0]], y = by[ids[1]]; if (!m || !y) return off();
        var cur = m.price.currency;
        c.prices = {}; c.prices[cur] = { monthly: Number(m.price.value), yearly: Number(y.price.value) };
        c.countries = [{ code: "PLAY", name: "Google Play", currency: cur }]; c.pay_with = {}; c.pay_with[cur] = ["play"];
        c.providers = ["play"]; c.passes = {}; c.promos = false; c.enabled = true; c.store = "play";
        return c;
      });
    }).catch(off);
  }
  function playCheckout(plan) {
    return Promise.all([config(), dgs()]).then(function (r) {
      var c = r[0], svc = r[1];
      if (!svc || !window.PaymentRequest || !c.play) throw { code: "failed", message: "Google Play billing isn't available on this phone. Update the Play Store app and try again." };
      var req = new PaymentRequest([{ supportedMethods: PLAY, data: { sku: c.play.skus[plan] } }], { total: { label: "Total", amount: { currency: "USD", value: "0" } } });
      return req.show().then(function (resp) {
        var tok = resp.details && resp.details.purchaseToken;
        return call("/api/pay/play/verify", { token: tok }).then(function (j) { resp.complete("success"); return { license: keep(j.license) }; },
          function (e) { resp.complete("fail"); throw e; });
      }, function (e) {
        var gone = e && e.name === "AbortError";
        throw { code: gone ? "cancelled" : "failed", message: gone ? "Purchase cancelled. You haven't been charged." : "The purchase didn't go through. You haven't been charged." };
      });
    });
  }
  // a Pro subscription already bought on this Google account (new phone, reinstall): found and switched on by itself
  function restoreStore() {
    return dgs().then(function (svc) {
      if (!svc) return null;
      return svc.listPurchases().then(function (ps) {
        var p = (ps || [])[0]; if (!p || !p.purchaseToken) return null;
        return call("/api/pay/play/verify", { token: p.purchaseToken }).then(function (j) { return keep(j.license); });
      });
    });
  }
  function config() {
    if (!cfgP) cfgP = fetch(API + "/api/config", { cache: "no-store" }).then(function (r) { return r.json(); }).then(storeConfig);
    cfgP.catch(function () { cfgP = null; });
    return cfgP;
  }
  function keep(l) { if (l && l.license) { var fresh = !lic || lic.license !== l.license; lic = l; LS.set("fp:lic", l);
    var a = LS.get("fp:acct"); if (fresh && a && a.token) call("/api/account/me", { token: a.token, license: l.license }).catch(function () {}); }   // a new purchase is saved to the account too
    return lic; }

  // ---------------- Razorpay: UPI (Google Pay, PhonePe, Amazon Pay, any UPI app) and cards
  var rzpP = null;
  function loadRazorpay() {
    if (window.Razorpay) return Promise.resolve();
    if (!rzpP) rzpP = new Promise(function (ok, no) { var s = document.createElement("script"); s.src = "https://checkout.razorpay.com/v1/checkout.js"; s.onload = ok; s.onerror = function () { rzpP = null; no({ code: "offline", message: "The payment window couldn't load. Check your connection and try again." }); }; document.head.appendChild(s); });
    return rzpP;
  }
  // which payment methods the sheet shows for each button
  function methodBlock(m) {
    if (m === "card") return { method: "card" };
    if (m === "paypal") return { method: "wallet", wallets: ["paypal"] };
    if (m === "amazonpay") return { method: "wallet", wallets: ["amazonpay"] };
    if (m === "gpay") return { method: "upi", flows: ["intent", "qr"], apps: ["google_pay"] };
    if (m === "phonepe") return { method: "upi", flows: ["intent", "qr"], apps: ["phonepe"] };
    return { method: "upi", flows: ["intent", "qr"] };
  }
  function razorpay(plan, method, promo, currency) {
    currency = String(currency || "INR").toUpperCase();
    return Promise.all([loadRazorpay(), call("/api/pay/razorpay/start", { plan: plan, promo: promo, currency: currency })]).then(function (r) {
      var o = r[1];
      LS.set("fp:pending", { provider: "razorpay", order_id: o.order_id || null, subscription_id: o.subscription_id || null, at: now() });
      return new Promise(function (resolve, reject) {
        var done = false;
        var opts = {
          key: o.key, name: "FitPilot", description: "FitPilot Pro", currency: o.currency || currency, theme: { color: "#0E7A55" },
          handler: function (resp) {
            done = true;
            call("/api/pay/razorpay/verify", { order_id: resp.razorpay_order_id, subscription_id: resp.razorpay_subscription_id, payment_id: resp.razorpay_payment_id, signature: resp.razorpay_signature })
              .then(function (j) { LS.set("fp:pending", null); resolve({ license: keep(j.license) }); }, reject);
          },
          modal: { ondismiss: function () { if (!done) reject({ code: "cancelled", message: "Payment cancelled. You haven't been charged." }); } },
        };
        // one tapped method (Google Pay, PhonePe, card, PayPal...) opens straight on it; "any" shows every way Razorpay
        // offers for that currency (UPI and cards in India; international cards and PayPal elsewhere)
        if (method && method !== "any") opts.config = { display: { blocks: { pick: { name: "Pay with", instruments: [methodBlock(method)] } }, sequence: ["block.pick"], preferences: { show_default_blocks: false } } };
        if (o.order_id) { opts.order_id = o.order_id; opts.amount = o.amount; } else opts.subscription_id = o.subscription_id;
        var rz = new window.Razorpay(opts);
        rz.on("payment.failed", function (e) { done = true; reject({ code: "failed", message: (e && e.error && e.error.description ? e.error.description + ". " : "") + "You haven't been charged." }); });
        rz.open();
      });
    });
  }

  // ---------------- Stripe: cards, Google Pay and Apple Pay on Stripe's own secure page
  function stripeCheckout(plan, currency, promo) {
    return call("/api/pay/stripe/start", { plan: plan, currency: currency, promo: promo }).then(function (o) {
      LS.set("fp:pending", { provider: "stripe", session_id: o.session_id, at: now() });
      location.href = o.url; return { redirect: true };
    });
  }

  function restorePending() {
    var p = LS.get("fp:pending"); if (!p) return Promise.resolve(null);
    if (now() - p.at > 3 * 86400) { LS.set("fp:pending", null); return Promise.resolve(null); }
    var req = p.provider === "stripe" ? call("/api/pay/stripe/verify", { session_id: p.session_id }) : call("/api/pay/razorpay/status", { order_id: p.order_id, subscription_id: p.subscription_id });
    return req.then(function (j) { if (j.license) { LS.set("fp:pending", null); return keep(j.license); } return null; });
  }

  var billing = {
    config: function () { return config(); },
    license: function () { return lic; },
    trial: function () { return trialInfo; },
    ensureTrial: function () {
      return call("/api/trial", { token: trialTok }).then(function (j) {
        if (j.token) { trialTok = j.token; LS.set("fp:trialTok", j.token); }
        trialInfo = { trial: "server", start: j.start, days: j.days }; LS.set("fp:trialInfo", trialInfo); return trialInfo;
      }, function () { return trialInfo || { trial: "local", start: now(), days: 7 }; });
    },
    preload: function () { loadRazorpay().catch(function () {}); },
    checkout: function (provider, plan, method, currency, promo) {
      if (provider === "razorpay") return razorpay(plan, method || "any", promo, currency);
      if (provider === "stripe") return stripeCheckout(plan, currency, promo);
      if (provider === "play") return playCheckout(plan);
      return Promise.reject({ code: "failed", message: "That way to pay isn't available yet." });
    },
    handleReturn: function () {
      var q = new URLSearchParams(location.search), sid = q.get("fp_stripe"), cancelled = q.get("fp_stripe_cancel");
      if (!sid && !cancelled) return Promise.resolve(null);
      history.replaceState(null, "", location.pathname);
      if (cancelled) { LS.set("fp:pending", null); return Promise.resolve({ cancelled: true }); }
      return call("/api/pay/stripe/verify", { session_id: sid }).then(function (j) { if (j.license) { LS.set("fp:pending", null); return { license: keep(j.license) }; } return null; },
        function (e) { return { error: e }; });
    },
    pending: function () { return !!LS.get("fp:pending"); },
    restorePending: function () {
      return Promise.resolve(restorePending()).then(function (r) {
        if (r && r.active) return r;
        if (STORE && !(lic && lic.active && (lic.exp || 0) > now())) return restoreStore().catch(function () { return null; });
        return r;
      });
    },
    store: function () { return STORE ? "play" : null; },
    restoreStore: function () { return restoreStore(); },
    refresh: function () {
      if (!lic) return Promise.resolve(null);
      var last = LS.get("fp:licChecked") || 0;
      if (Date.now() - last < 20 * 3600e3 && (!lic.exp || lic.exp - now() > 3 * 86400)) return Promise.resolve(lic);
      return call("/api/license/refresh", { license: lic.license }).then(function (j) { LS.set("fp:licChecked", Date.now()); return keep(j.license); }, function () { return lic; });
    },
    restore: function (code) { return call("/api/license/refresh", { license: String(code || "").trim() }).then(function (j) { return keep(j.license); }); },
    cancel: function () { if (!lic) return Promise.reject({ code: "none", message: "No subscription on this device." }); return call("/api/license/cancel", { license: lic.license }).then(function (j) { return keep(j.license); }); },
    history: function () { if (!lic) return Promise.reject({ code: "none", message: "No purchase on this device." }); return call("/api/license/history", { license: lic.license }); },
    manage: function () { if (!lic) return Promise.reject({ code: "none", message: "No subscription on this device." });
      return call("/api/license/manage", { license: lic.license }).then(function (j) { if (j.url) location.href = j.url; return j; }); },
    promo: function (code) { return call("/api/promo", { code: code }); },
    pause: function () { return Promise.reject({ code: "not_pausable", message: "Pausing isn't available. You can cancel and subscribe again any time." }); },
    resume: function () { return Promise.resolve(lic); },
    inviteCode: function () { return Promise.reject({ code: "unavailable", message: "Invites aren't available yet." }); },
    applyInvite: function () { return Promise.reject({ code: "unavailable", message: "Invites aren't available yet." }); },
    gift: function () { return null; },
    redeemGift: function () { return Promise.reject({ code: "bad_gift", message: "That gift link isn't valid." }); },
    // email accounts: the server keeps the email, a password hash and the Pro licence, so Pro follows the person to a new phone
    account: {
      current: function () { var a = LS.get("fp:acct"); return a && a.token ? a.account : null; },
      signup: function (d) { return call("/api/account/signup", { email: d.email, password: d.password, name: d.name || "", country: d.country || "", license: lic && lic.license }).then(signedIn); },
      setCountry: function (c) { var a = LS.get("fp:acct"); if (!a || !a.token) return Promise.resolve(null);
        return call("/api/account/me", { token: a.token, country: c }).then(function (j) { LS.set("fp:acct", { token: a.token, account: j.account }); return j.account; }); },
      login: function (d) { return call("/api/account/login", { email: d.email, password: d.password, license: lic && lic.license }).then(signedIn); },
      sync: function () {
        var a = LS.get("fp:acct"); if (!a || !a.token) return Promise.resolve(null);
        return call("/api/account/me", { token: a.token, license: lic && lic.license }).then(function (j) { LS.set("fp:acct", { token: a.token, account: j.account }); if (j.account && j.account.country) LS.set("fp:country", j.account.country); takeLicence(j.license); return { account: j.account, license: lic }; },
          function (e) { if (e && e.code === "signed_out") LS.set("fp:acct", null); return null; });
      },
      logout: function () { LS.set("fp:acct", null); },
      remove: function (password) { var a = LS.get("fp:acct"); if (!a || !a.token) return Promise.reject({ code: "signed_out", message: "Log in first." });
        return call("/api/account/delete", { token: a.token, password: password }).then(function (j) { LS.set("fp:acct", null); return j; }); },
    },
  };
  function takeLicence(l) { if (l && l.license && l.active && (!lic || (l.exp || 0) > (lic.exp || 0))) keep(l); }
  function signedIn(j) { LS.set("fp:acct", { token: j.token, account: j.account }); if (j.account && j.account.country) LS.set("fp:country", j.account.country); takeLicence(j.license); return { account: j.account, license: lic }; }

  // ---------------- ads: Google AdSense when your AdSense ids are set on the server, otherwise FitPilot's own Pro offer
  var adsOn = false, paused = false, pending = null, shown = 0, adsenseLoaded = false;
  function $(s) { return document.querySelector(s); }
  function sync() {
    [["#ads", "ads-on"], ["#ads-side", "ads-side-on"], ["#ads-rail", "ads-rail-on"], ["#ads-big", "ads-big-on"], ["#ads-under", "ads-under-on"]].forEach(function (x) {
      var e = $(x[0]); document.body.classList.toggle(x[1], !!(e && e.querySelector(".adcard"))); });
  }
  function creative(size, cfg) {
    var a = cfg && cfg.ads && cfg.ads.ads && cfg.ads.ads.adsense, slot = a && a.slots && (a.slots[size] || a.slots.banner);
    if (a && a.client && slot) {
      if (!adsenseLoaded) { adsenseLoaded = true; var s = document.createElement("script"); s.async = true; s.crossOrigin = "anonymous";
        s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(a.client); document.head.appendChild(s); }
      return '<ins class="adsbygoogle" style="display:block;min-height:' + (size === "under" ? 60 : 100) + 'px" data-ad-client="' + a.client + '" data-ad-slot="' + slot + '" data-ad-format="auto" data-full-width-responsive="true"></ins>';
    }
    return '<div class="house-ad" style="display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:12px;background:#0E3B2E;color:#fff;min-height:' + (size === "under" ? 56 : 84) + 'px">'
      + '<b style="flex:1;font:700 14px/1.3 system-ui,sans-serif">FitPilot Pro: workouts, AI coach, notebook and no ads</b>'
      + '<button type="button" class="adpro" style="flex:none;border:0;border-radius:99px;padding:8px 14px;background:#F2C230;color:#1b1b1b;font-weight:800">Go Pro</button></div>';
  }
  function card(size, pro, cfg) {
    return '<div class="adcard" data-size="' + size + '"><div class="adbar"><span class="adlabel">Advertisement</span>' + (pro ? '<button type="button" class="adpro">Remove ads – Go Pro</button>' : "") + "</div>" + creative(size, cfg) + "</div>";
  }
  function pushAds() { try { document.querySelectorAll("ins.adsbygoogle:not([data-adsbygoogle-status])").forEach(function () { (window.adsbygoogle = window.adsbygoogle || []).push({}); }); } catch (e) {} }
  function empty() { ["#ads", "#ads-side", "#ads-rail", "#ads-under"].forEach(function (s) { var e = $(s); if (e) e.innerHTML = ""; }); }
  var ads = {
    platform: "web", get shown() { return shown; }, get fullShown() { return 0; },
    hasFull: function () { return false; }, prepareFull: function () { return Promise.resolve(false); }, showFull: function () { return Promise.resolve(false); },
    config: function () { return config().then(function (c) { var a = c.ads || {}; return { free_tier: a.free_tier, free_prompts: a.free_prompts, pro_prompts: a.pro_prompts, ads: a.ads }; }); },
    init: function () { return Promise.resolve(true); }, regulated: function () { return false; }, canManageConsent: function () { return false; }, manageConsent: function () { return Promise.resolve(); },
    show: function (o) {
      o = o || {};
      if (paused) { pending = o; return Promise.resolve(true); }
      return config().then(function (cfg) {
        pending = null; empty();
        var under = document.body.classList.contains("ads-composer") && $("#ads-under") && document.querySelector("#root .composer .underslot");
        var box = under ? $("#ads-under") : $("#ads"); if (!box) return false;
        box.innerHTML = card(under ? "under" : "banner", o.pro, cfg); adsOn = true; shown += 1; sync(); pushAds(); return true;
      });
    },
    pause: function () { if (paused) return; paused = true; document.body.classList.add("ads-paused"); },
    resume: function () { if (!paused) return; paused = false; document.body.classList.remove("ads-paused"); if (pending) { var o = pending; pending = null; ads.show(o); } },
    clear: function () { pending = null; adsOn = false; empty(); sync(); return Promise.resolve(); },
    showing: function () { return adsOn; },
    hasBig: function () { return true; },
    clearBig: function () { var g = $("#ads-big"); if (g) g.innerHTML = ""; sync(); },
    showBig: function () { return config().then(function (cfg) { var g = $("#ads-big"); if (!g) return false; g.innerHTML = card("big", false, cfg); sync(); pushAds(); return true; }); },
  };
  document.addEventListener("click", function (e) {
    var t = e.target; if (t && t.closest && t.closest(".adpro")) { e.preventDefault(); window.dispatchEvent(new CustomEvent("fp-ads", { detail: { type: "pro" } })); }
  });

  // ---------------- the AI: the server first (its AI chain, then FitPilot's engine), the phone's own coach when offline
  function blobToData(b) { return new Promise(function (ok) { if (typeof b === "string") return ok(b); var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { ok(null); }; r.readAsDataURL(b); }); }
  function makeSample(base) {
    function run(asJson, input, opts) {
      opts = opts || {};
      return Promise.all((opts.images || []).map(blobToData)).then(function (imgs) {
        return call("/api/ai", { prompt: input, json: asJson, images: imgs.filter(Boolean), modelTier: opts.modelTier || "default", task: opts.task ? { kind: opts.task.kind } : undefined });
      }).then(function (j) {
        if (asJson) return j.value;
        if (opts.onText) { try { opts.onText({ text: j.text, delta: j.text }); } catch (e) {} }
        return { text: j.text, truncated: false };
      }, function (e) {
        if (e && e.code === "busy") e.code = "unavailable";
        if (opts.images && e && (e.code === "unavailable" || e.code === "offline")) e.code = e.code === "offline" ? "photo_offline" : "photo_busy";
        throw e;
      });
    }
    var s = function (input, opts) { return run(false, input, opts); };
    s.json = function (input, opts) { return run(true, input, opts); };
    s.limits = function () { return Promise.resolve({ maxPromptBytes: 65536, images: { maxCount: 4, maxInputBytes: 2e7, mediaTypes: ["image/jpeg", "image/png", "image/webp"] } }); };
    s.brain = true;
    // FitPilot's own engine on the server (no AI chat used); the phone's copy if the server can't be reached
    s.engine = function (input, opts, asJson) {
      var task = (opts && opts.task) || {};
      return call("/api/engine", { prompt: input, task: { kind: task.kind, data: task.data, lang: (document.documentElement.lang || "en").slice(0, 2) } }).then(function (r) {
        if (asJson) { if (!("value" in r)) throw { code: "unavailable" }; return r.value; }
        return { text: r.text, truncated: false };
      }, function (e) { if (base && base.engine) return base.engine(input, opts, asJson); throw e; });
    };
    return s;
  }

  // The page's built-in parts expect a Claude-style runtime: give them one, but keep payments, ads and the AI real.
  var inner = null, sample = null;
  var runtime = { use: function (n) {
    if (n === "sample") return (inner ? inner.use("sample") : Promise.resolve(null)).then(function (b) { return sample || (sample = makeSample(b)); });
    if (n === "downloads") return Promise.resolve({ save: function (o) { var a = document.createElement("a"), d = o.data;
      a.href = URL.createObjectURL(d instanceof Blob ? d : new Blob([typeof d === "string" ? d : JSON.stringify(d)])); a.download = o.filename || "fitpilot"; document.body.appendChild(a); a.click(); a.remove(); return Promise.resolve(true); } });
    return inner ? inner.use(n) : Promise.resolve(null);
  } };
  var lock = function (name, getter, setter) { try { Object.defineProperty(window, name, { configurable: false, get: getter, set: setter || function () {} }); } catch (e) {} };
  lock("claude", function () { return runtime; }, function (v) { if (v && v !== runtime && typeof v.use === "function") inner = v; });
  lock("__PLATFORM_USE", function () { return function () { return Promise.resolve(null); }; });
  lock("__REVIEW_TOOLS", function () { return null; });
  lock("__REVIEW_SHARE_URL", function () { return location.origin; });
  lock("fpBilling", function () { return billing; });
  lock("fpAds", function () { return ads; });
  window.__FP_SITE = true;
  // phone browsers show notifications (FitPilot's reminders) only through a service worker
  if ("serviceWorker" in navigator) window.addEventListener("load", function () { navigator.serviceWorker.register("/sw.js").catch(function () {}); });
  // food search: FitPilot's food table on the server, packaged foods from Open Food Facts (the page's own search adds those)
  var pageFoods = null;
  lock("fpFoods", function () { return function (q) {
    var mine = fetch(API + "/api/foods?q=" + encodeURIComponent(q)).then(function (r) { return r.json(); }).catch(function () { return { results: [] }; });
    return pageFoods ? Promise.all([mine, pageFoods(q).catch(function () { return { results: [] }; })]).then(function (r) {
      var seen = {}, out = []; r[0].results.concat(r[1].results || []).forEach(function (x) { var k = (x.name + "|" + (x.brand || "")).toLowerCase(); if (!seen[k] && out.length < 25) { seen[k] = 1; out.push(x); } });
      return { results: out, credit: r[1].credit || null }; }) : mine;
  }; }, function (v) { pageFoods = v; });
})();
