// FitPilot AI: answers one app prompt. The app first asks the database for a prompt (start_prompt), which checks the
// person's allowance (Pro: 20 a day, then ads; Free: 2 ads per prompt) and returns a short-lived pass. This function
// only answers with that pass, then asks the AI providers in order: every free key first, paid backups last. A provider
// that is busy, out of its free allowance or misconfigured is rested for a while (shared through the ai_rest table),
// so nobody waits on it. If no provider can answer, the prompt is given back.
//
// Keys live only in this function's secrets (Supabase → Edge Functions → Secrets), with the names in the FitPilot
// free AI keys guide: GEMINI_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY, CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID, ZAI_API_KEY,
// NVIDIA_API_KEY, LLM7_API_KEY, OPENROUTER_API_KEY, MODELSCOPE_API_KEY, GLM_API_KEY, OLLAMA_API_KEY, CEREBRAS_API_KEY,
// SAMBANOVA_API_KEY, then the paid DEEPSEEK_API_KEY, OPENAI_API_KEY, XAI_API_KEY, plus AI_EXTRA_1..5_URL/_KEY/_MODEL.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

type P = { name: string; url: string; models: string[]; key: string; paid: boolean };
const env = (k: string, d = "") => (Deno.env.get(k) || d).trim();
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-fp-ticket", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function provider(name: string, url: string, model: string, paid = false, keyEnv = ""): P {
  const N = name.toUpperCase();
  const models = [env(`${N}_MODEL`, model), ...env(`${N}_MODELS`).split(",")].map((m) => m.trim()).filter((m, i, a) => m && a.indexOf(m) === i);
  return { name, url, models, key: env(keyEnv || `${N}_API_KEY`), paid };
}
function chain(): P[] {
  const cf = env("CLOUDFLARE_ACCOUNT_ID");
  let c: P[] = [
    provider("gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-2.5-flash"),
    provider("groq", "https://api.groq.com/openai/v1/chat/completions", "llama-3.3-70b-versatile"),
    provider("mistral", "https://api.mistral.ai/v1/chat/completions", "mistral-small-latest"),
    provider("cloudflare", `https://api.cloudflare.com/client/v4/accounts/${cf}/ai/v1/chat/completions`, "@cf/meta/llama-3.3-70b-instruct-fp8-fast", false, "CLOUDFLARE_API_TOKEN"),
    provider("zai", "https://api.z.ai/api/paas/v4/chat/completions", "glm-4.5-flash"),
    provider("nvidia", "https://integrate.api.nvidia.com/v1/chat/completions", "meta/llama-3.3-70b-instruct"),
    provider("llm7", "https://api.llm7.io/v1/chat/completions", "default"),
    provider("openrouter", "https://openrouter.ai/api/v1/chat/completions", "meta-llama/llama-3.3-70b-instruct:free"),
    provider("modelscope", "https://api-inference.modelscope.cn/v1/chat/completions", "Qwen/Qwen2.5-72B-Instruct"),
    provider("glm", "https://open.bigmodel.cn/api/paas/v4/chat/completions", "glm-4-flash"),
    provider("ollama", "https://ollama.com/v1/chat/completions", "gpt-oss:120b"),
    provider("cerebras", "https://api.cerebras.ai/v1/chat/completions", "llama-3.3-70b"),
    provider("sambanova", "https://api.sambanova.ai/v1/chat/completions", "Meta-Llama-3.3-70B-Instruct"),
    provider("deepseek", "https://api.deepseek.com/chat/completions", "deepseek-chat", true),
    provider("openai", "https://api.openai.com/v1/chat/completions", "gpt-5.4-mini", true),
    provider("xai", "https://api.x.ai/v1/chat/completions", "grok-4.3", true),
  ];
  if (!cf) c = c.filter((p) => p.name !== "cloudflare");
  for (let i = 1; i <= 5; i++) {
    const u = env(`AI_EXTRA_${i}_URL`).replace(/\/$/, ""), m = env(`AI_EXTRA_${i}_MODEL`);
    if (u && m) c.push({ name: `extra${i}`, url: u.endsWith("/chat/completions") ? u : u + "/chat/completions", models: [m], key: env(`AI_EXTRA_${i}_KEY`), paid: false });
  }
  const order = env("AI_CHAIN").split(",").map((s) => s.trim()).filter(Boolean);
  if (order.length) c = [...order.flatMap((n) => c.filter((p) => p.name === n)), ...c.filter((p) => p.name.startsWith("extra"))];
  return c.filter((p) => p.key || p.name.startsWith("extra"));
}

