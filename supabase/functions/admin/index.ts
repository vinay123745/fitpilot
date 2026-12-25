// Calros AI admin: what the admin page (docs/admin.html) reads and changes. Every call needs the x-admin-token header
// (the ADMIN_TOKEN Edge Function secret, 24+ random characters). Deploy with JWT checks off: the token is the lock.
//   GET  ?op=overview                       sources, knowledge size, feedback by experiment group, models, evals, cache, consent
//   POST {op:"source", id, enabled}          turn a knowledge source on or off
//   POST {op:"experiments", value}           e.g. {"rag":100,"ranker":50,"foryou":100}: share of people (0-100) who get each part
//   POST {op:"run", job:"kb-ingest"|"rec-train"}   start a job now
//   POST {op:"eval", rag?:true, ids?:[...]}  run the quality check and save the result
//   POST {op:"promote", version}             make a suggestions model live (the previous one is retired)
//   POST {op:"case", question, must_include, must_not, needs_source, tags}   add a quality-check question
//   POST {op:"case_toggle", id, enabled}
// deno-lint-ignore-file no-explicit-any
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { adminOk } from "../_shared/jobs.ts";
import { env } from "../_shared/providers.ts";
import { runEvals, type EvalCase } from "../_shared/evals.ts";

const H = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-admin-token", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Content-Type": "application/json", "Cache-Control": "no-store" };
const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: H });
const EXP_KEYS = ["rag", "ranker", "foryou"];
const words = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 10);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: H });
  if (!adminOk(req)) return out({ code: "forbidden", message: "Wrong or missing admin token." }, 403);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  try {
    if (req.method === "GET") {
      const { data, error } = await db.rpc("ai_admin_overview");
      if (error) return out({ code: "db", message: error.message }, 500);
      return out(data);
    }
    const b = await req.json().catch(() => ({}));
    switch (b.op) {
      case "source": {
        const { error } = await db.from("kb_sources").update({ enabled: !!b.enabled }).eq("id", String(b.id || ""));
        return error ? out({ code: "db", message: error.message }, 500) : out({ ok: true });
      }
      case "experiments": {
        const v: Record<string, number> = {};
        for (const k of EXP_KEYS) if (b.value && b.value[k] != null) v[k] = Math.max(0, Math.min(100, Math.round(Number(b.value[k]) || 0)));
        const { error } = await db.from("fp_settings").upsert({ key: "experiments", value: v });
        return error ? out({ code: "db", message: error.message }, 500) : out({ ok: true, value: v });
      }
      case "run": {
        const job = String(b.job || "");
        if (!["kb-ingest", "rec-train"].includes(job)) return out({ code: "bad_job", message: "Unknown job." }, 400);
        const r = await fetch(env("SUPABASE_URL").replace(/\/$/, "") + "/functions/v1/" + job, { method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + env("SUPABASE_SERVICE_ROLE_KEY"), "x-admin-token": req.headers.get("x-admin-token") || "" }, body: "{}" });
        const text = await r.text(); let j: unknown = text; try { j = JSON.parse(text); } catch { /* plain text */ }
        return out({ ok: r.ok, status: r.status, result: j }, r.ok ? 200 : 502);
      }
      case "eval": {
        const q = db.from("eval_cases").select("id, question, must_include, must_not, needs_source, tags").eq("enabled", true).order("id", { ascending: true });
        const { data: cases, error } = await q;
        if (error) return out({ code: "db", message: error.message }, 500);
        const ids = Array.isArray(b.ids) ? new Set(b.ids.map(Number)) : null;
        const list = ((cases || []) as EvalCase[]).filter((c) => !ids || ids.has(c.id));
        const res = await runEvals(db, list, { ragOn: b.rag !== false, label: String(b.label || "").slice(0, 120) || undefined });
        await db.from("eval_runs").insert({ label: res.label, cases: res.cases, passed: res.passed, score: res.score, details: res.details });
        return out(res);
      }
      case "promote": {
        const v = Number(b.version);
        const { data: m } = await db.from("rec_models").select("version, kind").eq("version", v).maybeSingle();
        if (!m) return out({ code: "not_found", message: "No such model." }, 404);
        await db.from("rec_models").update({ status: "retired" }).eq("kind", m.kind).eq("status", "live");
        const { error } = await db.from("rec_models").update({ status: "live", note: "Made live from the admin page" }).eq("version", v);
        return error ? out({ code: "db", message: error.message }, 500) : out({ ok: true });
      }
      case "case": {
        const question = String(b.question || "").trim().slice(0, 1000);
        if (question.length < 3) return out({ code: "bad_case", message: "Write the question." }, 400);
        const { data, error } = await db.from("eval_cases").insert({ question, must_include: words(b.must_include), must_not: words(b.must_not),
          needs_source: !!b.needs_source, tags: String(b.tags || "").slice(0, 80) }).select("id").single();
        return error ? out({ code: "db", message: error.message }, 500) : out({ ok: true, id: data.id });
      }
      case "case_toggle": {
        const { error } = await db.from("eval_cases").update({ enabled: !!b.enabled }).eq("id", Number(b.id));
        return error ? out({ code: "db", message: error.message }, 500) : out({ ok: true });
      }
      default: return out({ code: "bad_op", message: "Unknown action." }, 400);
    }
  } catch (e) {
    return out({ code: "error", message: String((e as Error)?.message || e).slice(0, 300) }, 500);
  }
});
