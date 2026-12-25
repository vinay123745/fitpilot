// Calros "For you": POST /functions/v1/foryou (signed-in person). Gives the phone what it needs to rank its own
// suggestions, plus fresh tips from the trusted notes:
//   { model: { version, features, weights }, variant, experiments: { <name>: true|false }, tips: [{ topic, title, url, source, summary, fetched }] }
// The ranking happens on the phone, on the person's own data, so nothing personal is sent here. People in the
// "ranker" experiment's control group get the starting weights, so the two can be compared on the admin page.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { bucket, experiments } from "../_shared/jobs.ts";
import { CORS, env, json } from "../_shared/providers.ts";
import { FEATURES, priorModel } from "../_shared/rec.ts";

let tipsCache: { at: number; tips: unknown[] } = { at: 0, tips: [] };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u || !u.user) return json({ code: "signed_out", message: "Log in again." }, 401);
  const uid = u.user.id;

  const exps = await experiments(db);
  const groups: Record<string, boolean> = {};
  for (const [name, pct] of Object.entries(exps)) groups[name] = (await bucket(uid, name)) < pct;

  const { data: live } = await db.from("rec_models").select("version, features, weights").eq("kind", "ranker").eq("status", "live").maybeSingle();
  const useLive = groups.ranker !== false && live && JSON.stringify(live.features) === JSON.stringify(FEATURES);
  const model = useLive ? live : { version: 0, features: FEATURES, weights: priorModel() };

  if (Date.now() - tipsCache.at > 3600e3) {
    const { data } = await db.rpc("kb_tips", { per_topic: 2 });
    tipsCache = { at: Date.now(), tips: Array.isArray(data) ? data : [] };
  }
  return new Response(JSON.stringify({ model, variant: `ranker${model.version}`, experiments: groups, tips: groups.foryou === false ? [] : tipsCache.tips }),
    { headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "private, max-age=300" } });
});
