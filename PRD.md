# PRD.md — Product Requirements Document for GAINLOG

> **Target Repository**: [Shahriar-Zaman/gainlog](https://github.com/shahriarzz/Shahriar-Zaman)  
> **Status**: Active Product Contract  
> **Audience**: Product Engineers, AI Assistants, and Maintainers  
> **Authority**: Defines user needs, feature specifications, workout protocols, and non-goals.

---

## 1. Executive Summary & Product Philosophy

GAINLOG is a local-first, distraction-free strength training log designed for serious lifters seeking consistent progressive overload.

### Guiding Principles
1. **Local-First Speed & Privacy**: Every feature works completely offline without network lag or mandatory login. User data belongs entirely to the lifter and lives in local storage by default.
2. **Zero-Fluff Discipline**: No algorithmic social feeds, no public leaderboards, no pushy notification spam, and no paywalls. The UI is built for fast logging during heavy training sessions.
3. **Evidence-Based Progressive Overload**: Tracks estimated 1-Rep Max (e1RM), total volume, set-by-set performance, and personal records with mathematical precision.
4. **Structured Periodization**: Centers on an 8-day undulating training split that accounts for recovery days naturally.

---

## 2. Target Personas & User Journeys

### Primary Persona: The Dedicated Strength Athlete
- **Profile**: Intermediate-to-advanced lifters, powerlifters, or hypertrophy-focused athletes training 4–6 days per week.
- **Pain Points with Existing Apps**: Cluttered social feeds, aggressive subscription modals, complex logging flows that slow down rest periods, and apps that fail without an internet connection.
- **Core Goal**: Rapidly record completed weights and reps, see previous benchmarks instantly, track rest timers, and monitor objective strength progression over 30-day windows.

### Primary User Journeys

```
┌────────────────────────────────────────────────────────────────────────┐
│ 1. Starting a Workout                                                  │
│    Open app ──► View today's scheduled cycle workout on Dashboard      │
│             ──► Tap "Start Workout" ──► Pre-populated Session View    │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 2. Executing Sets & Rest                                               │
│    Enter Weight & Reps ──► Check "Done" ──► Rest timer starts with     │
│    audio/haptic cue ──► Live PR banner if previous best exceeded       │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 3. Completing the Workout                                              │
│    Tap "Finish Workout" ──► Synchronous snapshot verification          │
│    ──► Completion Summary shows volume, total sets, and PR events      │
│    ──► Cycle anchor advances ──► Optional Firestore cloud sync         │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 4. Analyzing Progress & Review                                         │
│    Review History drill-down ──► Check 28-day adherence & 30-day       │
│    Performance Score in Analytics ──► Export JSON vault in Manage      │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Core Feature Specifications

GAINLOG is navigated via a fixed bottom navigation bar (and desktop header) featuring **4 primary navigation views** (`src/components/Layout.tsx`):

```
┌────────────────────────────────────────────────────────────────────────┐
│                        GAINLOG Primary Navigation                      │
├───────────────────┬───────────────────┬───────────────────┬────────────┤
│  Dashboard (Dash) │      History      │     Analytics     │   Manage   │
└───────────────────┴───────────────────┴───────────────────┴────────────┘
```

*Note on Special Views*:
- **Active Workout Session (`SessionView`)**: A dedicated full-screen workflow view. It is **not** a primary tab on the navigation bar. It is entered when a lifter starts or resumes a workout, and exited upon completion or explicit abandonment.
- **Calendar**: Embedded directly within the Dashboard view (`src/components/Calendar.tsx`), not a standalone navigation tab.

### 3.1 Dashboard (`src/components/Dashboard.tsx`)
- **Today's Scheduled Session**: Identifies the expected workout according to the 8-day cycle and current date.
- **Cycle Status Indicator**: Displays active cycle day (e.g. "Day 1 of 8: Push A" or "Day 4 of 8: Recovery").
- **Quick Action**: Single-tap button ("Start Workout") to launch today's routine into the Session view, or "Resume Active Workout" banner if a draft session is already in-flight.
- **Training Frequency & Streak**: High-level indicator of active consecutive adherence across workouts and rest days.
- **Recent Milestones**: High-level recap of recent volume and newly established PRs.
- **Integrated Calendar Section**: Embedded monthly calendar component (`<Calendar />`) visualizing completed workouts, rest days, and cycle day mapping with date selection filtering.

### 3.2 Active Session Workflow (`src/components/SessionView.tsx`)
- **Workflow Role**: A dedicated execution view entered exclusively from the Dashboard (or routine selection).
- **Entry Points**:
  - Tapping "Start Workout" on today's scheduled workout card or a bonus routine.
  - Tapping the "Resume Active Workout" card on the Dashboard when an in-flight draft is detected.
- **Exit & Abandonment Points**:
  - **Completion**: Tapping "Finish Workout" validates parameters, sanitizes the log, commits the local snapshot, advances the cycle anchor (if completing a core routine), clears the active draft, presents the Post-Workout Summary, and returns to the Dashboard.
  - **Cancellation**: Tapping "Cancel Workout" presents a confirmation prompt. If confirmed, `clearActiveSession()` purges the draft and navigates back to Dashboard.
  - **Tab Switching / Hardware Back**: Attempting to switch tabs or pressing the Android hardware back button triggers a confirmation dialog ("Abandon Active Session?"). The user can choose to abort (clearing draft and navigating away) or stay in the session.
- **In-Flight Draft Persistence**: Live workout progress is persisted to `gl_active_session` (`ActiveSession`). Navigating away or browser restarts preserve uncommitted sets and elapsed duration.
- **Exercise List & Set Check-Off**:
  - Displays planned exercise prescriptions (sets count, target rep range, rest interval, notes).
  - Weight and rep input fields store user-entered values.
  - Tapping the "Done" checkmark marks the set complete (`done: true`) and triggers the rest countdown timer.
- **Integrated Rest Timer**: Countdown timer with presets (60s, 90s, 120s, 180s), Web Audio synthesized chimes, and native haptic feedback (`@capacitor/haptics`).
- **Real-Time PR Detection**: Compares completed sets against pre-session canonical history, alerting the lifter to new weight and e1RM records.

### 3.3 History (`src/components/HistoryView.tsx`, `src/components/history/HistoryExercisesView.tsx`)
- **Dual Internal Views (`Sessions | Exercises`)**: Segmented control below the header splits History between the `Sessions` logbook (default) and the searchable `Exercises` browser/progression drilldown, preserving independent search, filters, sorting, and chart selections across tab switches via `HistoryTabState` and deep links (`?view=sessions|exercises`).
- **Sessions View (`Monthly Training Analytics` + Collapsed Session Archive)**: Monthly analytics sits collapsed by default above the archive (`latest-month-preview`), excluding future dates and incomplete sessions while attributing unresolved routines explicitly (`Unresolved / Custom`). The session archive displays a canonical lifetime summary (`totalSessions`, `lastSessionDate`, `totalVolume`), shows the 2 newest sessions by default with a `View All (N)` toggle (showing all matches automatically when searching), labels incomplete logs `PARTIAL` with partial/recorded volume wording, and expands to session-only set details (including exercises with 0 completed sets, distinguishing `Completed` vs `Unfinished` sets) plus inline session editing/deletion.
- **Exercises View & Progression Detail**: Searchable, AND-filterable (`Muscle Group`, historical `Workout Type`, distinct `90d Frequency`), deterministically sortable (`Recently Trained`, `Most Trained`, `A–Z`) list of trained exercises. Selecting an exercise opens a detail page with canonical lifetime records (clean rep-achievement framing for bodyweight/assisted movements without fabricated Epley e1RM or kg volume), lazy `HistoryProgressionChart` (`30D`/`90D`/`ALL`, weighted and bodyweight/assisted metrics), and a newest-first all-time session timeline jumping directly into that exact session in `Sessions`.
- **Exercise Identity Resolution & PR Attribution**: Resolves exercise IDs via `src/utils/exerciseResolver.ts` (`Deleted or Custom Exercise` fallback without crashing) and attributes session PRs strictly by `PREvent.logId` (falling back by date only when a date has a single completed session).

### 3.4 Analytics & Intelligence (`src/components/AnalyticsView.tsx`)
- **28-Day Training Frequency**: Visualizes workout density across rolling 4-week periods.
- **Protocol Adherence**: Calculates percentage compliance with scheduled workouts vs missed days.
- **Active Streak**: Tracks continuous days of adherence, treating canonical recovery days as valid streak continuation.
- **Progressive Overload Trends**: Graphs estimated 1-Rep Max (e1RM) progression per exercise across time.
- **Performance Score**:
  - Multi-factor score evaluating volume, intensity, frequency, and progressive overload over a rolling 30-day window compared to the preceding 30-day baseline.
  - Strict semantic handling: Displays `available: false` ("Data unavailable") when training history is insufficient, never falsely rendering score `0`.
- **Muscle Balance & Recovery Analytics (`src/components/MuscleBalanceRecovery.tsx`)**:
  - **15-Group Anatomical Distribution**: Calculates fine-grained muscle stimulus across 15 distinct muscle groups (`chest`, `front_delts`, `side_delts`, `rear_delts`, `lats`, `upper_back`, `lower_back`, `biceps`, `triceps`, `forearms`, `quads`, `hamstrings`, `glutes`, `calves`, `core`) using a three-tier Weighted Set Equivalents (WSE) model: Primary (1.0), Strong Secondary (0.5), and Moderate Secondary (0.25 WSE). Minor/stabilizer muscles are assigned 0.0 WSE and excluded.
  - **Fingerprint-Guarded Curated Matching**: Built-in exercises (e1–e41) match curated profiles only when both ID and target fingerprint match. Modified targets fall back to conservative target-text inference.
  - **Transparent Attribution Coverage**: Reports `(curated + inferred) / eligible completed sets * 100` with explicit breakdowns of curated, inferred, and unclassified counts. Each eligible set contributes to the denominator exactly once.
  - **View All Expansion**: Defaults to top 6 muscle groups by WSE; expands to all 15 anatomical groups including zero-exposure groups to clearly expose unaddressed areas without conflating them with unclassified exercises.
  - **14-Day Residual Stimulus Workload Model**: Computes exponentially decayed residual fatigue ($R_m = \sum_{d=0}^{13} \text{dailyWSE}_{m,d} \cdot 2^{-d / 2}$) consolidated per date over trailing 14 calendar dates. Plainly labeled as a recency-weighted workload heuristic, not measured physiological recovery.
  - **Exposure Scope Separation**: Lifetime last exposure is preserved separately from the trailing 14-day window. Unaddressed muscles in the 14-day window show "No recent history" without implying the muscle has never been trained.

### 3.5 Manage & Vault (`src/components/ManageView.tsx`)
- **Custom Exercise Library**: Search, add, edit, or delete custom exercise definitions with target muscle and equipment fields.
- **Workout Routine Editor**: Customize sets, exercises, target reps, and rest timers for the 8 cycle workouts or create bonus routines.
- **Cycle Editor**: Modify the anchor date (`appState.cycleStart`) to re-sync the training schedule.
- **Data Vault**:
  - **Export JSON**: Download a complete, uncompressed backup of all exercise definitions, workouts, logs, and settings (`FitnessDatabase`).
  - **Import JSON**: Validate and restore data from an existing backup with two-phase staging safety.
  - **Reset to Defaults**: Clear all records and restore initial canonical data.
- **Cloud Account**: Firebase Auth sign-in/sign-out to sync data across devices.

---

## 4. The 8-Day Undulating Split Protocol

GAINLOG implements an evidence-based 8-day training cycle:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        The 8-Day Undulating Split                      │
├───────┬────────────┬───────────────────────────────────────────────────┤
│ Day 1 │ Push A     │ Chest, Front Delts, Triceps (Strength emphasis)   │
│ Day 2 │ Pull A     │ Lats, Upper Back, Biceps (Strength emphasis)      │
│ Day 3 │ Hybrid A   │ Quads, Hamstrings, Shoulders, Core                │
│ Day 4 │ Recovery 1 │ Active Rest / Mobility (Natural Calendar Advance) │
│ Day 5 │ Push B     │ Chest, Delts, Triceps (Hypertrophy / Volume)      │
│ Day 6 │ Pull B     │ Back, Rear Delts, Biceps (Hypertrophy / Volume)   │
│ Day 7 │ Hybrid B   │ Lower Body, Posterior Chain, Arms                 │
│ Day 8 │ Recovery 2 │ Full Rest / Recovery (Natural Calendar Advance)   │
└───────┴────────────┴───────────────────────────────────────────────────┘
```

### Protocol Advancement Rules
1. **Missed Core Workout Carry-Forward**: If a scheduled core training day is missed (no completed core workout logged), that incomplete core workout carries forward and reappears on the following calendar day rather than being skipped. Historical missed dates remain intact.
2. **Natural Rest Day Advancement**: Recovery days (Day 4 and Day 8) are naturally scheduled recovery phases that advance automatically with calendar days. The athlete does not need to record a dummy log to progress through rest days.
3. **Out-of-Order Core Progression Without Rewriting History**: If an athlete completes a different core workout (e.g. Day 5 Push B instead of the carried-forward or expected core workout), `buildCycleScheduleResolver()` automatically schedules `(completedCycleDay % 8) + 1` on the next day while keeping an already valid `appState.cycleStart` unchanged so historical Adherence, Scheduled Streak, and past calendar assignments stay accurate. An uninitialized or invalid `cycleStart` is anchored once on first completion via `getAdjustedCycleStart()`.
4. **Bonus / Custom & Incomplete Sessions Isolation**: Workouts designated as non-core (`isCore: false`) and incomplete sessions (`complete: false`) can be logged without advancing, delaying, or disturbing the 8-day cycle anchor.

---

## 5. Personal Record (PR) Rules

1. **Pre-Session Baseline Comparison**: PRs achieved during a session are evaluated exclusively against the pre-session canonical index. Completing multiple sets within the same session does not create a chain of self-referential PRs.
2. **Dual-PR Consolidation (One-Visible-Event Rule)**: If a single set breaks both the absolute **Weight PR** and the calculated **e1RM PR**, the UI consolidates these into **exactly one visible PR event** per exercise in the session summary.
3. **Completed Sets Filter**: Only sets marked with `done: true` within completed sessions (`complete: true`) enter volume and PR indexing.

---

## 6. Explicit Non-Goals & Prohibitions

To preserve user focus and application stability, the following are strictly out-of-scope:
- **No Social Networking**: No follower feeds, user profiles, comments, or shared workout timelines.
- **No Monetization / Subscriptions**: No paywalled analytics, locked routine slots, or premium tiers.
- **No AI Chatbots / Conversational Interfaces**: No conversational assistants or LLM chat windows embedded in the app.
- **No Third-Party Analytics Tracking**: Zero Google Analytics, Facebook Pixel, or telemetry trackers.
