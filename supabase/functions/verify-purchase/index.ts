// Calros verify-purchase: POST /functions/v1/verify-purchase checks a Google Play subscription with Google itself and
// saves it to play_purchases, so the server (not the phone) decides each person's plan and AI chats a day.
//
// Request (JSON): { "purchase_token": "<from Google Play Billing on the phone>", "product_id"?: "pro_monthly" }
//   with headers  Authorization: Bearer <the user's login token>, apikey: <publishable key>
// Reply: { tier, product_id, state, expires_at, active }  or  { code, message } with
//   401 signed_out · 400 bad_request · 404 not_found (Google doesn't know this purchase) · 409 other_account · 503 not_configured
//
// Secrets (Supabase -> Edge Functions -> Secrets), never in the app:
//   GOOGLE_PLAY_SERVICE_ACCOUNT  the whole JSON key file of a Google Cloud service account that has access to the app in
//                                Play Console (Users and permissions -> invite the service account's email ->
//                                "View financial data, orders and cancellation survey responses")
//   GOOGLE_PLAY_PACKAGE          optional, defaults to com.calros.app
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { CORS, env, json } from "../_shared/providers.ts";

// which plan each Play product gives
const PRODUCTS: Record<string, "pro" | "form" | "formu"> = {
  pro_monthly: "pro", pro_yearly: "pro",
  formcheck_monthly: "form", formcheck_yearly: "form",
  formcheck_unlimited_monthly: "formu", formcheck_unlimited_yearly: "formu",
};
const RANK = { pro: 1, form: 2, formu: 3 } as const;

// ---- Google sign-in for the service account (OAuth 2.0 JWT bearer, RS256), cached while the function stays warm ----
let cached: { token: string; until: number } | null = null;
const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ""; bytes.forEach((x) => { s += String.fromCharCode(x); });
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
async function googleToken(sa: { client_email: string; private_key: string; token_uri?: string }) {
  if (cached && cached.until > Date.now() + 60000) return cached.token;
  const pem = sa.private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const aud = sa.token_uri || "https://oauth2.googleapis.com/token", now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/androidpublisher", aud, iat: now, exp: now + 3600 }))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const r = await fetch(aud, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`google sign-in failed: ${r.status} ${d.error || ""}`);
  cached = { token: d.access_token, until: Date.now() + (Number(d.expires_in) || 3600) * 1000 };
  return cached.token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ code: "bad_request", message: "POST only." }, 405);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u || !u.user) return json({ code: "signed_out", message: "Log in to link your purchase." }, 401);
  const uid = u.user.id;

  let body: { purchase_token?: unknown; product_id?: unknown };
  try { body = await req.json(); } catch { return json({ code: "bad_request", message: "Bad request." }, 400); }
  const token = typeof body.purchase_token === "string" ? body.purchase_token.trim() : "";
  if (!/^[A-Za-z0-9._\-:]{20,600}$/.test(token)) return json({ code: "bad_request", message: "That isn't a Google Play purchase." }, 400);

  let sa: { client_email: string; private_key: string; token_uri?: string };
  try { sa = JSON.parse(env("GOOGLE_PLAY_SERVICE_ACCOUNT")); if (!sa.client_email || !sa.private_key) throw 0; }
  catch { return json({ code: "not_configured", message: "Purchase checks aren't set up yet." }, 503); }
  const pkg = env("GOOGLE_PLAY_PACKAGE", "com.calros.app");

  // ask Google Play about this purchase
  let sub: Record<string, unknown>;
  try {
    const access = await googleToken(sa);
    const r = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(pkg)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`,
      { headers: { Authorization: `Bearer ${access}` } });
    if (r.status === 404 || r.status === 410 || r.status === 400) return json({ code: "not_found", message: "Google Play doesn't know this purchase." }, 404);
    if (!r.ok) return json({ code: "google_error", message: "Google Play didn't answer. Try again later." }, 502);
    sub = await r.json();
  } catch (_e) {
    return json({ code: "google_error", message: "Google Play didn't answer. Try again later." }, 502);
  }

  // the plan comes from what Google says was bought (never from the phone), using the best line item
  const items = (Array.isArray(sub.lineItems) ? sub.lineItems : []) as { productId?: string; expiryTime?: string }[];
  const best = items.filter((i) => i.productId && PRODUCTS[i.productId])
    .sort((a, b) => RANK[PRODUCTS[b.productId!]] - RANK[PRODUCTS[a.productId!]] || Date.parse(b.expiryTime || "0") - Date.parse(a.expiryTime || "0"))[0];
  if (!best) return json({ code: "not_found", message: "That purchase isn't a Calros plan." }, 404);
  const tier = PRODUCTS[best.productId!], expires = new Date(Date.parse(best.expiryTime || "") || Date.now()).toISOString();
  const state = String(sub.subscriptionState || "SUBSCRIPTION_STATE_UNSPECIFIED").replace(/^SUBSCRIPTION_STATE_/, "");

  // one Calros account per purchase: a purchase already linked to someone else stays theirs
  const { data: owner } = await db.from("play_purchases").select("user_id").eq("token", token).maybeSingle();
  if (owner && owner.user_id !== uid) return json({ code: "other_account", message: "This purchase is linked to another Calros account. Log in with that account to use it." }, 409);

  const row = { token, user_id: uid, product_id: best.productId, tier, state, expires_at: expires, order_id: typeof sub.latestOrderId === "string" ? sub.latestOrderId : null, verified_at: new Date().toISOString() };
  const { error } = await db.from("play_purchases").upsert(row, { onConflict: "token" });
  if (error) return json({ code: "save_failed", message: "Couldn't save your purchase. Try again." }, 500);
  // an upgrade or change of plan replaces the old purchase
  if (typeof sub.linkedPurchaseToken === "string" && sub.linkedPurchaseToken !== token) {
    await db.from("play_purchases").delete().eq("token", sub.linkedPurchaseToken).eq("user_id", uid);
  }
  const active = Date.parse(expires) > Date.now() && ["ACTIVE", "IN_GRACE_PERIOD", "CANCELED"].includes(state);
  return json({ tier, product_id: best.productId, state, expires_at: expires, active });
});
