// Calros AI: answers one app prompt (text, or a meal photo with a vision model). The app first asks the database for a prompt (start_prompt), which checks the
// person's allowance (Pro: 50 a day, Pro + Form Check: 100, then ads; Free: 2 ads per prompt) and returns a short-lived pass. This function
// only answers with that pass, then asks the AI providers in order: every free key first, paid backups last. A provider
// that is busy, out of its free allowance or misconfigured is rested for a while (shared through the ai_rest table),
// so nobody waits on it. If no provider can answer, the prompt is given back.
//
// Keys live only in this function's secrets (Supabase → Edge Functions → Secrets), with the names in the FitPilot
// free AI keys guide. Free: GEMINI_API_KEY, HETZNER_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY, CLOUDFLARE_API_TOKEN +
// CLOUDFLARE_ACCOUNT_ID, CEREBRAS_API_KEY, ZAI_API_KEY, NVIDIA_API_KEY, LLM7_API_KEY, OPENROUTER_API_KEY, MODELSCOPE_API_KEY, GLM_API_KEY,
// OLLAMA_API_KEY, QWEN_API_KEY (Alibaba Model Studio; QWEN_BASE_URL for your region), SILICONFLOW_API_KEY, COHERE_API_KEY. Older keys still used if you have them: SAMBANOVA_API_KEY, HF_TOKEN, CHUTES_API_KEY.
// Paid backups (capped by PAID_AI_DAILY_LIMIT): DEEPSEEK_API_KEY, OPENROUTER_PAID=true (every major model through one
// key), ANTHROPIC_API_KEY (Claude; CLAUDE_FIRST=true puts it before the free keys), OPENAI_API_KEY (GPT), XAI_API_KEY (Grok). Plus AI_EXTRA_1..5_URL/_KEY/_MODEL for any OpenAI-compatible service.
// Each provider tries its models in order; a model a key can't use is skipped for 6 hours. Basic work (short chat, logging food,
// quick answers) tries each provider's small models first and only moves up to bigger ones when needed; plans, meal photos
// and long questions start with the big ones. The app sends task (its kind of request) or level (light / heavy).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

import { budgetFor, chain, env, HEAVY_TASKS, HEAVY_WORDS, json, CORS, size, WIDE } from "../_shared/providers.ts";
// the provider list, model sizes and free budgets live in ../_shared/providers.ts (shared with the "chat" function)

const SYSTEM = "You are Calros.ai's assistant. Be accurate, brief and practical. General fitness guidance only, never medical advice.";
function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try { return JSON.parse(t); } catch { const m = t.match(/(\{[\s\S]*\}|\[[\s\S]*\])/); if (m) return JSON.parse(m[1]); throw new Error("not json"); }
}

