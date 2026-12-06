# FitPilot for Android (Google Play)

A Trusted Web Activity made with Google's Bubblewrap: the Play app opens https://fitpilotcoach.com/?source=play full screen,
with Google Play Billing (Digital Goods API) for Pro.

- Package: `com.fitpilotcoach.app` · target Android 16 (API 36) · min Android 7 (API 24)
- Build: GitHub → Actions → **Android build** → Run workflow (or push a change under `android/`). It makes
  `FitPilot-unsigned.aab` and an APK, kept on the `android-build` branch and as the run's artifact.
- Sign for upload (the key never goes on GitHub):
  `jarsigner -keystore fitpilot-upload.keystore -signedjar FitPilot-1.0.0.aab FitPilot-unsigned.aab fitpilot`
- New version: raise `versionCode` (and `versionName`) in `app/build.gradle` and `twa-manifest.json`, then build again.
