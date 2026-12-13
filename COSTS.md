# What Calros costs to run each month

An estimate, in US dollars, from the prices published on 12–13 December 2026 (sources at the end). Check the
providers' pages before relying on a number: AI prices change often (Gemini's Flash prices double on 1 January 2027).

## Summary

| Monthly users | Supabase | AI | Website (Render) | Email | **Total a month** |
|---|---|---|---|---|---|
| Testing (under 100) | $0 (Free plan) | $0 | $7 | $0 | **about $7** |
| 1,000 | $25 (Pro) | $0 | $7 | $0 | **about $32** |
| 10,000 | $25–27 | $0–30 | $7 | $0–20 | **about $32–85** |
| 50,000 | $30–40 | $30 (with today's cap), or $850–1,300 to give everyone the AI | $7 | $20+ | **about $90, or about $1,000–1,400 without the cap** |

Plus one-off and per-sale costs: the Google Play developer account ($25 once), the domain (yearly), and Google's
**15% service fee** on subscriptions sold in the app.

**In short:** until tens of thousands of people use the coach every day, the monthly bill is mainly Supabase Pro
($25) and the website ($7). The free AI keys do the rest. The paid-AI safety limit keeps the worst case at about $30
a month, and above that people get Calros's own built-in coach instead of a paid AI.

## How the numbers were worked out

### Usage assumptions
- About 40% of monthly users open the app on a given day, and they make about 3 AI requests that day (coach
  questions, meal logging by text or photo, plans). That's about **36 AI prompts per monthly user per month**.
- A coach question sends about **6,000 tokens** to the AI and gets about **400 back**. That includes the coach's
  instructions, the person's profile and today's numbers, recent messages, the lookup tools, and about half the
  questions looking something up in the person's logs, which takes a second request.
- So each monthly user makes about **1.8 AI requests a day**: 1,000 users ≈ 1,800 a day, 10,000 ≈ 18,000,
  50,000 ≈ 90,000.

### AI
Free keys come first, each kept under 90% of its free allowance (`supabase/functions/_shared/providers.ts`).
Roughly how many requests a day each key gives (each provider's limits; check your console):

| Free key | Requests a day (about) | Notes |
|---|---|---|
| Gemini (`GEMINI_API_KEY`) | 3,500 on Gemini models + up to 26,000 on Gemma models | The biggest free allowance. Free-tier requests are used by Google to improve its products |
| Mistral | about 5,000 | 1 billion tokens a month |
| Cerebras | about 700 | 1 million tokens a day per model |
| Groq | about 200 | The token limit runs out long before the request limit, at this size |

With Gemini and Mistral keys, about **10,000–30,000 requests a day are free** (5,000–20,000 coach questions). How
much of Gemma's allowance you really get depends on Google's per-minute limits.

When every free key is used up, the paid backups answer, at most `PAID_AI_DAILY_LIMIT` answers a day (500 by default),
DeepSeek first. Cost per coach question if paid:

| Model | Price per 1M tokens (in / out) | Per coach question |
|---|---|---|
| `gemini-2.5-flash-lite` (paid tier) | $0.10 / $0.40 | about $0.0008 |
| `deepseek-flash`, off-peak / peak | $0.15 / $0.60, double at peak | about $0.0011 / $0.0023 |
| `gemini-3.1-flash-lite` (paid tier) | $0.25 / $1.50 | about $0.0021 |

- **With the 500-a-day limit:** 500 × 30 × about $0.002 ≈ **$30 a month at most**. After the limit, the app's
  own coach answers for free.
- **Without a limit at 50,000 users:** about 55,000 requests a day beyond the free keys ≈ 36,000 questions a day ≈
  **$850–1,300 a month**, depending on the model.
- **Cheapest way to grow:** turn on billing for the Gemini key and put a cheap model first (`GEMINI_MODEL` =
  `gemini-2.5-flash-lite`). Paid-tier requests are also **not** used by Google to improve its products, which is
  better for privacy.

### Supabase
- **Free plan**: 500,000 function calls a month, a 500 MB database, 5 GB of downloads, 50,000 monthly users. The
  project is **paused after one week without use**, so use it only for testing.
- **Pro plan, $25 a month**: 2 million function calls (then $2 per million), an 8 GB database (then $0.125 per GB),
  250 GB of downloads (then $0.09 per GB), 100,000 monthly users, and compute credit for the smallest server.
- Calros at 10,000 users ≈ 400,000 function calls and about 0.9 GB of new chat messages a month. That fits easily, and
  after about 8 months the extra storage is a few cents. At 50,000 users ≈ 2 million calls (+$0–4) and about 4 GB of
  chats a month (+$5 a month after a year).
- Chats are the only thing that grows: each person keeps at most 200 chats, and daily totals are kept for 60 days.

### Website and email
- **Render** (the website that hosts the privacy, terms and delete-account pages): Starter plan, $7 a month (always on).
- **Email**: the Monday summary goes from Gmail, which allows about 500 emails a day, so the server sends at most 400
  a week. Above roughly 400 accounts with the email on, move to an email service (many include a few thousand free
  emails a month, then about $20 a month).

### Google Play
- Developer account: $25 once.
- Google keeps **15%** of subscription payments made through Google Play.

## Ways to keep the bill down
1. Add more free AI keys (section 2 of `DEPLOY.md`). Each one adds free capacity.
2. Keep `PAID_AI_DAILY_LIMIT` low (500) until revenue covers more, and set a monthly spending cap in each paid
   provider's console.
3. Watch daily use with the SQL in `DEPLOY.md`, section 7.

## Sources
- Supabase pricing: https://supabase.com/pricing
- Gemini API pricing: https://ai.google.dev/gemini-api/docs/pricing
- DeepSeek pricing: https://api-docs.deepseek.com/quick_start/pricing