// Calros's brain: what one unit of each food in a meal came to, learned from the AI's own answer. The app sends a key
// per part of the meal ({k: "aloo paratha", u: "piece", q: 2}); when the answer has one food per part, each is stored
// per unit (per 100 g for weights) and phones later log those foods without the AI.
const UNIT_OK = new Set(["", "g", "piece", "cup", "bowl", "plate", "glass", "scoop", "slice", "tbsp", "tsp", "serving"]);
function brainItems(sent: unknown, value: unknown) {
  const parts = Array.isArray(sent) ? sent.slice(0, 12) : [];
  const foods = value && typeof value === "object" && Array.isArray((value as { foods?: unknown[] }).foods) ? (value as { foods: Record<string, unknown>[] }).foods : [];
  if (!parts.length || parts.length !== foods.length) return [];
  const out: Record<string, unknown>[] = [];
  parts.forEach((x, i) => {
    const k = String((x as { k?: unknown })?.k || "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    const u = String((x as { u?: unknown })?.u || ""), q = Number((x as { q?: unknown })?.q), f = foods[i] || {};
    if (!k || !UNIT_OK.has(u) || !(q > 0) || q > (u === "g" ? 3000 : 20)) return;
    const per = u === "g" ? 100 / q : 1 / q, n = (v: unknown) => Math.round(Number(v) * per * 10) / 10;
    if (!(Number(f.kcal) > 0)) return;
    out.push({ k, u, name: String(f.name || k).slice(0, 80), type: f.type ? String(f.type).slice(0, 20) : null, kcal: n(f.kcal), p: n(f.p || 0), c: n(f.c || 0), f: n(f.f || 0) });
  });
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ code: "bad_request", message: "POST only" }, 405);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

  // who is asking, and with which pass
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u || !u.user) return json({ code: "signed_out", message: "Log in again to use the AI." }, 401);
  let body: { messages?: { role: string; content: string }[]; json?: boolean; ticket?: string; images?: { mime?: string; data?: string }[]; task?: string; level?: string; brain?: unknown };
  try { body = await req.json(); } catch { return json({ code: "bad_request", message: "Bad request." }, 400); }
  const ticket = req.headers.get("x-fp-ticket") || body.ticket || "";
  const turns = (body.messages || []).filter((t) => t && typeof t.content === "string").slice(-20)
    .map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", content: t.content.slice(0, 60000) }));
  if (!turns.length) return json({ code: "bad_request", message: "Nothing to answer." }, 400);
  if (JSON.stringify(turns).length > 120000) return json({ code: "too_long", message: "That's too long for one question." }, 413);
  // meal photos: up to 4 JPEG / PNG / WebP images, each under about 6 MB
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4)
    .filter((im) => im && typeof im.data === "string" && /^image\/(jpeg|png|webp)$/.test(im.mime || "image/jpeg") && im.data.length < 8_000_000 && /^[A-Za-z0-9+/=]+$/.test(im.data.slice(0, 200)))
    .map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime || "image/jpeg"};base64,${im.data}` } }));
  if (Array.isArray(body.images) && body.images.length && !images.length) return json({ code: "image_rejected", message: "That photo couldn't be read. Try a clearer JPG or PNG." }, 400);
  const usable = chain().filter((p) => !images.length || p.vision.length);
  if (images.length && !usable.length) return json({ code: "images_unavailable", message: "Photo reading isn't set up yet. Write what's in the photo and send it." }, 503);
  const ok = await db.rpc("use_ticket", { t: ticket, uid: u.user.id });
  if (ok.error || ok.data !== true) return json({ code: "no_prompt", message: "Get a prompt first: watch an ad or wait for tomorrow." }, 402);

  const asJson = !!body.json;
  // basic or heavy: the app can say (level), else its task kind decides, else the question itself
  const lastQ = String(turns[turns.length - 1].content);
  const heavy = body.level === "heavy" ? true : body.level === "light" ? false
    : images.length > 0 || HEAVY_TASKS.has(String(body.task || "")) || JSON.stringify(turns).length > 3000 || turns.length > 8 || (lastQ.length > 300 && HEAVY_WORDS.test(lastQ));
  const tier = heavy ? "heavy" : "light";
  const byTier = (list: string[]) => list.map((m, i) => ({ m, i, s: size(m) })).sort((a, b) => (heavy ? b.s - a.s : a.s - b.s) || a.i - b.i).map((x) => x.m);
  const msgs: { role: string; content: unknown }[] = [{ role: "system", content: SYSTEM + (asJson ? " Reply with one valid JSON value only: no prose, no code fences." : "") }, ...turns];
  if (images.length) { const last = msgs[msgs.length - 1]; last.content = [{ type: "text", text: String(last.content) }, ...images]; }

  // which providers / models are resting right now
  const { data: rest } = await db.from("ai_rest").select("k, until").gt("until", new Date().toISOString());
  const resting = new Set((rest || []).map((r: { k: string }) => r.k));
  const restFor = async (k: string, secs: number, why: string) => {
    await db.from("ai_rest").upsert({ k, until: new Date(Date.now() + secs * 1000).toISOString(), why });
  };
  const paidLimit = Number(env("PAID_AI_DAILY_LIMIT", "500")) || 500;
  const started = Date.now();
  const est = Math.ceil(JSON.stringify(turns).length / 3.5) + images.length * 1500 + 700;   // tokens this answer will roughly use

  for (const p of usable) {
    if (resting.has(p.name)) continue;
    if (Date.now() - started > 50000) break;   // keep the whole request under a minute
    for (const model of byTier(images.length ? p.vision : p.models)) {
      if (resting.has(`${p.name}:${model}`)) continue;
      if (Date.now() - started > 50000) break;
      if (p.paid) { const b = await db.rpc("ai_paid_bump", { lim: paidLimit }); if (b.data !== true) break; }
      // stay inside this key's free budget: over it, try the next model (or the next provider when the budget is the whole key's)
      const bud = budgetFor(p.name, model);
      if (bud.items.length) { const t = await db.rpc("ai_take", { items: bud.items, est }); if (!t.error && t.data === false) { if (bud.perModel) continue; break; } }
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), images.length ? 40000 : 25000);
      try {
        const r = await fetch(p.url, { method: "POST", signal: ctl.signal,
          headers: { "Content-Type": "application/json", ...(p.key ? { Authorization: `Bearer ${p.key}` } : {}) },
          body: JSON.stringify({ model, messages: msgs, temperature: 0.4, max_tokens: 1800, ...(asJson && !["cloudflare", "anthropic", "cohere"].includes(p.name) ? { response_format: { type: "json_object" } } : {}) }) });
        if (r.status === 429) { const ra = Number(r.headers.get("retry-after")) || 0; const daily = /day|daily|quota|exhaust/i.test(await r.text().catch(() => ""));
          if (daily && WIDE.has(p.name)) { await restFor(p.name, 1800, "daily limit"); break; }
          await restFor(`${p.name}:${model}`, daily ? 1800 : Math.min(600, Math.max(60, ra)), daily ? "daily limit" : "busy"); continue; }
        if (r.status === 401 || r.status === 403) { await restFor(p.name, 3600, "key refused"); break; }
        if (r.status === 402) { await restFor(p.name, 21600, "no balance"); break; }
        if (images.length && r.status === 400) { await restFor(`${p.name}:${model}`, 60, "photo refused"); continue; }   // one bad photo shouldn't rest a model for hours
        if (r.status === 404 || (r.status === 400 && /model/i.test(await r.clone().text().catch(() => "")))) { await restFor(`${p.name}:${model}`, 21600, "model not available"); continue; }
        if (!r.ok) { await restFor(`${p.name}:${model}`, 60, `error ${r.status}`); continue; }
        const d = await r.json();
        const used = Number(d?.usage?.total_tokens) || 0;
        if (bud.items.length && used) await db.rpc("ai_tokens", { keys: bud.items.map((i) => i.k), delta: used - est });
        // a basic answer that was cut off goes up to the next, bigger model
        if (!heavy && d?.choices?.[0]?.finish_reason === "length") { continue; }
        const text = String(d?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        if (!text) { await restFor(`${p.name}:${model}`, 60, "empty answer"); continue; }
        if (asJson) {
          let value: unknown; try { value = parseJson(text); } catch { continue; }
          if (body.task === "log" && !images.length) {
            const items = brainItems(body.brain, value);
            if (items.length) {
              const job = db.rpc("brain_learn", { items, who: u.user.id }).then(() => {}, () => {});
              const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
              if (rt && rt.waitUntil) rt.waitUntil(job); else await job;
            }
          }
          return json({ value, via: p.name, model, tier });
        }
        return json({ text, via: p.name, model, tier });
      } catch (_e) {
        await restFor(`${p.name}:${model}`, 60, "timeout or network");
      } finally { clearTimeout(timer); }
    }
  }
  await db.rpc("refund_ticket", { t: ticket });
  return json({ code: "busy", message: "The AI is busy right now. Your prompt wasn't used: try again in a minute." }, 503);
});
