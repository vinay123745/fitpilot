// Calros suggestions model, retrained every night: POST /functions/v1/rec-train (pg_cron, or the admin page).
// Reads the anonymous suggestion feedback of everyone who agreed to "learn" (rec_training_rows: numbers and tapped or
// skipped, no person attached), fits new weights (../_shared/rec.ts) and makes them live only if they do better on the
// newest suggestions than the live weights. With too little feedback the starting weights stay live.
//   Headers: x-cron-secret or x-admin-token.   Answer: { live_version, result: "promoted" | "kept" | "waiting", metrics?, reason? }
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { jobOk } from "../_shared/jobs.ts";
import { CORS, env, json } from "../_shared/providers.ts";
import { FEATURES, fitAndCompare, priorModel, type Model } from "../_shared/rec.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  if (!(await jobOk(req, db))) return json({ code: "forbidden", message: "Not allowed." }, 403);

  // the live model; the first time, the starting weights go live
  let { data: live } = await db.from("rec_models").select("version, features, weights").eq("kind", "ranker").eq("status", "live").maybeSingle();
  if (!live) {
    const ins = await db.from("rec_models").insert({ kind: "ranker", features: FEATURES, weights: priorModel(), status: "live", note: "Starting weights, before there is feedback" }).select("version, features, weights").single();
    if (ins.error) return json({ code: "db", message: ins.error.message }, 500);
    live = ins.data;
  }
  // a model trained on a different list of features can't be compared: start again from the starting weights
  const liveModel: Model = JSON.stringify(live.features) === JSON.stringify(FEATURES) ? live.weights as Model : priorModel();

  const { data: rows, error } = await db.rpc("rec_training_rows", { days: 90 });
  if (error) return json({ code: "db", message: error.message }, 500);
  const data = (rows || []).filter((r: { x: number[] | null }) => Array.isArray(r.x) && r.x.length === FEATURES.length)
    .map((r: { x: number[]; label: number; at: string }) => ({ x: r.x.map(Number), y: r.label ? 1 : 0, at: r.at }));
  const res = fitAndCompare(data, liveModel);
  if (!res.ok) return json({ live_version: live.version, result: "waiting", reason: res.reason });

  if (res.promote) {
    await db.from("rec_models").update({ status: "retired" }).eq("kind", "ranker").eq("status", "live");
    const ins = await db.from("rec_models").insert({ kind: "ranker", features: FEATURES, weights: res.model, metrics: res.metrics, status: "live",
      note: `Beat the live model on the newest ${res.metrics.holdout} suggestions (${res.metrics.auc} vs ${res.metrics.live_auc})` }).select("version").single();
    if (ins.error) {   // put the old one back rather than leave nothing live
      await db.from("rec_models").update({ status: "live" }).eq("version", live.version);
      return json({ code: "db", message: ins.error.message }, 500);
    }
    return json({ live_version: ins.data.version, result: "promoted", metrics: res.metrics });
  }
  await db.from("rec_models").insert({ kind: "ranker", features: FEATURES, weights: res.model, metrics: res.metrics, status: "rejected",
    note: `Not better than the live model (${res.metrics.auc} vs ${res.metrics.live_auc})` });
  return json({ live_version: live.version, result: "kept", metrics: res.metrics });
});
