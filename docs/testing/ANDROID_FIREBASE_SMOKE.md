# GAINLOG Android WebView Firebase Smoke-Test Checklist

> **Scope Note**: The CI `android-build` job (`./gradlew assembleDebug`) validates native Android compilation and Capacitor packaging only. It does **not** launch the APK, attach a WebView, or verify Firebase Auth redirects, Firestore sync, or local storage behavior at runtime.

---

## Pre-Test Safety Requirements

- Use a **dedicated non-production test Firebase project** with Google Sign-In enabled and SHA-1/SHA-256 fingerprints registered for the debug/test build.
- **Never** configure a shipping or release APK (`assembleRelease` / `bundleRelease`) to target local emulator hosts (`127.0.0.1` / `localhost` / `10.0.2.2`), and **never** embed test credentials or `e2eEntry` test harnesses in Android Web assets (`dist/`).
- Target device: Physical Android device via ADB or Android Emulator with Google Play Services.

---

## Manual Smoke-Test Checklist

- [ ] **1. Fresh Install & First Launch**
  - Install clean APK on device/emulator (clear app data if reinstalling).
  - Verify app boots past native SplashScreen into Dashboard with default 8-day routines initialized and StatusBar styling applied cleanly.

- [ ] **2. Android WebView Google Sign-In Boundary Notice**
  - Navigate to **Manage -> Cloud Account**.
  - Verify the inline `Android Sign-In Notice` informs users that embedded WebView sessions block Google OAuth unless a native Google Sign-In plugin is bundled, and tapping **Sync with Google** produces a clean `role="alert"` error message without launching a failing `403 disallowed_useragent` redirect or crashing.

- [ ] **3. Local-First Continuity & Redirect Return State**
  - Prior to and after attempting sign-in on Android (or after completing OAuth in a supported web browser / native OAuth build), confirm local logs, body-weight entries, and custom routines remain completely intact and unaffected.

- [ ] **4. Close & Relaunch App (Auth Persistence)**
  - Swipe the app closed from Android Recents (not force-stop) and relaunch.
  - Verify Firebase Auth session persists (`browserLocalPersistence` / WebView storage) and user remains signed in cleanly.

- [ ] **5. Complete a Workout & Verify Cloud Sync**
  - Start today's scheduled protocol, log completed sets, and press **Finish**.
  - Verify the session summary displays, Dashboard updates to `COMPLETED TODAY`, and `/users/{uid}/logs/{logId}` + updated `cycleStart` appear in the test Firebase project's Firestore console.

- [ ] **6. Background Mid-Session & Verify Draft Survival**
  - Start a new session, enter weight/reps on a set, mark one set done, then press Home / switch apps to background Android WebView for at least 10 seconds.
  - Return to GAINLOG and verify the active session sets and elapsed timer remain intact in `gl_active_session`.

- [ ] **7. Account Switching & Data Isolation**
  - Sign out via **Manage -> Sign Out**, then sign in with a second Google test account (Account B).
  - Verify Account A's logs, body weight entries, and IndexedDB restore checkpoints are completely absent from Account B's UI and Firestore paths; switch back to Account A and confirm Account A's cloud data restores.

- [ ] **8. Offline Session Logging & Reconnection**
  - Enable Airplane Mode on Android.
  - Complete a workout or log body weight; verify local persistence succeeds immediately without blocking UI and sync status indicates offline/failed cloud write.
  - Disable Airplane Mode and trigger reconnection / **Retry Sync**; verify offline records flush to Firestore cleanly.

- [ ] **9. Backup Restore & Recovery**
  - Create a manual savepoint in **Manage -> Data & Maintenance**, modify state, then restore that savepoint.
  - Verify local state reverts immediately, IndexedDB savepoints survive app restarts, and cloud state reconciles (or recovers via **Retry Cloud Sync** banner if interrupted offline).

- [ ] **10. Force-Stop & Relaunch Consistency**
  - Open Android App Info -> **Force stop**, then relaunch GAINLOG.
  - Verify Auth session, canonical `gl_database_snapshot`, IndexedDB savepoints, and any active session draft load without corruption or duplicate session logs.

---

## Android App Links Verification (`http` / `https` `gainlog.app` & `com.gainlog.app://`)

`android/app/src/main/AndroidManifest.xml` declares `<intent-filter android:autoVerify="true">` for both `http` and `https` schemes with `android:host="gainlog.app"`, alongside a separate custom-scheme `<intent-filter>` for `com.gainlog.app://`.

### 1. Hosted Digital Asset Links & Signing Fingerprints (Release Gate)

- Verify `https://gainlog.app/.well-known/assetlinks.json` is publicly reachable over HTTPS (`HTTP 200`, `Content-Type: application/json`, no redirect on `.well-known/assetlinks.json`).
- Obtain the exact SHA-256 certificate fingerprints from your real signing keys (**never** fabricate or reuse placeholder hashes):
  - Upload keystore: `keytool -list -v -keystore <release-keystore.jks> -alias <alias>`
  - Google Play App Signing key: Google Play Console -> **Setup -> App signing -> App signing key certificate (SHA-256)**.
- Confirm `assetlinks.json` contains `package_name: "com.gainlog.app"` and every active release + Play App Signing SHA-256 fingerprint under `sha256_cert_fingerprints`.

### 2. Reproducible Device / Emulator Verification (`adb`)

1. Inspect Android App Links verification state after installing a signed release or test build:
   ```bash
   adb shell pm get-app-links com.gainlog.app
   adb shell pm verify-app-links --re-verify com.gainlog.app
   ```
   Confirm `gainlog.app` transitions from `legacy_failure` / `undefined` to `verified` once DNS + `assetlinks.json` + matching APK signing key are live.
2. **Cold-start routing verification** (force-stop app first, then launch via `https`, `http`, and custom scheme):
   ```bash
   adb shell am force-stop com.gainlog.app
   adb shell am start -W -a android.intent.action.VIEW -d "https://gainlog.app/history?date=2026-10-12&logId=log_42" com.gainlog.app
   adb shell am force-stop com.gainlog.app
   adb shell am start -W -a android.intent.action.VIEW -d "http://gainlog.app/analytics?section=frequency" com.gainlog.app
   ```
3. **Warm-resume routing verification** (leave GAINLOG backgrounded without force-stop, then fire a different link):
   ```bash
   adb shell am start -W -a android.intent.action.VIEW -d "https://gainlog.app/session/push_a"
   ```
   Confirm `CapApp.addListener('appUrlOpen')` updates the active tab/session inside the running `singleTask` `MainActivity` without spawning duplicate activity instances.

---

## Sign-Off Record

| Build / Version | Device / Android API | Test Firebase Project | Tester | Date | Result |
|---|---|---|---|---|---|
| *(fill on execution)* | *(e.g., Pixel 7 API 34)* | *(dedicated test project ID)* | | | `NOT YET PERFORMED` |
