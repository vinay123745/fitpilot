// Calros chat: POST /functions/v1/chat answers the coach chat and streams the reply word by word (Server-Sent Events),
// so it types out like ChatGPT. Same rules as the "ai" function: the app first gets a pass for one prompt from the
// database (start_prompt: 50 a day on Pro, 100 on Form Check, ads otherwise), and AI keys live only in this project's
// secrets. Free keys are tried first, each inside its free budget; paid backups last.
//
// Request (JSON):  { "messages": [{ "role": "user" | "assistant", "content": "..." }, ...], "ticket": "<pass>", "level"?: "light" | "heavy",
//                    "profile"?: { name, age, sex, height_cm, weight_kg, goal, activity, diet, kcal_target, protein_target, units } }
//   with headers   Authorization: Bearer <the user's login token>, apikey: <publishable key>
// Errors before the answer starts come back as JSON with an HTTP status and { code, message }:
//   401 signed_out · 400 bad_request · 413 too_long · 429 slow_down · 402 no_prompt
// Otherwise the reply is 200 text/event-stream with these events:
//   meta  { via, model, tier }          the AI that is answering (sent with the first words)
//   delta { t }                         the next piece of text
//   done  { truncated, chars }          finished; truncated = the answer hit the length limit
//   error { code, message, partial }    stopped: busy (nothing answered, the prompt was given back) or interrupted
//                                       (the connection to the AI broke part-way; partial = true)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { budgetFor, chain, clock, CORS, env, HEAVY_WORDS, json, orderModels, restAfter, restTools } from "../_shared/providers.ts";
import { ping, providerChunks, sse, ThinkFilter } from "../_shared/sse.ts";
import { buildSystem, cleanProfile } from "../_shared/coach_prompt.ts";

