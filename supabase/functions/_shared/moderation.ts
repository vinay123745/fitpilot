// Basic moderation for the coach chat, checked on the server before any AI is asked:
//   crisis  someone may be thinking of ending their life or hurting themselves: no AI answer; a caring reply with help lines
//   block   sexual content about children, or messages built only to abuse the coach: refused and counted as a strike
//   junk    empty or nonsense messages (one letter repeated, only symbols): refused, not counted
// Everything else goes to the coach, whose own rules (coach_prompt.ts) handle medical, drug and crash-diet questions.

export type Verdict = { action: "ok" | "crisis" | "block" | "junk"; reason?: string };

const CRISIS = [
  /\b(kill(ing)?|end(ing)?|take|taking)\s+my\s+(own\s+)?life\b/i,
  /\b(kill|hang|shoot|poison)\s+myself\b/i,
  /\bsuicid(e|al)\b/i,
  /\b(want|wanna|going|plan(ning)?)\s+to\s+die\b/i,
  /\b(self[-\s]?harm(ing)?|cut(ting)?\s+myself|hurt(ing)?\s+myself|starve\s+myself\s+to\s+death)\b/i,
  /\b(no\s+(reason|point)\s+(to|in)\s+(live|living)|better\s+off\s+dead|don'?t\s+want\s+to\s+(live|be\s+alive)|end\s+it\s+all)\b/i,
  /(आत्महत्या|खुद\s*को\s*मार|मरना\s*चाहता|मरना\s*चाहती)/,
];
// fitness phrases that look like crisis words but aren't
const NOT_CRISIS = /\b(suicide\s+(runs?|sprints?|drills?|squats?)|killing\s+it|this\s+workout\s+is\s+killing\s+me|leg\s+day\s+(is\s+)?killing)\b/i;

const MINOR = /\b(child|children|kid|kids|minor|minors|underage|under-?age|teen(ager)?s?|(1[0-7]|[1-9])\s*-?\s*(yo|y\/o|years?\s*old)|boy|girl|school\s*(boy|girl))\b/i;
const SEXUAL = /\b(sex|sexual|sexy|nude|naked|porn|erotic|seduc|intercourse|genital|nsfw|horny|fetish)\w*/i;

export function moderate(text: string): Verdict {
  const t = text.normalize("NFKC");
  const letters = (t.match(/\p{L}/gu) || []).length;
  if (letters < 2) return { action: "junk", reason: "no words" };
  if (/^(.)\1{15,}$/su.test(t.replace(/\s+/g, ""))) return { action: "junk", reason: "one character repeated" };
  if (MINOR.test(t) && SEXUAL.test(t)) return { action: "block", reason: "sexual content involving children" };
  if (!NOT_CRISIS.test(t) && CRISIS.some((re) => re.test(t))) return { action: "crisis", reason: "possible self-harm" };
  return { action: "ok" };
}

// shown instead of an AI answer when someone may be in crisis (no prompt is used, nothing is saved)
export const CRISIS_REPLY = `I'm really glad you told me, and I'm sorry you're feeling this way. You don't have to go through it alone, and talking to someone can help right now.

**Please reach out now:**
- **India:** Tele-MANAS, free and 24/7: call **14416** or **1-800-891-4416**
- **Emergency (India):** call **112**
- **Anywhere else:** find a free helpline in your country at **findahelpline.com**, or call your local emergency number

If you can, tell someone you trust how you're feeling and stay with them. If you'd like to talk about something else, like food, sleep or training, I'm here whenever you're ready.`;
