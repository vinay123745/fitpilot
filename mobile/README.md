# FitPilot for Android

The whole app runs on the phone (Capacitor): food logging from the built-in food tables, plans, workouts with photos,
trackers, quiz, notebook and the coach, all answered by FitPilot's own engine (Python, bundled with Pyodide). No website
or server is needed. Photo logging and the AI service are left out. Pro is sold through Google Play Billing
(cordova-plugin-purchase, subscriptions `pro_monthly` and `pro_yearly`), checked on the phone.

- Package `com.fitpilotcoach.app` · target Android 16 (API 36) · min Android 7 (API 24)
- `npm ci && npm run sync` copies `../web/index.html` (set to native mode), the exercise photos and Pyodide into the app.
- Build: GitHub → Actions → **Android build**, or Android Studio: open `mobile/android`, Build → Generate Signed App Bundle.
- Sign: `jarsigner -keystore fitpilot-upload.keystore -signedjar FitPilot.aab FitPilot-unsigned.aab fitpilot`
- New version: raise `versionCode` and `versionName` in `android/app/build.gradle`.