const LIMITS = { lastMessage: 2000, anyMessage: 8000, total: 60000, turns: 20, perMinute: 8, maxTokens: 1500 };
const FIRST_BYTE_MS = 20000;   // an AI that hasn't started answering by then is skipped
const IDLE_MS = 20000;         // an answer that goes quiet this long is stopped
const START_BY_MS = 45000;     // stop trying more AIs after this
const SSE_HEADERS = { ...CORS, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no" };

type Turn = { role: "user" | "assistant"; content: string };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ code: "bad_request", message: "POST only." }, 405);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

  // 1. who is asking
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u || !u.user) return json({ code: "signed_out", message: "Log in again to use the coach." }, 401);
  const uid = u.user.id;

  // 2. what they sent
  let body: { messages?: unknown; ticket?: string; level?: string; profile?: unknown };
  try { body = await req.json(); } catch { return json({ code: "bad_request", message: "Bad request." }, 400); }
  const raw = Array.isArray(body.messages) ? body.messages : [];
  const turns: Turn[] = raw
    .filter((t): t is { role: string; content: string } => !!t && typeof (t as { content?: unknown }).content === "string" && String((t as { content: string }).content).trim() !== "")
    .map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", content: t.content.trim() } as Turn))
    .slice(-LIMITS.turns);
  if (!turns.length || turns[turns.length - 1].role !== "user") return json({ code: "bad_request", message: "Send a message to answer." }, 400);
  const last = turns[turns.length - 1].content;
  if (last.length > LIMITS.lastMessage) return json({ code: "too_long", message: `Keep your message under ${LIMITS.lastMessage} characters.` }, 413);
  if (turns.some((t) => t.content.length > LIMITS.anyMessage) || JSON.stringify(turns).length > LIMITS.total) {
    return json({ code: "too_long", message: "This chat is too long. Start a new chat." }, 413);
  }

  // 3. no more than a few messages a minute per person (stops scripts hammering the AI)
  const burst = await db.rpc("ai_take", { items: [{ k: `user:${uid}|m|${clock().minute}`, req: LIMITS.perMinute }], est: 0 });
  if (!burst.error && burst.data === false) {
    return new Response(JSON.stringify({ code: "slow_down", message: "You're sending messages very fast. Wait a minute and try again." }),
      { status: 429, headers: { ...CORS, "Content-Type": "application/json", "Retry-After": "60" } });
  }

  // 4. the pass for this prompt (the daily allowance was already checked when the app got it)
  const ticket = req.headers.get("x-fp-ticket") || body.ticket || "";
  const ok = await db.rpc("use_ticket", { t: ticket, uid });
  if (ok.error || ok.data !== true) return json({ code: "no_prompt", message: "Get a prompt first: watch an ad or wait for tomorrow." }, 402);

  // 5. basic or heavy: plans and long questions start on the big models, everyday chat on the small fast ones
  const heavy = body.level === "heavy" ? true : body.level === "light" ? false
    : JSON.stringify(turns).length > 6000 || (last.length > 200 && HEAVY_WORDS.test(last));
  const tier = heavy ? "heavy" : "light";
  // the coach's personality and safety rules (../_shared/coach_prompt.ts), with this person's basics
  const msgs = [{ role: "system", content: buildSystem(cleanProfile(body.profile)) }, ...turns];
  const est = Math.ceil(JSON.stringify(msgs).length / 3.5) + 600;   // tokens this answer will roughly use

  const { resting, restFor } = await restTools(db);
  const paidLimit = Number(env("PAID_AI_DAILY_LIMIT", "500")) || 500;
  let gone = false;                       // the app closed the connection
  let current: AbortController | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(out) {
      const send = (chunk: Uint8Array) => { if (!gone) { try { out.enqueue(chunk); } catch { gone = true; } } };
      const keepAlive = setInterval(() => send(ping()), 10000);
      send(ping());
      const started = Date.now();
      let answered = false;
      try {
        providers: for (const p of chain()) {
          if (resting.has(p.name)) continue;
          for (const model of orderModels(p.models, heavy)) {
            if (gone || Date.now() - started > START_BY_MS) break providers;
            if (resting.has(`${p.name}:${model}`)) continue;
            if (p.paid) { const b = await db.rpc("ai_paid_bump", { lim: paidLimit }); if (b.data !== true) continue providers; }
            const bud = budgetFor(p.name, model);
            if (bud.items.length) { const t = await db.rpc("ai_take", { items: bud.items, est }); if (!t.error && t.data === false) { if (bud.perModel) continue; continue providers; } }

            const ctl = new AbortController(); current = ctl;
            const firstByte = setTimeout(() => ctl.abort(), FIRST_BYTE_MS);
            let r: Response;
            try {
              r = await fetch(p.url, { method: "POST", signal: ctl.signal,
                headers: { "Content-Type": "application/json", Accept: "text/event-stream", ...(p.key ? { Authorization: `Bearer ${p.key}` } : {}) },
                body: JSON.stringify({ model, messages: msgs, temperature: 0.5, max_tokens: LIMITS.maxTokens, stream: true }) });
            } catch {
              clearTimeout(firstByte);
              if (!gone) await restFor(`${p.name}:${model}`, 60, "timeout or network");
              continue;
            }
            if (!r.ok) { clearTimeout(firstByte); if (await restAfter(r, p, model, restFor) === "provider") continue providers; continue; }

            // 6. pass the answer on as it arrives
            const think = new ThinkFilter();
            let chars = 0, truncated = false, usage = 0, lead = true;
            const emit = (text: string) => {
              if (lead) { text = text.replace(/^\s+/, ""); lead = !text; }
              if (!text) return;
              if (!chars) send(sse("meta", { via: p.name, model, tier }));
              chars += text.length; send(sse("delta", { t: text }));
            };
            try {
              const isStream = (r.headers.get("content-type") || "").includes("event-stream");
              if (isStream && r.body) {
                for await (const c of providerChunks(r.body, IDLE_MS)) {
                  clearTimeout(firstByte);
                  const ch = (c.choices as { delta?: { content?: string }; finish_reason?: string }[] | undefined)?.[0];
                  if (ch?.delta?.content) emit(think.push(ch.delta.content));
                  if (ch?.finish_reason === "length") truncated = true;
                  const tk = Number((c.usage as { total_tokens?: number } | undefined)?.total_tokens); if (tk > 0) usage = tk;
                  if (gone) { ctl.abort(); break; }
                }
              } else {
                // a provider that ignored stream: true and sent the whole answer at once
                const d = await r.json();
                clearTimeout(firstByte);
                emit(think.push(String(d?.choices?.[0]?.message?.content ?? "")));
                truncated = d?.choices?.[0]?.finish_reason === "length";
                usage = Number(d?.usage?.total_tokens) || 0;
              }
              emit(think.flush());
            } catch (_e) {
              clearTimeout(firstByte);
              if (gone) return;
              if (chars) {   // the words already shown stay; the prompt counts
                send(sse("error", { code: "interrupted", message: "The answer was cut off. Ask again to get the rest.", partial: true }));
                answered = true; return;
              }
              await restFor(`${p.name}:${model}`, 60, "timeout or broken stream");
              continue;
            }
            if (!chars) { if (!gone) await restFor(`${p.name}:${model}`, 60, "empty answer"); continue; }

            // 7. finished: correct the token estimate with the real (or estimated) use
            const used = usage || Math.ceil(JSON.stringify(msgs).length / 3.5 + chars / 3.5);
            if (bud.items.length) await db.rpc("ai_tokens", { keys: bud.items.map((i) => i.k), delta: used - est });
            send(sse("done", { truncated, chars }));
            answered = true; return;
          }
        }
        // nobody could answer: give the prompt back
        if (!answered) {
          await db.rpc("refund_ticket", { t: ticket });
          send(sse("error", { code: "busy", message: "The coach is busy right now. Your prompt wasn't used: try again in a minute.", partial: false }));
        }
      } finally {
        clearInterval(keepAlive);
        if (!gone) { try { out.close(); } catch { /* already closed */ } }
      }
    },
    cancel() { gone = true; current?.abort(); },
  });
  return new Response(stream, { headers: SSE_HEADERS });
});
