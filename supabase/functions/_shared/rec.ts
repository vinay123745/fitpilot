// The "For you" suggestions model: logistic regression, small enough to train in a second and run on the phone.
//
// The phone makes the candidate suggestions from the person's own day (protein gap, water, steps, a workout due, a
// tip from the trusted notes...) and describes each one as numbers (FEATURES below). Nothing personal leaves the
// phone except, for people who agreed to "learn", those numbers and whether the suggestion was tapped or skipped.
// Every night rec-train fits the weights on everyone's numbers together, checks them on the newest 20% it didn't train
// on, and makes them live only if they rank tapped suggestions above skipped ones better than the live weights do.
// The phone ranks with: chance = 1 / (1 + e^-(b + w·x)).

export const KINDS = ["protein_gap", "water", "steps", "workout", "sleep", "over_kcal", "log_meal", "weigh_in", "streak", "knowledge", "rest_day", "fibre"] as const;
export const FEATURES = [...KINDS.map((k) => `kind_${k}`),
  "hour_sin", "hour_cos",      // time of day as a circle (11 pm is close to midnight)
  "weekend",                   // 1 on Saturday and Sunday
  "gap",                       // how far from the target, 0..1 (0 = done, 1 = nothing yet)
  "streak",                    // days in a row logged, /30, max 1
  "personal_rate",             // how often this person tapped this kind before (on the phone only), 0..1, 0.5 if unknown
  "active_days",               // days logged in the last 60, /60
  "goal_lose", "goal_gain", "goal_keep"] as const;
export type Model = { b: number; w: number[] };

// starting weights before there is enough feedback: what a coach would put first
export function priorModel(): Model {
  const w = new Array(FEATURES.length).fill(0);
  const set = (name: string, v: number) => { w[FEATURES.indexOf(name as typeof FEATURES[number])] = v; };
  set("kind_protein_gap", 0.6); set("kind_workout", 0.7); set("kind_log_meal", 0.5); set("kind_water", 0.2); set("kind_steps", 0.3);
  set("kind_sleep", 0.2); set("kind_over_kcal", 0.4); set("kind_weigh_in", 0.1); set("kind_streak", 0.1); set("kind_knowledge", 0); set("kind_rest_day", 0.2); set("kind_fibre", 0.1);
  set("gap", 1.2); set("personal_rate", 1.5); set("streak", 0.2);
  return { b: -1, w };
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
export function score(m: Model, x: number[]): number {
  let z = m.b; for (let i = 0; i < m.w.length; i++) z += (m.w[i] || 0) * (Number(x[i]) || 0);
  return sigmoid(z);
}

// gradient descent with L2 (keeps weights small, so a little data can't swing them)
export function train(rows: { x: number[]; y: number }[], opt: { epochs?: number; lr?: number; l2?: number; start?: Model } = {}): Model {
  const d = FEATURES.length, epochs = opt.epochs ?? 300, lr = opt.lr ?? 0.3, l2 = opt.l2 ?? 0.01;
  const m: Model = opt.start ? { b: opt.start.b, w: opt.start.w.slice(0, d) } : { b: 0, w: new Array(d).fill(0) };
  while (m.w.length < d) m.w.push(0);
  const n = rows.length; if (!n) return m;
  // positives count as much as negatives in total, so a rare "tapped" still teaches
  const pos = rows.filter((r) => r.y === 1).length, wPos = pos ? n / (2 * pos) : 1, wNeg = n - pos ? n / (2 * (n - pos)) : 1;
  for (let e = 0; e < epochs; e++) {
    const gw = new Array(d).fill(0); let gb = 0;
    for (const r of rows) {
      const err = (score(m, r.x) - r.y) * (r.y ? wPos : wNeg);
      gb += err; for (let i = 0; i < d; i++) gw[i] += err * (Number(r.x[i]) || 0);
    }
    m.b -= lr * gb / n;
    for (let i = 0; i < d; i++) m.w[i] -= lr * (gw[i] / n + l2 * m.w[i]);
  }
  m.b = Math.round(m.b * 1e4) / 1e4; m.w = m.w.map((v) => Math.round(v * 1e4) / 1e4);
  return m;
}

// area under the ROC curve: the chance a tapped suggestion is ranked above a skipped one (0.5 = guessing)
export function auc(scores: number[], labels: number[]): number {
  const idx = scores.map((s, i) => [s, labels[i]] as [number, number]).sort((a, b) => a[0] - b[0]);
  let rank = 0, sumPos = 0, pos = 0, neg = 0;
  for (let i = 0; i < idx.length;) {
    let j = i; while (j < idx.length && idx[j][0] === idx[i][0]) j++;
    const avg = (i + j + 1) / 2;   // ties share the average rank
    for (let k = i; k < j; k++) { if (idx[k][1]) { sumPos += avg; pos++; } else neg++; }
    rank = j; i = j;
  }
  void rank;
  return pos && neg ? (sumPos - pos * (pos + 1) / 2) / (pos * neg) : 0.5;
}

export const MIN_ROWS = 200, MIN_EACH = 20;
// fits new weights on the older 80%, compares with the live weights on the newest 20%
export function fitAndCompare(rows: { x: number[]; y: number; at: string }[], live: Model) {
  const sorted = rows.slice().sort((a, b) => (a.at < b.at ? -1 : 1));
  const pos = rows.filter((r) => r.y === 1).length, neg = rows.length - pos;
  if (rows.length < MIN_ROWS || pos < MIN_EACH || neg < MIN_EACH) return { ok: false as const, reason: `not enough feedback yet (${rows.length} suggestions, ${pos} tapped; needs ${MIN_ROWS} with ${MIN_EACH}+ of each)` };
  const cut = Math.floor(sorted.length * 0.8), tr = sorted.slice(0, cut), ho = sorted.slice(cut);
  const cand = train(tr, { start: live });
  const labels = ho.map((r) => r.y);
  const aucCand = auc(ho.map((r) => score(cand, r.x)), labels), aucLive = auc(ho.map((r) => score(live, r.x)), labels);
  const final = train(sorted, { start: cand, epochs: 100 });   // the version that goes live has seen everything
  return { ok: true as const, model: final, metrics: { n: rows.length, tapped: pos, holdout: ho.length, auc: round(aucCand), live_auc: round(aucLive), accept_rate: round(pos / rows.length) },
    promote: aucCand >= aucLive + 0.005 && aucCand > 0.55 };
}
const round = (v: number) => Math.round(v * 1000) / 1000;
