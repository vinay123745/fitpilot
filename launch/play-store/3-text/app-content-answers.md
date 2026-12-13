# App content answers (Play Console → Policy and programs → App content)

Fill in every section. These answers match what Calros.ai 1.0.38 does.

## Privacy policy
`https://calros-legal.onrender.com/privacy.html`
These pages are built from `site/` (`tools/build_legal_site.py`) and served free by the Render static site
`calros-legal`, which republishes them on every push. Open the address once before you submit to check it loads.

## App access
**All functionality is available without any special access.** Accounts are optional. New installs start with a free
Pro trial, so reviewers can open the paid screens; after it, paid features are bought through Google Play.

## Ads
**Yes, my app contains ads** (Google AdMob; paid plans have no ads).

## Content rating (IARC questionnaire)
- Email: your contact email. Category: **All other app types**.
- Violence, fear, sexuality, crude humour, language: **No** to all.
- Controlled substances (drugs, alcohol, tobacco): **No**.
- Gambling or simulated gambling: **No**.
- Do users interact or exchange content with each other? **No**. The AI coach is a chat with the app, not with other people.
- Does the app share the user's current physical location with other users? **No**.
- Can users buy digital goods? **Yes** (subscriptions).
- Does the app contain AI-generated content? **Yes**: the coach writes text answers. It has safety rules and blocks harmful requests.
- Unrestricted web browsing: **No**.
Expected rating: Everyone / PEGI 3 / IARC 3+ (the questionnaire works it out).

## Target audience and content
- Target age groups: **18 and over** only.
- Could the app unintentionally appeal to children? **No**.

## News app
**No.**

## Health apps
Tick: **Activity and fitness**, **Nutrition and weight management**, **Sleep management**.
Not a medical device; no medical claims. (The app shows "General guidance, not medical advice" in the coach.)
Health Connect: **not used**.

## Government apps / Financial features
**No** / **None of these**.

## Advertising ID
Does your app use an advertising ID? **Yes.** Purposes: **Advertising or marketing**, **Analytics**,
**Fraud prevention, security and compliance**. (Google AdMob uses it; it's never used for under-18s' personalised ads.)

## Account deletion
- Can users create an account? **Yes.**
- Delete-account link: `https://calros-legal.onrender.com/delete-account.html`
- In the app: Settings → Account → Delete account. It deletes everything on the server at once.
- Do you delete some data without deleting the account? **Yes**: chats (one chat, or Settings → Delete all my chats).

## Permissions (only if the Console asks)
- Microphone (`RECORD_AUDIO`): used only while the person taps the mic to speak a question. No declaration form is needed.
- Exact alarms (`SCHEDULE_EXACT_ALARM`): reminders the person sets. No declaration needed (only `USE_EXACT_ALARM` needs one).
- Foreground service: only Android's own WorkManager (used by the ads library). If asked, answer that the app has no foreground-service features of its own.

## Data safety
Copy the table below into the Data safety form.

- Does your app collect or share any of the required user data types? **Yes.**
- Is all of the user data collected by your app encrypted in transit? **Yes.**
- Do you provide a way for users to request that their data is deleted? **Yes.**

| Data type (Play's name) | Collected | Shared | Processed ephemerally? | Required or optional | Purposes |
|---|---|---|---|---|---|
| Personal info → Name | Yes | No | No | Optional | Account management |
| Personal info → Email address | Yes | No | No | Optional | Account management, Developer communications |
| Personal info → User IDs | Yes | No | No | Required | App functionality, Fraud prevention, security and compliance |
| Financial info → Purchase history | Yes | No | No | Optional | App functionality, Account management |
| Health and fitness → Health info | Yes | Yes | No | Optional | App functionality, Personalization, Developer communications |
| Health and fitness → Fitness info | Yes | Yes | No | Optional | App functionality, Personalization |
| Messages → Other in-app messages | Yes | Yes | No | Optional | App functionality |
| Photos and videos → Photos | Yes | Yes | **Yes** | Optional | App functionality |
| Audio → Voice or sound recordings | Yes | Yes | **Yes** | Optional | App functionality |
| Location → Approximate location | Yes | Yes | No | Required | Advertising or marketing, Fraud prevention, App functionality |
| App activity → App interactions | Yes | Yes | No | Required | Advertising or marketing, Analytics, Fraud prevention |
| App info and performance → Crash logs | Yes | Yes | No | Required | Analytics, Fraud prevention |
| App info and performance → Diagnostics | Yes | Yes | No | Required | Analytics, Fraud prevention |
| Device or other IDs | Yes | Yes | No | Required | Advertising or marketing, Analytics, Fraud prevention |

Why "Shared" is Yes for health, messages, photos and voice: questions go to AI providers, and some free AI tiers
(Google's free Gemini tier, for example) may use requests to improve their products. Voice is turned into text by the
phone's speech service (Google on most phones). The last five rows come from Google AdMob's own list for its
Mobile Ads SDK.
