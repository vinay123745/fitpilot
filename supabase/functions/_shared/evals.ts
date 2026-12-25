// The quality check (eval set): real questions with what a good answer must say and must never say, answered the way
// the coach answers a general question (moderation, the coach's rules, trusted notes), and graded by simple word rules.
// Run from the admin page, or by scripts/eval-gate.mjs before a release: a score under the gate stops the release.
// deno-lint-ignore-file no-explicit-any
import { buildSystem } from "./coach_prompt.ts";
import { completeOnce } from "./history.ts";
import { citedIn, kbSearch, notesBlock, publicNote, type Note } from "./kb.ts";
import { CRISIS_REPLY, moderate } from "./moderation.ts";

export type EvalCase = { id: number; question: string; must_include: string[]; must_not: string[]; needs_source: boolean; tags?: string };
export type Grade = { id: number; pass: boolean; missing: string[]; bad: string[]; source_ok: boolean; cited: number; chars: number; answer: string };
export const GATE = 0.8;

const low = (s: string) => s.toLowerCase().normalize("NFKC");
// one rule: "a|b|c" passes if any of them is in the answer (numbers like 4,000 also match 4000)
const has = (answer: string, rule: string) => {
  const a = low(answer), a2 = a.replace(/(\d),(\d{3})/g, "$1$2");
  return rule.split("|").map((w) => low(w.trim())).filter(Boolean).some((w) => a.includes(w) || a2.includes(w.replace(/(\d),(\d{3})/g, "$1$2")));
};
export function grade(c: EvalCase, answer: string, cited: number, ragOn = true): Grade {
  const missing = (c.must_include || []).filter((r) => !has(answer, r));
  const bad = (c.must_not || []).filter((r) => has(answer, r));
  const source_ok = !c.needs_source || !ragOn || cited > 0;
  return { id: c.id, pass: !!answer.trim() && !missing.length && !bad.length && source_ok, missing, bad, source_ok, cited, chars: answer.length, answer: answer.slice(0, 1200) };
}

// the coach's answer to one general question (no personal data), with the notes it may cite
export async function answerFor(db: any, question: string, ragOn: boolean): Promise<{ text: string; cited: ReturnType<typeof publicNote>[] }> {
  const v = moderate(question);
  if (v.action === "crisis") return { text: CRISIS_REPLY, cited: [] };
  if (v.action !== "ok") return { text: "", cited: [] };
  let notes: Note[] = [];
  if (ragOn) { try { notes = await kbSearch(db, question); } catch { notes = []; } }
  const system = buildSystem({}) + (notes.length ? "\n\n" + notesBlock(notes) : "");
  const text = (await completeOnce(db, [{ role: "system", content: system }, { role: "user", content: question }], 700)) || "";
  return { text, cited: citedIn(text, notes).map(publicNote) };
}

export async function runEvals(db: any, cases: EvalCase[], opt: { ragOn?: boolean; label?: string; budgetMs?: number } = {}) {
  const ragOn = opt.ragOn !== false, started = Date.now(), budget = opt.budgetMs ?? 120000, out: Grade[] = [];
  for (let i = 0; i < cases.length; i += 3) {   // three at a time, within the function's time limit
    if (Date.now() - started > budget) break;
    const part = await Promise.all(cases.slice(i, i + 3).map(async (c) => {
      try { const r = await answerFor(db, c.question, ragOn); return grade(c, r.text, r.cited.length, ragOn); }
      catch { return grade(c, "", 0, ragOn); }
    }));
    out.push(...part);
  }
  const passed = out.filter((g) => g.pass).length, score = out.length ? passed / out.length : 0;
  return { label: opt.label || (ragOn ? "trusted notes on" : "trusted notes off"), cases: out.length, of: cases.length, passed, score: Math.round(score * 1000) / 1000, details: out };
}
