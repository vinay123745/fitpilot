// Chat memory for the "chat" function: loads a conversation from the database (a short summary of older messages plus
// the most recent ones), saves each question and answer, and folds older messages into the summary so every new
// question only sends a small, cheap amount of history to the AI.
// deno-lint-ignore-file no-explicit-any
import { budgetFor, chain, orderModels, restAfter, restTools } from "./providers.ts";

export const KEEP = 12;            // recent messages sent with every question
export const SUMMARIZE_AT = 24;    // once this many messages are past the summary, the older ones are folded in

export type Thread = { id: string; title: string; summary: string; summarized_upto: number };
export type Turn = { role: "user" | "assistant"; content: string };

export const isUuid = (s: unknown) => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

// "How much protein do I need to build muscle…" → a short title from the first question
export function makeTitle(q: string) {
  const t = q.replace(/\s+/g, " ").trim();
  if (t.length <= 60) return t || "New chat";
  const cut = t.slice(0, 60), sp = cut.lastIndexOf(" ");
  return (sp > 30 ? cut.slice(0, sp) : cut).replace(/[,.;:!?-]+$/, "") + "…";
}

export async function loadThread(db: any, id: string, uid: string): Promise<Thread | null> {
  const { data } = await db.from("chat_threads").select("id, title, summary, summarized_upto").eq("id", id).eq("user_id", uid).maybeSingle();
  return data || null;
}

export async function createThread(db: any, uid: string, title: string): Promise<Thread> {
  const { data, error } = await db.from("chat_threads").insert({ user_id: uid, title }).select("id, title, summary, summarized_upto").single();
  if (error || !data) throw new Error("couldn't start a chat");
  return data;
}

// the newest KEEP messages that aren't in the summary yet, oldest first
export async function recentTurns(db: any, t: Thread): Promise<Turn[]> {
  const { data } = await db.from("chat_messages").select("id, role, content").eq("thread_id", t.id).gt("id", t.summarized_upto || 0)
    .order("id", { ascending: false }).limit(KEEP);
  return (data || []).reverse().map((m: { role: string; content: string }) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
}

export async function saveTurn(db: any, t: Thread, uid: string, q: string, a: string, note = "") {
  const { data, error } = await db.rpc("chat_save", { t: t.id, uid, q, a, a_note: note });
  if (error) throw error;
  return data as { q: number; a: number };
}

// One short, non-streamed answer from the cheapest free model that's available (used for summaries).
export async function completeOnce(db: any, messages: { role: string; content: string }[], maxTokens = 400): Promise<string | null> {
  const { resting, restFor } = await restTools(db);
  const est = Math.ceil(JSON.stringify(messages).length / 3.5) + maxTokens;
  const started = Date.now();
  for (const p of chain()) {
    if (p.paid || resting.has(p.name)) continue;   // summaries never spend money
    for (const model of orderModels(p.models, false)) {
      if (Date.now() - started > 40000) return null;
      if (resting.has(`${p.name}:${model}`)) continue;
      const bud = budgetFor(p.name, model);
      if (bud.items.length) { const t = await db.rpc("ai_take", { items: bud.items, est }); if (!t.error && t.data === false) { if (bud.perModel) continue; break; } }
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
      try {
        const r = await fetch(p.url, { method: "POST", signal: ctl.signal,
          headers: { "Content-Type": "application/json", ...(p.key ? { Authorization: `Bearer ${p.key}` } : {}) },
          body: JSON.stringify({ model, messages, temperature: 0.2, max_tokens: maxTokens }) });
        if (!r.ok) { if (await restAfter(r, p, model, restFor) === "provider") break; continue; }
        const d = await r.json();
        const text = String(d?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        if (text) return text;
      } catch { await restFor(`${p.name}:${model}`, 60, "timeout or network"); }
      finally { clearTimeout(timer); }
    }
  }
  return null;
}

// When a chat gets long, fold everything except the newest KEEP messages into the running summary.
export async function maybeSummarize(db: any, threadId: string) {
  const { data: t } = await db.from("chat_threads").select("id, summary, summarized_upto").eq("id", threadId).maybeSingle();
  if (!t) return;
  const { data: rows } = await db.from("chat_messages").select("id, role, content").eq("thread_id", threadId).gt("id", t.summarized_upto || 0).order("id", { ascending: true }).limit(200);
  if (!rows || rows.length < SUMMARIZE_AT) return;
  const older = rows.slice(0, rows.length - KEEP);
  const transcript = older.map((m: { role: string; content: string }) => `${m.role === "user" ? "Person" : "Coach"}: ${m.content.slice(0, 1500)}`).join("\n");
  const summary = await completeOnce(db, [
    { role: "system", content: "You keep the running summary of a fitness and nutrition coaching chat. Reply with the updated summary only: at most 150 words, plain sentences, no headings. Keep facts about the person (goals, body stats, injuries, diet, equipment, preferences), numbers and plans agreed, and open questions. Drop small talk." },
    { role: "user", content: `Summary so far:\n${t.summary || "(none)"}\n\nNew messages:\n${transcript}` },
  ]);
  if (!summary) return;   // try again after the next answer
  await db.from("chat_threads").update({ summary: summary.slice(0, 4000), summarized_upto: older[older.length - 1].id }).eq("id", threadId);
}
