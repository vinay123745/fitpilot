// verify-purchase: Google Play subscription checks.
// Run: cd tests/coach && npm test   (all suites)   or   node purchase.test.mjs
import { fileURLToPath } from "node:url"; import path from "node:path";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
import * as esbuild from "esbuild"; import crypto from "node:crypto";
const plugin = { name: "stub", setup(b) { b.onResolve({ filter: /^npm:@supabase/ }, () => ({ path: HERE + "/lib/stubdb2.mjs", external: true }));
  b.onResolve({ filter: /^jsr:/ }, () => ({ path: "x", namespace: "empty" })); b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" })); } };
await esbuild.build({ entryPoints: [ROOT + "/supabase/functions/verify-purchase/index.ts"], bundle: true, format: "esm", platform: "node", outfile: HERE + "/.build/purchase_vp_built.mjs", plugins: [plugin], logLevel: "error" });
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const sa = { client_email: "calros@test.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: "https://oauth2.googleapis.com/token" };
const envs = { SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "s", GOOGLE_PLAY_SERVICE_ACCOUNT: JSON.stringify(sa) };
let handler; globalThis.Deno = { env: { get: (k) => envs[k] }, serve: (h) => { handler = h; } };
const SUBS = { tok_pro_active_123456789: { subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", latestOrderId: "GPA.1", lineItems: [{ productId: "pro_monthly", expiryTime: new Date(Date.now() + 20 * 864e5).toISOString() }] },
  tok_upgrade_form_123456789: { subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", linkedPurchaseToken: "tok_pro_active_123456789", lineItems: [{ productId: "formcheck_yearly", expiryTime: new Date(Date.now() + 300 * 864e5).toISOString() }] },
  tok_expired_1234567890123: { subscriptionState: "SUBSCRIPTION_STATE_EXPIRED", lineItems: [{ productId: "pro_yearly", expiryTime: "2026-01-01T00:00:00Z" }] },
  tok_other_app_123456789012: { subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", lineItems: [{ productId: "some_other_sku", expiryTime: new Date(Date.now() + 864e5).toISOString() }] } };
let jwtOk = null, tokenCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => { url = String(url);
  if (url === "https://oauth2.googleapis.com/token") { tokenCalls++; const a = new URLSearchParams(init.body).get("assertion"); const [h, p, s] = a.split(".");
    jwtOk = crypto.verify("RSA-SHA256", Buffer.from(h + "." + p), publicKey, Buffer.from(s, "base64url")) && JSON.parse(Buffer.from(p, "base64url")).scope.includes("androidpublisher");
    return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), { status: 200 }); }
  const m = url.match(/applications\/([^/]+)\/purchases\/subscriptionsv2\/tokens\/(.+)$/);
  if (m) { if (init.headers.Authorization !== "Bearer ya29.test") return new Response("{}", { status: 401 }); const s = SUBS[decodeURIComponent(m[2])]; return s ? new Response(JSON.stringify(s), { status: 200 }) : new Response("{}", { status: 404 }); }
  return realFetch(url, init); };
const { tables } = await import("./lib/stubdb2.mjs"); tables.play_purchases = [];
// the stub's upsert does nothing: give it a real one for this table
await import("./.build/purchase_vp_built.mjs");
const call = async (body, jwt = "good") => { const r = await handler(new Request("http://f/verify-purchase", { method: "POST", headers: { authorization: "Bearer " + jwt }, body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };
const R = []; const check = (n, ok, got) => R.push(`${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : "  got " + JSON.stringify(got)}`);
let r = await call({ purchase_token: "tok_pro_active_123456789" });
check("signs in to Google with a valid RS256 key", jwtOk === true, jwtOk);
check("active Pro purchase is confirmed", r.status === 200 && r.tier === "pro" && r.active === true, r);
r = await call({ purchase_token: "tok_pro_active_123456789" }); check("token is reused (one Google sign-in)", tokenCalls === 1, tokenCalls);
r = await call({ purchase_token: "tok_upgrade_form_123456789", product_id: "pro_monthly" }); check("plan comes from Google, not from the phone (upgrade to Form Check)", r.tier === "form", r);
r = await call({ purchase_token: "tok_expired_1234567890123" }); check("expired purchase is not active", r.status === 200 && r.active === false, r);
r = await call({ purchase_token: "tok_other_app_123456789012" }); check("another app's product is refused", r.status === 404, r);
r = await call({ purchase_token: "tok_made_up_12345678901234" }); check("made-up token -> 404", r.status === 404 && r.code === "not_found", r);
r = await call({ purchase_token: "short" }); check("junk token -> 400", r.status === 400, r);
r = await call({ purchase_token: "tok_pro_active_123456789" }, "bad"); check("not logged in -> 401", r.status === 401, r);
r = await call({ purchase_token: "tok_upgrade_form_123456789" }, "other"); check("someone else can't claim your purchase -> 409", r.status === 409 && r.code === "other_account", r);
delete envs.GOOGLE_PLAY_SERVICE_ACCOUNT; r = await call({ purchase_token: "tok_pro_active_123456789" }); check("no key set yet -> 503 not_configured", r.status === 503 && r.code === "not_configured", r);
console.log(R.join("\n")); process.exit(R.some((r) => r.startsWith("FAIL")) ? 1 : 0);
