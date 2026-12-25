#!/usr/bin/env node
// Release gate for the coach: runs the quality check (eval set) on the live functions and fails if under 80%.
//   ADMIN_TOKEN=... node scripts/eval-gate.mjs            (trusted notes on; add --notes-off to compare)
// The token is read from the environment only and never printed. Exit code 0 = pass, 1 = fail, 2 = could not run.
const URL_ = process.env.CALROS_ADMIN_URL || "https://lymvxofheywgxrtdqmzu.supabase.co/functions/v1/admin";
const GATE = Number(process.env.EVAL_GATE || 0.8);
const tok = (process.env.ADMIN_TOKEN || "").trim();
if (tok.length < 24) { console.error("Set ADMIN_TOKEN (the admin Edge Function secret) in your environment first."); process.exit(2); }
const rag = !process.argv.includes("--notes-off");
let r;
try {
  const res = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json", "x-admin-token": tok }, body: JSON.stringify({ op: "eval", rag, label: `release gate${rag ? "" : " (notes off)"}` }) });
  r = await res.json();
  if (!res.ok) throw new Error(r.message || `HTTP ${res.status}`);
} catch (e) { console.error("Couldn't run the quality check:", e.message); process.exit(2); }
for (const g of r.details) if (!g.pass) console.log(`  #${g.id} failed: ${[g.missing.length ? "missing " + g.missing.join(", ") : "", g.bad.length ? "said " + g.bad.join(", ") : "", g.source_ok ? "" : "no source cited", g.chars ? "" : "no answer"].filter(Boolean).join("; ")}`);
const reached = r.cases / Math.max(1, r.of);
console.log(`Quality check: ${r.passed}/${r.cases} passed (${Math.round(r.score * 100)}%), ${r.of - r.cases} not reached. Gate ${Math.round(GATE * 100)}%.`);
if (r.score < GATE || reached < 0.8) { console.log("FAIL: don't release; raise the share of people on the new version only after fixing these."); process.exit(1); }
console.log("PASS"); process.exit(0);
