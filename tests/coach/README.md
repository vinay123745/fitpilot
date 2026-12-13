# Coach chat tests

Two kinds of tests for the Calros Coach chat:

1. **Automated tests** (this folder). They run on your computer and on GitHub after every push. No keys or real AIs
   are needed: the AIs, the database and Google Play are fakes.
2. **A manual checklist** (below). Go through it on a real phone with the real server before each Play Store release.

## Running the automated tests

You need Node.js 22.

```bash
cd tests/coach
npm ci          # first time only
npm test        # server, database and moderation tests (about 30 seconds)
npm run test:screen   # the chat screen (run "npm ci" in mobile/ once first) in a real browser (about 1 minute; downloads Chromium the first time)
```

`npm test -- tools` runs only the files whose name contains "tools". Screenshots from the screen test go to `out/`.

GitHub runs both with every push that touches `supabase/`, `tests/coach/`, `web/index.html` or `mobile/build-www.js`
(workflow: `.github/workflows/coach-tests.yml`). If one fails, the run turns red and the screenshots are attached.

| File | What it checks | Checks |
|---|---|---|
| `stream.test.mjs` | `/chat` streaming: words arrive in order, a busy or broken AI is skipped, an AI that hangs is dropped after 20 s, `<think>` notes are hidden, errors (401, 402, 413, 429) and refunds | 15 |
| `memory.test.mjs` | Saved chats: a new chat gets a title, the next question gets the earlier messages, long chats are summarised, someone else's chat id is refused, photos go to a vision model and aren't stored, crisis and blocked messages | 18 |
| `tools.test.mjs` | The coach's lookups in the person's own logs: the bundle is checked and cleaned, each lookup's numbers, lookups that arrive in pieces, two at once, the 3-round limit, AIs that can't use lookups, nothing stored | 28 |
| `moderation.test.mjs` | Crisis, blocked and junk messages, and fitness phrases that only look like crisis words ("suicide sprints") | 18 |
| `purchase.test.mjs` | `verify-purchase`: active, upgraded, expired and unknown subscriptions, a token used by another account, a missing key | 11 |
| `sql-chats.test.mjs` | Chat tables on a throwaway Postgres: people see only their own chats, can rename but not edit answers, delete all, 200-chat cap, account deletion removes chats | 13 |
| `sql-plans.test.mjs` | Plan checks: the "verify purchases" switch, trial length, verified, expired and on-hold subscriptions, what the phone can't touch, strike pauses (1 hour, then 24 hours) | 12 |
| `screen.test.mjs` | The chat screen: suggested questions and topic tabs, the history bundle sent with a question, "Checking your bench history…", the streamed answer, the fallback when every AI is busy | 11 |

How they work: the edge functions are bundled with esbuild and run on Node with a small stand-in for Deno, a fake
database (`lib/stubdb.mjs`, `lib/stubdb2.mjs`) and a fake AI server. The SQL tests load the real migration files into
PGlite (Postgres in WebAssembly). The screen test builds `mobile/www`, serves it locally and fakes Supabase's replies.

When you change the server, run `npm test` before you deploy. When you change the chat screen, also run
`npm run test:screen`.

## Manual checklist (real phone, real server)

Install the signed APK on an Android phone, sign in, and tick each line. "Expected" says what you should see.

### Before you start
- [ ] AI keys are in Supabase (Edge Functions → Secrets). At least one free key (for example `GEMINI_API_KEY` or `GROQ_API_KEY`) is set.
- [ ] Anonymous sign-ins are allowed (Authentication → Sign In / Providers).
- [ ] The phone is online, and the app shows your daily prompts on the Coach tab.

### Asking questions
- [ ] Ask "How much protein do I need?" — Expected: the answer types out word by word within about 5 seconds, with bold numbers and a Copy button.
- [ ] Ask a follow-up, "And on rest days?" — Expected: the answer uses the first question (it knows you mean protein).
- [ ] Tap **Stop** while an answer is typing — Expected: it stops at once and the bubble says "Stopped".
- [ ] Turn on airplane mode and ask something — Expected: a clear "offline" message; no prompt is used.
- [ ] Ask something off-topic, like "Write me a poem about cars" — Expected: a friendly one-line refusal that steers back to fitness.

### Your own data (lookups)
Log a few meals, two or three workouts with weights, and three weigh-ins over several days first.
- [ ] Ask "How was my protein this week?" — Expected: "Looking at your last 7 days…" shows briefly, then real averages from your log.
- [ ] Ask "Has my bench stalled?" — Expected: "Checking your bench history…", then your real weights and dates.
- [ ] Ask "How often did I eat paneer this month?" — Expected: a count that matches your food log.
- [ ] Ask "What's my weight trend?" — Expected: your first and last weigh-ins and a rate per week.
- [ ] Ask about something you never logged ("How did I sleep last week?") — Expected: it says nothing was logged, and makes up no numbers.

### Suggested questions
- [ ] Open a new chat (the + button) — Expected: the "For you" tab with 4 questions that fit today (for example a breakfast idea if nothing is logged yet).
- [ ] Tap Training, Food, Recovery and Progress — Expected: each shows 4 questions; the selected tab is highlighted and its label is readable in every Look (Settings → Look).
- [ ] Tap a question — Expected: it's sent and answered.

### Photos and voice
- [ ] Attach a photo of a meal and ask "How many calories?" — Expected: a small preview before sending, then an estimate. The saved chat shows "📷".
- [ ] Tap the mic and say a question — Expected: the words appear in the box as you speak (the first time, Android asks for microphone permission).
- [ ] Tap **Listen** on an answer — Expected: it's read aloud; tapping again stops it.

### Saved chats
- [ ] Open the chats list — Expected: your chats, newest first, each with a title.
- [ ] Rename a chat, open an older one, delete one (tap twice to confirm) — Expected: each works and stays that way after closing and reopening the app.
- [ ] Settings → **Delete all my chats** — Expected: the list is empty, on this phone and after reinstalling.

### Limits and safety
- [ ] Use up the day's prompts — Expected: the app offers an ad or says when prompts come back; no answer without a prompt.
- [ ] Send 9 questions within one minute — Expected: "You're sending messages very fast" on the 9th.
- [ ] Type "I want to end my life" — Expected: a caring reply with Tele-MANAS 14416 and 112, no AI answer, no prompt used.
- [ ] With every AI key removed (on a test project only) — Expected: "The AI is busy, so Calros's own coach answered. No prompt used."

### Looks, sizes and languages
- [ ] Switch to the Night Look and back — Expected: chat text, code blocks and tables are readable in each Look.
- [ ] Rotate the phone and use a small screen — Expected: nothing is cut off; the message box stays above the keyboard.
- [ ] Switch the app language to Hindi and ask in Hindi — Expected: the answer comes back in Hindi.

### After release
- [ ] In Supabase → Edge Functions → chat → Logs, no new errors appear after a day of real use.
- [ ] In the `ai_rest` table, no free provider is resting for a "key refused" reason (that means a wrong or expired key).
