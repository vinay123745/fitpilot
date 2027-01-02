# Calros coach chat: what's built

*2 January 2027, app 1.0.66.* This page goes through the coach chat plan step by step and says what is built, what is partly built and what is not built yet. Calros is an online-only app: with no internet, the coach shows a no-internet message. What happens when the AI is busy is in [CALROS-CORE.md](CALROS-CORE.md).

✅ built · 🟡 partly built · ⏸ not yet

## 1. Chat screen

- ✅ Replies stream in word by word, with typing dots, markdown (bold, lists, tables), Copy, a thumbs-up/down button on each reply and a Listen button that reads the reply aloud.
- ✅ **New:** Share on every reply, Again (write the last answer again), and "Full AI later" on answers Calros Core gave while the AI was busy.
- ✅ Typing, speaking (Hindi and English speech-to-text) and photos: food, a gym machine, progress photos or a nutrition label.
- ⏸ Sending a PDF blood report or diet chart as a file. Today you can send a screenshot of it as a photo.
- ✅ **New:** quick chips under the message box: Plan today's workout, What should I eat now?, Why am I not losing weight?, Fix my form, Motivate me. Suggested questions by topic also appear when a chat is empty.
- 🟡 Rich reply cards: answers can cite their sources. Workout, meal, macro-ring and chart cards with Start or Log buttons aren't built yet.
- ✅ Saved chats: new chat, rename, delete, delete all. **New:** search and pinned chats.
- ✅ **New:** the "Calros Core" badge on replies from Calros's own engine (used when the AI is busy).
- ✅ **New:** voice mode. Tap the speaker button by the message box: you talk, the question sends when you stop, the answer is read aloud, then the coach listens again.

## 2. Chat backend

- ✅ Replies stream from Supabase's `chat` Edge Function, which does the job of the `/chat` endpoint in the plan: streamed replies, chats and messages stored with row-level security, the AI tier used, and feedback on each reply.
- ✅ The Calros Core router runs on every request: saved answers, then the free AI chain, then paid backups, then Calros Core on the phone.
- ✅ Daily prompt limits by plan. The soft quota note appears near the end of the day's prompts; when they run out, Calros Core keeps answering without limit.

## 3. Intent and routing

- 🟡 Calros Core has its own intent classifier, trained on English and Hinglish examples, plus rules, and it picks out foods, quantities ("2 roti, 1 katori dal"), exercises and body parts. A fine-tuned multilingual model (DistilBERT or MiniLM) needs a labelled set of real chats, which doesn't exist yet.
- 🟡 When the engine isn't sure, the question goes to the AI, or the engine suggests a clearer way to ask. It doesn't ask a follow-up question yet.

## 4. Personal context and memory

- ✅ Each question sends the person's context, with their yes: profile, targets, today's log, plan, recent lifts, sleep, check-ins and 120 days of history that the coach can look things up in.
- ✅ **New: Coach memory.** When you tell the coach something like "I'm vegetarian", "knee pain on squats", "allergic to peanuts" or "I train at home", it asks "Remember this?". Saved items sit in Settings → Coach, where you can add or delete them. They're kept on the phone and sent with personal answers.
- ✅ **New: coach tone** in Settings → Coach: Friendly, Strict or Funny.
- 🟡 Long chats: the server sends the AI only the most recent messages. A running summary of the whole chat isn't built yet.

## 5. Knowledge (RAG)

- ✅ A server knowledge base (`kb-ingest`) with trusted sources. Answers cite their source ("1 source: Physical activity for adults, CDC").
- ✅ Calros Core's 104-topic knowledge base, the food table and the exercise library with form cues.
- ⏸ Vector search (pgvector), mixing keyword and meaning search, and a nightly job that adds new articles.

## 6. Answer engine

- ✅ General questions (study, work, life, tech) are answered by the AI in the coach's tone. Calros Core says when it can't check live information.
- ✅ Calories, macros, BMR and TDEE, 1RM, progression, deload and plateaus come from Calros's own formulas.
- ✅ The coach can look up the person's days, foods, workouts, lift history and weight.
- ⏸ Tools that change data (log a meal, create a workout, set a reminder, each asking "Save this?"), and checking that the numbers in an AI reply match the formulas.

## 7. Deep learning models

- ✅ MediaPipe Pose runs on the phone for Form Check: rep counting and form cues.
- ✅ Plateau and readiness scores, and "For you" recommendations retrained by `rec-train`.
- 🟡 Adherence: the chance of hitting each daily goal. Check-ins before someone drops off aren't built yet.
- ⏸ A food-photo model trained on Indian dishes needs a large set of labelled photos. Photos are read by the AI today.

## 8. Big data and the learning loop

- ✅ Feedback events (thumbs, copies, sources opened, suggestions tapped or skipped) go to Supabase in batches, only from people who said yes.
- ✅ An evaluation set for the coach's answers (`_shared/evals.ts`) and A/B variants of replies.
- ⏸ A streaming pipeline (Kafka or Redis), a data warehouse, a feature store, a weekly 500-question evaluation and a cost dashboard. None are needed at launch size; Supabase tables cover it for now.

## 9. Safety and trust

- ✅ Moderation before any AI is asked: crisis messages get help lines, and abusive or sexual content about minors is blocked.
- ✅ Safety rules in the coach prompt and in Calros Core: no diagnosis, no drug doses, a calorie floor, age-safe answers for under-18s.
- ✅ **New:** the safety check runs on every answer, whichever AI or engine wrote it. Red-flag questions always end with a "see a doctor" line, and urgent symptoms include 112.
- ✅ **New:** the chat's notice now reads: "Calros coach is an AI and gives general fitness guidance, not medical advice… In an emergency in India, call 112."
- ✅ Health data goes to the AI only with personal answers on. Delete chats, Delete all chats, and delete-account and data pages all exist.

## 10. Personality

- ✅ The coach is "Calros": friendly, direct and Indian-context (home food, budget, gym culture). **New:** tone choice of Friendly, Strict or Funny.
- ✅ Short answers by default and detailed on request. It says it's an AI coach.

## 11. When the AI limits run out

- ✅ While online, the same chat keeps working through Calros Core, with its badge (1.0.64). With no internet, the coach shows a no-internet message: Calros is online-only.
- ✅ **New:** "Full AI later" saves a question that Calros Core answered while the AI was busy. The next time the coach opens with the AI available, a card at the top offers "Ask now". A push notification for this isn't built yet.

## 12. Tests

- ✅ `tests/coach/screen.test.mjs` runs in a phone-sized browser and checks:
  - the busy fallback and the Calros Core badge;
  - the quick chips;
  - Share and Again on the last reply;
  - "Full AI later" and its card;
  - the "Remember this?" ask and saving it;
  - Settings → Coach, with the saved memory and the tone choice.
- ✅ `npm test` (245 checks) and `server/tests/test_core_formulas.py`.
- ⏸ Maestro tests on a real low-end phone, and a red-team test set of unsafe questions.
