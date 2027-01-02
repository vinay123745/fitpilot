# Calros Core: the coach that keeps working when the AI limits run out

*2 January 2027, app 1.0.66. Calros is an online-only app: with no internet, the coach shows a no-internet message.* Calros Core is Calros's own engine: training and nutrition formulas, a small intent classifier, a knowledge base and answer templates. It needs no outside AI. This page explains how questions are routed, what each part does, and which parts of the Calros Core plan are built, partly built, or still to come.

## How a coach question is answered (the router)

| Tier | What answers | Where it runs | When it's used | Status |
|---|---|---|---|---|
| 0 | A saved answer to the same general question | Supabase `chat` function | Repeated general questions ("cached", no prompt used) | ✅ |
| 1 | **Calros Core on the phone**: the Python engine from `server/app/brain`, run in the app by Pyodide | Phone (online) | Every AI is busy or over its limits | ✅ New in 1.0.64 (before, a smaller JavaScript coach answered) |
| 2 | Calros Core on the server | Render server (`server/main.py`) | The website's requests | ✅ |
| 3 | A small open model on your own server (Llama, Qwen or Gemma, quantized) | Your own server | — | ⏸ Not built: it needs a paid server (about $20–60 a month for a GPU or large-CPU machine), and the launch plan is free hosting only. Your decision. |
| 4 | The cloud AI chain: 19 free providers, then paid backups | Supabase `chat` and `ai` functions | Open-ended questions | ✅ |

**Usage controls (✅ built):**
- Every request and token is counted per key (table `ai_usage`).
- Each free key stops at 90% of its limit (`AI_SAFE_SHARE`; set it to `0.8` for the 80% soft limit from the Calros Core plan).
- A key that errors, times out or returns 429 is rested (table `ai_rest`) and comes back by itself when its limit resets.
- Paid backups are capped at `PAID_AI_DAILY_LIMIT` a day.
- Each person gets a daily prompt allowance by plan: Premium 50, Premium Plus 100.

**What the person sees:** an answer from Calros Core shows a small **Calros Core** badge and "No prompt used", never an error. When the AI is down, only meal-photo reading stops; the person can type the meal instead.

## Training algorithms (no AI needed)

| Part | Status | Where |
|---|---|---|
| Plan generator from goal, level, days, equipment, time and injuries | ✅ | `server/app/brain/planner.py`, and the app's plan builder |
| Split builder (full body, upper/lower, push/pull/legs) with weekly volume per muscle | ✅ | `planner.py` |
| Progressive overload: double progression, RPE/RIR, percentages of estimated 1RM | ✅ | App: guided workout and advanced programs |
| **1RM estimate**: average of Epley and Brzycki; no estimate past 12 reps | ✅ Improved in 1.0.64 | `calc.e1rm_avg` |
| Periodization: building blocks with a deload week; extra deload when fatigue rises | ✅ | App: advanced program, readiness |
| Undulating periodization | ⏸ Not yet | — |
| Exercise library: 876 movements with substitutes; swaps for pain or missing equipment | ✅ | `server/app/data/exercises.json`, `planner.swap` |
| **Heart-rate zones** (Karvonen, maximum heart rate by Tanaka) | ✅ New | `calc.hr_zones`; ask the coach "my heart rate zones" |
| **10% weekly load cap** | ✅ New (the function) | `calc.capped_increase`; not yet applied to step and cardio plans |
| Home and gym modes | ✅ | Setup, plan builder |
| **Time-crunch versions** (30 minutes: main lifts only; 20 minutes: supersets; 10 minutes: a circuit) | ✅ New, in the coach | `planner.crunch`; ask "I only have 20 minutes". Not yet a button on the workout screen. |

## Nutrition algorithms

| Part | Status | Where |
|---|---|---|
| BMR by Mifflin-St Jeor | ✅ | `calc.bmr`, app `computeTargets` |
| **BMR by Katch-McArdle when body fat is known** | ✅ New in the engine | `calc.bmr_best`; the setup form doesn't ask for body fat yet |
| Adaptive TDEE from the real weight trend and logged food | ✅ | App `adaptive()` |
| **Safe calorie floor** (1,200 women, 1,500 men, never below BMR) | ✅ Strengthened | `calc.kcal_floor`; the safety check also adds a warning to any answer that suggests less |
| Macros by goal, protein by body weight, water | ✅ | `calc.targets` |
| Meal plans from the food table: Indian foods first, veg, vegan, Jain and egg, budget plans | ✅ | `planner.meals`, app budget plan |
| Weight trend smoothing (exponential moving average) | ✅ | App weight trend, `calc.ema` |

## Machine learning

| Model | Status |
|---|---|
| Plateau detection: strength forecast and weight trend | ✅ |
| Chance of hitting today's goals (adherence) | ✅ Partly: predicted per day. Lighter plans when someone is likely to skip aren't automatic yet. |
| Personal recommender ("For you": ranks foods, exercises and times; retrained by `rec-train`) | ✅ |
| Readiness score from sleep, soreness, session effort and watch data | ✅ |
| Rep counter and form cues (MediaPipe Pose, on the phone) | ✅ In Form Check |
| Food photo recognition on the phone (TensorFlow Lite, Indian dishes) | ⏸ Not built: it needs thousands of labelled photos of Indian meals to train. Photos are read by the cloud AI today. |
| Models train only on consented data, with a rule-based fallback for every model | ✅ |

## On the phone

- ✅ Calros Core engine (Pyodide, about 15 MB) with the food table and exercise library, used while online when the AI is busy. Calros is online-only by decision: with no internet the coach shows "You're offline" instead of answering.
- ✅ MediaPipe Pose for Form Check.
- ⏸ A tiny on-device language model (a Gemma 2B-class model): not built. It would add 1.5–2 GB to the download and needs a high-end phone.

## Coach voice without an AI

- ✅ Answer templates filled with the person's numbers: plans, calories left, protein, 1RM, heart-rate zones, how-tos, food information.
- ✅ Check-ins, weekly summary, streak and milestone messages, and notifications.
- ✅ Knowledge base of 104 fitness and nutrition topics, found by meaning (TF-IDF search).
- ⏸ Growing to 300+ topics, and Hindi templates: not yet. Today the engine answers in English; the cloud AI answers in Hindi.

## Safety (every tier)

**Built:**
- Crisis messages get help lines (Tele-MANAS 14416), with no AI involved.
- Signs of an eating disorder get a caring reply and no calorie cuts.
- Chest pain, fainting or dizziness get "stop and see a doctor". Pain and injury get safe swaps and "see a physio". Medical conditions are referred to a doctor.
- Under-18s never get a calorie deficit.

**New in 1.0.64 (`coachSafety` in the app):** a check runs on every answer before it's kept, whichever AI or engine wrote it.
- Red-flag questions (heart, pregnancy, conditions, pain, very low eating, drug or supplement doses) always end with the right "see a doctor" line.
- An answer that suggests eating below the safe floor gets a warning.

## Cost and usage

- ✅ Per-person daily prompts by plan, a per-key budget at 90%, and a paid cap.
- ⏸ Alerts at 50%, 80% and 100% of the daily budget, and a dashboard of the share answered by Calros Core: not yet.

## Tests

- `server/tests/test_core_formulas.py` covers BMR (both formulas), the calorie floor, 1RM, heart-rate zones, the load cap, the weight trend, time-crunch workouts and the coach's routing.
- `tests/coach/screen.test.mjs` covers the "every AI busy" case: Calros Core answers with its badge, and no prompt is used.
- After changing `server/app/brain`, run `node tools/pack_engine.js`, so the website carries the new engine. The Android build packs it by itself.