const SYSTEM = "You are FitPilot's assistant. Be accurate, brief and practical. General fitness guidance only, never medical advice.";
function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try { return JSON.parse(t); } catch { const m = t.match(/(\{[\s\S]*\}|\[[\s\S]*\])/); if (m) return JSON.parse(m[1]); throw new Error("not json"); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ code: "bad_request", message: "POST only" }, 405);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

  // who is asking, and with which pass
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u || !u.user) return json({ code: "signed_out", message: "Log in again to use the AI." }, 401);
  let body: { messages?: { role: string; content: string }[]; json?: boolean; ticket?: string };
  try { body = await req.json(); } catch { return json({ code: "bad_request", message: "Bad request." }, 400); }
  const ticket = req.headers.get("x-fp-ticket") || body.ticket || "";
  const turns = (body.messages || []).filter((t) => t && typeof t.content === "string").slice(-20)
    .map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", content: t.content.slice(0, 60000) }));
  if (!turns.length) return json({ code: "bad_request", message: "Nothing to answer." }, 400);
  if (JSON.stringify(turns).length > 120000) return json({ code: "too_long", message: "That's too long for one question." }, 413);
  const ok = await db.rpc("use_ticket", { t: ticket, uid: u.user.id });
  if (ok.error || ok.data !== true) return json({ code: "no_prompt", message: "Get a prompt first: watch an ad or wait for tomorrow." }, 402);

  const asJson = !!body.json;
  const messages = [{ role: "system", content: SYSTEM + (asJson ? " Reply with one valid JSON value only: no prose, no code fences." : "") }, ...turns];

  // which providers / models are resting right now
  const { data: rest } = await db.from("ai_rest").select("k, until").gt("until", new Date().toISOString());
  const resting = new Set((rest || []).map((r: { k: string }) => r.k));
  const restFor = async (k: string, secs: number, why: string) => {
    await db.from("ai_rest").upsert({ k, until: new Date(Date.now() + secs * 1000).toISOString(), why });
  };
  const paidLimit = Number(env("PAID_AI_DAILY_LIMIT", "500")) || 500;
  const started = Date.now();

  for (const p of chain()) {
    if (resting.has(p.name)) continue;
    if (Date.now() - started > 50000) break;   // keep the whole request under a minute
    for (const model of p.models) {
      if (resting.has(`${p.name}:${model}`)) continue;
      if (p.paid) { const b = await db.rpc("ai_paid_bump", { lim: paidLimit }); if (b.data !== true) break; }
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 25000);
      try {
        const r = await fetch(p.url, { method: "POST", signal: ctl.signal,
          headers: { "Content-Type": "application/json", ...(p.key ? { Authorization: `Bearer ${p.key}` } : {}) },
          body: JSON.stringify({ model, messages, temperature: 0.4, max_tokens: 1800, ...(asJson && p.name !== "cloudflare" ? { response_format: { type: "json_object" } } : {}) }) });
        if (r.status === 429) { const ra = Number(r.headers.get("retry-after")) || 0; const daily = /day|daily|quota|exhaust/i.test(await r.text().catch(() => ""));
          await restFor(`${p.name}:${model}`, daily ? 1800 : Math.min(600, Math.max(60, ra)), daily ? "daily limit" : "busy"); continue; }
        if (r.status === 401 || r.status === 403) { await restFor(p.name, 3600, "key refused"); break; }
        if (r.status === 402) { await restFor(p.name, 21600, "no balance"); break; }
        if (r.status === 404 || (r.status === 400 && /model/i.test(await r.clone().text().catch(() => "")))) { await restFor(`${p.name}:${model}`, 21600, "model not available"); continue; }
        if (!r.ok) { await restFor(`${p.name}:${model}`, 60, `error ${r.status}`); continue; }
        const d = await r.json();
        const text = String(d?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        if (!text) { await restFor(`${p.name}:${model}`, 60, "empty answer"); continue; }
        if (asJson) { try { return json({ value: parseJson(text), via: p.name }); } catch { continue; } }
        return json({ text, via: p.name });
      } catch (_e) {
        await restFor(`${p.name}:${model}`, 60, "timeout or network");
      } finally { clearTimeout(timer); }
    }
  }
  await db.rpc("refund_ticket", { t: ticket });
  return json({ code: "busy", message: "The AI is busy right now. Your prompt wasn't used: try again in a minute." }, 503);
});
