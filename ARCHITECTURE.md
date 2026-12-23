# GAINLOG System Architecture & Architectural Contract

> **Document Status**: Active Architectural Contract  
> **Last Verified Date**: 2026-12-23  
> **Test Verification Evidence**: Verified locally after edits via TypeScript checks (`npm run lint`, `npm run typecheck:unused`), static design lint, Vitest (`npm test`), and Vite production build; Playwright Chromium visual E2E, Firebase emulator integration, and Android Gradle builds are `NOT PERFORMED` in this sandbox.  
> **Maintenance Rule**: Any authorized architectural change MUST update this document in the same commit.

---

## 1. Audit Summary of Architectural Claims

Before detailing the contracts, the following classification records the verification status of claims in this document against the current codebase:

| Claim Category | Prior Claim | Verified Reality in Implementation | Classification |
|---|---|---|---|
| **Indexing Performance** | "Runs in linear time O(N), executing in <40 ms for 5,000 logs" | In `buildFitnessIndex()`: input logs are sorted via O(N log N), sets are traversed in O(S), and exercise/PR lists are sorted in O(E log E). Unit tests in `src/test/performanceBenchmark.test.ts` verify asymptotic structure and correctness across 100 / 1,000 / 5,000 logs without wall-clock flakiness, while `src/benchmarks/fitnessPerformance.bench.ts` (`npm run bench:performance`) measures reproducible throughput across 100 / 1,000 / 5,000 / 10,000 logs including `persistFitnessDatabase()`. | **STALE / CORRECTED** |
| **Indexing Structure** | "Single-pass index traversal over session logs" | Initial pass iterates chronologically over valid sorted logs to populate exercise maps, PR maps, date aggregations, and lifetime counts without secondary full log passes. | **SUPPORTED** |
| **Completion Predicate** | "Strictly checks `log.complete === true`" | Enforced in `src/utils/fitnessCalculations.ts` (`isCompletedSession`), filtering invalid truthy values (`"true"`, `1`). Excludes incomplete sessions across all selectors and derived indices. | **SUPPORTED** |
| **PR Pipeline** | "Single PR pipeline and event count" | Historical PR indexing in `buildFitnessIndex()` tracks separate `weightPR` and `e1RMPR` records. Pre-session comparison in `calculateSessionPRs()` snapshots against pre-session index. Session summary consolidates dual PRs into exactly 1 visible event. | **SUPPORTED & CLARIFIED** |
| **Cycle Advancement** | "8-day date-based cycle; rest days advance naturally" | Calendar position (`getCycleDay`) is distinct from completion state (`buildCycleScheduleResolver()`). Incomplete/missed core training workouts carry forward to the next calendar day; Days 4 and 8 (recovery) advance naturally without logs; out-of-order core completions advance subsequent scheduled slots via `buildCycleScheduleResolver()` while preserving valid `cycleStart`; bonus/incomplete sessions never modify the cycle. | **SUPPORTED** |
| **Sync Conflict Resolution** | "Deterministic merge via `updatedAt` timestamps and UID tombstones" | Verified in `fitnessSyncHelpers.ts` (`resolveLocalCloudRecord`). Local wins if timestamps equal but content differs. Deletion tombstones are strictly scoped per Firebase UID (`gl_deleted_ids_${uid}`), preserved across logout/switch, and flushed before normal merge on re-login. | **SUPPORTED** |
| **Multi-Tenant Device Isolation** | "Complete isolation between accounts on shared device" | Tombstones and cloud sync data are partitioned per UID (`gl_deleted_ids_${uid}`). On account change/logout, `resetToDefaultData()` wipes snapshots and awaits authoritative `clearAutoBackupsForAccountReset()`, fencing user publication (`accountResetStatus: 'failed'` + `retryAccountReset()`) if cleanup fails. Shared same-profile concurrent sessions without sign-out remain unsupported. | **QUALIFIED / HARDENED** |

---

## 2. System Map

GAINLOG is a local-first, offline-capable progressive overload training engine with selective Firestore cloud synchronization. The application is composed of the following core layers:

```
┌────────────────────────────────────────────────────────────────────────┐
│                          Application Root                              │
│                    (index.html → src/App.tsx)                          │
│        Entry point, tab navigation, global dialogs, toast alerts       │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                           FitnessContext                               │
│                   (src/context/FitnessContext.tsx)                     │
│  Orchestrates domain hooks, local persistence, and cloud sync:         │
│  • useFitnessData         • useFitnessSync        • useFitnessBackups  │
│  • useFitnessExercises    • useFitnessWorkouts    • useFitnessLogs     │
│  • useActiveSession                                                    │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        FitnessDerivedContext                           │
│               (src/context/FitnessDerivedContext.tsx)                  │
│  • Constructs canonical FitnessIndex via buildFitnessIndex()           │
│  • Computes training intelligence insights (trainingIntelligence.ts)   │
│  • Exposes pure memoized selectors (fitnessDerivedSelectors.ts)        │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                            UI View Layer                               │
│  • Primary Tabs: Dashboard, History, Analytics, Manage                 │
│  • Session Workflow: Session Execution (src/components/SessionView.tsx)│
│  • Embedded Component: Calendar (src/components/Calendar.tsx)          │
│  • Shared UI Primitives & Tokens (src/components/ui/, tokens.ts)       │
└────────────────────────────────────────────────────────────────────────┘
```

### Module Responsibilities

1. **Application Entry & Root Composition** (`src/App.tsx`, `src/main.tsx`, `src/utils/deepLinking.ts`):
   Mounts providers (`FitnessProvider` → `ActiveSessionProvider` → `FitnessDerivedProvider` → `ConfirmProvider` → `ToastContainer`), manages the 4 primary navigation tabs (`dashboard`, `history`, `analytics`, `manage`), routes the dedicated session workflow view (`session`), handles Android cold-start (`CapApp.getLaunchUrl()`) and warm (`appUrlOpen`) deep links for `https://gainlog.app/...`, `http://gainlog.app/...`, and `com.gainlog.app://...` via pure `parseDeepLinkUrl()`, and catches execution halts via `ErrorFallback.tsx`.
2. **Local Persistence, Backups & Migration** (`src/hooks/useFitnessData.ts`, `src/hooks/useFitnessBackups.ts`, `src/utils/fitnessBackupDb.ts`, `src/utils/fitnessMigration.ts`, `src/utils/unitConversion.ts`):
   Loads, migrates (V1/V2 → Schema v3, writing a verified `gl_pre_v3_migration_backup` pre-upgrade payload first with read-back validation), and commits the versioned database snapshot payload (`gl_database_snapshot`, `CURRENT_SCHEMA_VERSION = 3`, including envelope markers `lastReconciliationOperationId` and `resetOrigin` readable via `readCanonicalSnapshotEnvelope()`) through canonical `commitFitnessSnapshot()` (deduped via `lastCommittedSnapshotRef` slice reference equality and strictly verified via `{ success: true }` across backup, sync, and mutation boundaries) using two-phase staged writes with read-back verification (`gl_snapshot_staging`), recoverable `storage_error` retry (`retryStorageCommit()`), and best-effort discrete key mirroring. All Schema v3 weights and distances are stored canonically in metric (`kg` / `meters`); legacy imperial conversion runs strictly for pre-v3 imports/migrations (`isCanonicalV3 !== true`). IndexedDB backups (`DB_VERSION = 2`: `auto_backups` capped at 8 checkpoints, `pending_cloud_sync` for write-ahead crash-safe restore/import cloud reconciliation with stable `operationId` and deterministic `baselineFingerprint`) use single-flight `openBackupDb()`, an explicit hydration barrier (`initializationPromiseRef` + `hasHydratedRef`), synchronous queue-time admission (`backupPhaseRef`), `clearBackupCheckpointsFromDb()` inside `clearAutoBackupsForAccountReset()`, and idempotent local-recovery + conflict-preserving `retryPendingCloudSync()`.
3. **Cloud Synchronization & Service Boundary** (`src/hooks/useFitnessSync.ts`, `src/services/fitnessFirestore.ts`, `src/utils/fitnessSyncHelpers.ts`):
   Manages Firebase Auth listeners with sequence tokens (`authEventSeqRef`) and fenced account reset recovery (`accountResetStatus`, `retryAccountReset()`, single global recovery banner in `src/components/Layout.tsx`), bidirectional batched replication (<= 400 operations/batch) across `exerciseDefinitions`, `programs`, `routines`, `logs`, and root `User` profile (`AppState`), UID-partitioned local deletion retry tombstones (`gl_deleted_ids_${uid}` tracking `defs`, `programs`, `routines`, `logs`, `workouts`, and `weightDates`), cloud-persisted body-weight deletion markers (`appState.deletedWeightDates`), explicit read/parse/write status (`readDeletedIdsTracker()`, `saveDeletedIdsTracker()`), isolated `cycleStartUpdatedAt` timestamp resolution in `mergeAppState()`, restore snapshot shielding via `filterTombstonesExcludingSnapshot()`, canonical `commitFitnessSnapshot()` updates, deterministic conflict resolution via `updatedAt`, and in-flight sync queuing (`queuedSyncRef`).
4. **Active Workout State** (`src/hooks/useActiveSession.ts`, `src/context/ActiveSessionContext.tsx`):
   Maintains transient in-progress workout edits using a 250ms keystroke debounce alongside immediate synchronous flushes for session start, discrete set completion/add/delete actions (`flushImmediately = true`), `finishSession()`, `SessionView` unmount, `ActiveSessionProvider` unmount, `pagehide`, `beforeunload`, and `visibilitychange: hidden` in `gl_active_session`. Captures `routineSnapshotAtStart` plus `scheduleOccurrenceId` and `scheduleSnapshot` at start so mid-session Manage edits, reorders, or routine archival do not mutate an in-flight workout, while preserving historical schedule context when finishing. Targets (`SetPrescription.targetRpe`, `targetRir`, `targetDurationSeconds`, `targetDistanceMeters`) remain prescription-only placeholders and never auto-populate performed `SetLog.rpe`/`rir`. Preserves corrupt/unreadable draft storage without wiping it on lifecycle events and surfaces read/write/clear failures visibly via `persistenceError` banners.
5. **Canonical Derived Index & Muscle Intelligence** (`src/utils/fitnessDerivedSelectors.ts`, `src/utils/muscleIntelligence.ts`):
   Transforms raw session logs into an indexed, multi-faceted data structure (`FitnessIndex`) in a single chronological pass (strictly validating `isValidCalendarDate()` and excluding future dates across all counters and maps). Delivers pre-aggregated exercise indices, external-load PR records (`weightPRsMap`, `e1RMPRsMap`, and `repBandPRsMap` across `1–5`, `6–10`, `11–15`, `16–20` reps), `nonExternalProgressionByExercise` (`bodyweight | added_load | assistance`), canonical date maps (`volumeByDate`, `completedSetsByDate` incl. warm-ups, `completedWorkingSetsByDate` excl. warm-ups, `eligibleSetRowsByDate`, `completedSessionCountByDate`, `volumeByMuscleCategoryByDate`, `setsByMuscleCategoryByDate`, `movementPatternSetsByDate`), `latestLoggedSessionByExercise` (identifying the newest eligible completed session per exercise including zero-completed-set sessions so `getLatestForExercise()` / `selectLatestForExercise()` never fall back to stale prior performance while preserving `ExerciseSessionHistoryEntry.sets` for completed sets and `loggedSets` for full historical row breakdown without altering `exerciseIndex`, frequency, volume, PRs, or muscle analytics), pure selectors (`selectTimeRangeAnalytics()` with explicit `volumeComparison`, equal-length `periodComparison`, and window-scoped `windowCadence`; range-scoped `selectExercise1RMProgression()` and external-load `selectDefault1RMExerciseId()`; Monday–Sunday `selectWeeklyAnalyticsTrends()` with `complete | partial | future` status; `selectMovementPatternBalance()`; `selectRepBandPRs()`; `selectNonExternalExerciseProgressions()` with rep-aware `added_load` baselines; `selectBestPreviousSet()`; `compareExercisePerformanceToPrevious()`; and `getProgrammedFinishStatus()`), and fine-grained anatomical stimulus across 15 distinct muscle groups (`chest`, `front_delts`, `side_delts`, `rear_delts`, `lats`, `upper_back`, `lower_back`, `biceps`, `triceps`, `forearms`, `quads`, `hamstrings`, `glutes`, `calves`, `core`) using a three-tier Weighted Set Equivalents model (Primary 1.0, Strong Secondary 0.5, Moderate Secondary 0.25 WSE), alongside `selectMuscleWorkloadContext()` for 7d/14d/28d completed WSE context separate from residual decay. Built-in exercises are guarded by both ID and target fingerprint to prevent silent misattribution (`curated`), user-entered structured primary/secondary muscle lists are tracked separately (`user_structured`), and target-text-only definitions rely on conservative inference (`inferred`). Attribution coverage is calculated strictly as `(curated + user_structured + inferred) / eligible completed working sets * 100`, returning `null` when eligible completed sets are zero.
6. **Training Intelligence & History Progression Selectors** (`src/utils/trainingIntelligence.ts`, `src/utils/fitnessCalculations.ts`, `src/utils/muscleIntelligence.ts`, `src/utils/historySelectors.ts`):
   Computes protocol adherence, training streak across recovery days (marked `isUnavailable: true` when no active program exists), 28-day frequency, external-load strength trends, hardened multi-factor performance scores (evaluating 4 core scored components: adherence `0.30`, set completion `0.15`, strength progression `0.35`, and training consistency `0.20`, plus diagnostic `0`-weight `performanceVsPrevious`, requiring per-component minimum sample thresholds `[4, 10, 3, 3]`, composite gate `4/4` required core components and `100%` (`1.0`) base weight sum, strictly elapsed Monday–Sunday calendar weeks excluding weeks starting before `evaluationWindow.start` and partial/bodyweight-only weeks, zero deload override, `'Custom Index' | 'Unavailable'` status, and explicit provenance metadata), external-load-only `PREvent` records keyed by `logId`, `selectExerciseProgressionComparisons()`, `selectLongitudinalBalanceAlerts()`, `selectEvidenceProgressFindings()`, `selectUnifiedPerformanceInsights()` (deduplicated Top-3 + expandable findings), deterministic 14-day recency-weighted residual stimulus ($R_m = \sum_{d=0}^{13} \text{dailyWSE}_{m,d} \cdot 2^{-d / 2}$) evaluated against an explicit caller-supplied reference date with strict calendar and format validation, and History Sessions/Exercises models (`compileMonthlySummaries()`, `partitionSessionPREvents()`, canonical `resolveExerciseMetricEligibility()` and `classifyExerciseCapability()` from `exerciseResolver.ts`, `selectHistoryExerciseListModel()`, and `selectExerciseDetailModel()`). Pure modules contain zero UI/React/hook imports.
7. **Design Tokens & Shared Primitives** (`src/styles/tokens.ts`, `src/components/ui/`, `src/components/analytics/AnalyticsChapterHeader.tsx`, `src/components/analytics/WeeklyTrainingTrends.tsx`, `src/components/analytics/MovementPatternBalance.tsx`, `src/components/analytics/MuscleStimulusSummary.tsx`, `src/components/analytics/PerformanceInsights.tsx`, `src/components/MuscleBalanceRecovery.tsx`):
   Centralizes application visual design: `SURFACE`, `BORDER`, `RADIUS`, `SPACING`, `TYPOGRAPHY`, `SHADOW`, `GAP`, `CHART_THEME`, and modular primitives (`Card`, `StatCard` with expandable `info.details`, `Section`, `Button`, `Badge` with WCAG `>= 4.6:1` subtle text contrast on dark overrides, `Dialog`, etc.). Analytics panels are modularized under `src/components/analytics/` (`useAnalyticsData` in `src/hooks/useAnalyticsData.ts` supplies `muscleBalance`, `muscleRecovery`, `muscleWorkloadContext`, and `unifiedInsights` so `MuscleStimulusSummary.tsx` remains purely presentational, while `MuscleBalanceRecovery.tsx` remains a compatibility wrapper), governed by a unified semantic color configuration (`orange` for brand/achievement, `emerald` for data visualization/success, `amber` for warning/partial, `red` for destructive/missed, `indigo` as the canonical intelligence/strength-trend color, and `zinc` for neutral) and canonical semantic radius scale (`badge`, `button`, `card`, `panel`, `pill`). Renders responsive side-by-side analytics for muscle stimulus and recent workload context with zero-pill discipline and tabular numerals. Empty states cleanly distinguish zero eligible sets from unclassified sets and zero recent residual stimulus.
8. **Tests & Build Configuration** (`src/test/`, `vite.config.ts`, `package.json`, `.github/workflows/ci.yml`, `android/app/build.gradle`):
   Automated regression suite (all Vitest suites passing cleanly), Vite bundler, and GitHub Actions CI workflow (`ci.yml`):
   - **`validate`**: Runs `npm ci`, `npm run lint` (alias for `tsc --noEmit`; no ESLint config exists), `npm run typecheck:unused` (`tsc --noEmit --noUnusedLocals --noUnusedParameters`), `npm run build`, and advisory `npm run audit:security` (`npm audit --omit=dev --audit-level=high`).
   - **`performance-benchmarks`**: Pins `node-version: '22.24.0'` to match `src/benchmarks/baseline.json`, runs `npm run bench:performance -- --maxWorkers=1` and `npm run bench:gate` (`src/benchmarks/runPerformanceGate.ts` against `src/benchmarks/baseline.json`), and uploads ignored `perf-results/benchmark-results.json` as a workflow artifact.
   - **`android-build`**: Builds the Android debug APK (`./gradlew assembleDebug`) and uploads artifacts. Runs unconditionally after `validate` succeeds.
   - **`android-release-validation`**: Guarded explicitly to run only on trusted `push` events when repository variable `vars.ANDROID_RELEASE_ENABLED == 'true'`. Pull requests (including same-repository PRs) never trigger this job. Requires secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. Decodes release keystore and verifies `./gradlew bundleRelease`. If enabled on push with missing secrets, halts with a specific error message. When disabled or on pull requests, skips cleanly without impacting ordinary build/test validation.

---

## 3. Ownership and Sources of Truth

| Concern | Canonical Owner | Source of Truth | Consumers Must Not |
|---|---|---|---|
| **Exercise identity & load classification** | `src/utils/exerciseResolver.ts` (`resolveExercise()`, `resolveExerciseLoadMode()`, `classifyExerciseCapability()`, `resolveMovementPattern()`) | Canonical `ExerciseDefinition` records (`id`, `name`, `target`, `equipment`, `tags`, optional `loadMode`, optional `movementPattern`) in `FitnessContext` / `defsMap` | Create independent identities, compute barbell tonnage/e1RM on non-external movements, or resolve using uncanonical fallback strings |
| **Programs & Routine templates** | `src/hooks/useFitnessWorkouts.ts` (`saveProgram()`, `saveRoutine()`, `archiveRoutine()`, `resetDefaultProgramsAndRoutines()`, `sanitizeTrainingProgram()`, `sanitizeRoutine()`), `src/utils/programSchedule.ts` | Canonical `TrainingProgram` and `Routine` records (`programs`, `routines`) in `FitnessContext` | Maintain competing workout copies, mutate active session snapshots from Manage, leave orphaned schedule refs on archival, or bypass `sanitizeRoutine` |
| **Completed training history** | `src/hooks/useFitnessLogs.ts` (`addLog()`, `deleteLog()`, `sanitizeSessionLog()`) | Persisted `SessionLog` map in `FitnessContext` / `logs` (with `routineSnapshot`, `exerciseSnapshots`, `scheduleOccurrenceId`, `scheduleSnapshot`) | Reconstruct history from UI state, filter un-sanitized raw inputs, or count incomplete sessions |
| **Active workout** | `src/hooks/useActiveSession.ts` (`startActiveSession()`, `updateActiveSessionSets()`, `clearActiveSession()`) | Transient active-session state (`gl_active_session`, carrying frozen `routineSnapshotAtStart` + `scheduleSnapshot`) | Treat an unfinished draft as completed history, mutate live sets from later Manage edits, or inflate analytics |
| **Derived fitness statistics** | `src/utils/fitnessDerivedSelectors.ts` (`buildFitnessIndex()`, canonical selectors) | Memoized `FitnessIndex` in `FitnessDerivedContext` | Reimplement calculations or aggregate volumes/sets independently in screen components |
| **Historical PR records** | `src/utils/fitnessDerivedSelectors.ts` (`buildFitnessIndex()`) | Canonical `weightPRsMap` and `e1RMPRsMap` in `FitnessIndex` | Re-scan raw logs for PRs or use un-sanitized weight/reps values |
| **Session Summary PR & Volume Selectors** | `src/utils/sessionSelectors.ts` (`calculateSessionPRs()`, `getSessionSetCounts()`, `areAllProgrammedSetsDone()`, `computeSessionVolumeByLoadMode()`), `src/components/SessionView.tsx` | Current session's valid done sets snapshot against pre-session canonical index (`getWeightPRForExercise`, `getE1RMPRForExercise`) | Compare against in-session mutations or emit dual PR events for a single exercise |
| **Schedule & cycle progression** | `src/utils/programSchedule.ts` (`buildProgramScheduleResolver()`), `src/utils/fitnessCalculations.ts` (`buildCycleScheduleResolver()`), `src/utils/fitnessDerivedSelectors.ts` | Active `TrainingProgram.schedule` (`rotation` or `weekly`) + `routines` + completed `logs` (or `scheduleSnapshot` for historical dates) | Infer schedule state from legacy UI-only rules, skip missed rotation slots in `carry_forward`, or allow bonus/incomplete workouts to advance rotation |
| **Sync conflicts & deletions** | `src/utils/fitnessSyncHelpers.ts` (`resolveLocalCloudRecord()`, `trackDeletedId()`, `commitBatchOperations()`) | Per-record `updatedAt` timestamps and UID-partitioned tombstones (`gl_deleted_ids_${uid}` across `defs`, `programs`, `routines`, `logs`, `weightDates`) | Bypass tombstones, mix cross-account tombstones, or discard queued follow-up sync requests |
| **Workflow lifecycles & transitions** | `src/state/` (Pure state machines indexed in `STATE_MACHINES.md`) | Canonical discriminated-union states (`NavigationState`, `SessionLifecycleState`, `CoachingMap`, `AuthState`, `SyncPhase`, `DatabaseState`, `BackupPhase`, `ConfirmationState`) | Represent mutually exclusive phases via competing boolean flags, trigger duplicate transitions, or perform side-effects inside pure transition functions |
| **Design tokens & shared UI** | `src/styles/tokens.ts`, `src/components/ui/` | Token definitions (`SURFACE`, `BORDER`, `RADIUS`, `SPACING`, `TYPOGRAPHY`, etc.) and component primitives | Hardcode arbitrary styling classes, invent one-off dialogs/modals, or duplicate shared layouts |

---

## 4. Dependency Rules

```
┌────────────────────────────────────────────────────────┐
│               UI Screens & Components                  │
│    (Dashboard, SessionView, HistoryView, Analytics,    │
│            Calendar, ManageView, Modal Dialogs)        │
└───────────┬────────────────────────────────┬───────────┘
            │                                │
            ▼                                ▼
┌───────────────────────────┐    ┌───────────────────────┐
│     Context & Hooks       │    │  Shared UI Primitives │
│ (FitnessContext,          │    │  & Design Tokens      │
│  FitnessDerivedContext,   │    │  (src/components/ui/, │
│  useCalendarGrid)         │    │   src/styles/tokens)  │
└───────────┬───────────────┘    └───────────────────────┘
            │
            ▼
┌────────────────────────────────────────────────────────┐
│          Pure Selectors & Training Intelligence        │
│   (fitnessDerivedSelectors.ts, historySelectors.ts,    │
│    trainingIntelligence.ts, exerciseResolver.ts)       │
└───────────┬────────────────────────────────────────────┘
            │
            ▼
┌────────────────────────────────────────────────────────┐
│              Calculations & Data Contracts             │
│        (fitnessCalculations.ts, fitnessMigration.ts)   │
└───────────┬────────────────────────────────────────────┘
            │
            ▼
┌────────────────────────────────────────────────────────┐
│        Persistence & Synchronization Services          │
│        (fitnessSyncHelpers.ts, fitnessFirestore.ts)    │
└────────────────────────────────────────────────────────┘
```

### Layering Rules

1. **Strict Downward Dependency Flow**:
   UI components consume hooks, selectors, and UI primitives. UI components must NEVER be imported by calculation, selector, persistence, or sync modules (enforced in `src/test/architectureContract.test.ts`).
2. **Pure Calculation Isolation**:
   Pure calculation modules (`fitnessCalculations.ts`, `exerciseResolver.ts`, `trainingIntelligence.ts`) must NOT import React, React hooks, or UI state.
3. **No Direct UI Calculation of Canonical Metrics**:
   Screens must NOT calculate total volume, streaks, PRs, adherence, or frequency by scanning raw logs. They must read them directly from `FitnessDerivedContext` or canonical selectors.
4. **Single Ingestion Gate**:
   All log writes must pass through `sanitizeSessionLog()` and `addLog()` before durable storage or Firestore upload.
5. **No Cross-Feature Re-implementation**:
   All 6 feature directories (`dashboard`, `calendar`, `history`, `session`, `analytics`, `manage`) and their corresponding screen files (`Dashboard.tsx`, `Calendar.tsx`, `HistoryView.tsx`, `SessionView.tsx`, `AnalyticsView.tsx`, `ManageView.tsx`) are enforced by `src/test/architectureContract.test.ts` (cross-feature, leaf-to-screen, unresolved-import, and circular-dependency checks across relative and `@/` alias imports). Screens must not bypass shared hooks (e.g. `useCalendarGrid` for `{ monthStart, days, logsByDateMap, dayDetailMap }` with explicit `referenceToday` segregating completed, incomplete, and future logs; and `useAnalyticsData` / `selectMonthlyHeatmapSummary` / `selectWeeklyAnalyticsTrends` for charts, comparisons, trends, and findings) to re-compute date grids, Epley 1RM, volume, or log groupings.
6. **Body-Weight Context Isolation Boundary**:
   `useWeightSummary()` strictly reads `WeightSummaryContext` (`src/context/FitnessDerivedContext.tsx`), isolating unrelated `FitnessDerivedContext` consumers from bodyweight-only updates. **Known limitation**: `src/components/Dashboard.tsx` calls `useDashboardData()`, which consumes `useWeightSummary()`, so bodyweight-only updates still rerender `Dashboard` and its non-memoized sibling sections (`DashboardTodayProtocolSection`, `DashboardVolumeAndMilestones`, `DashboardRoutineLibrarySection`, `Calendar`); `React.memo` on `DashboardBodyWeightSection` does not isolate those siblings (verified in `src/test/derivedContextRerender.test.tsx`).
7. **No Leaking Transient State**:
   Active workout drafts (`gl_active_session`) must never enter `FitnessContext.logs` until durability succeeds.

---

## 5. Critical Data Flows

### A. App Initialization & Hydration
```
localStorage (gl_database_snapshot)
    │
    ▼ (validateSnapshotStructure; fallback to gl_snapshot_staging / discrete keys)
loadInitialFitnessData() & migrateV1ToV2()
    │
    ▼
FitnessContext State Hydrated (initialData)
    │
    ├─────────────────────────────────────────────┐
    ▼                                             ▼
buildFitnessIndex()                         Firebase Auth State Change (useFitnessSync)
    │                                             │
    ▼                                             ▼
FitnessDerivedContext Ready                Download & Merge Cloud Data (resolveLocalCloudRecord)
    │                                             │
    ▼                                             ▼
UI Views Render Canonical Data             Local State Updated (if cloud has newer data)
```
- **Failure Rule**: If `gl_database_snapshot` is corrupted, recovery promotes `gl_snapshot_staging` if valid, or recovers from discrete legacy keys (`gl_exercise_definitions`, `gl_workouts`, `gl_logs`, `gl_state`), saving corrupted data to `gl_corrupt_snapshot_backup`.

### B. Session Completion & Log Persistence
```
Active Session Input (SessionView: sessionSets, activeWorkout)
    │
    ▼
calculateSessionPRs() (Snapshot PRs against pre-session canonical history)
    │
    ▼
sanitizeSessionLog() (Enforce finite numbers, integer reps, deterministic set IDs)
    │
    ▼
addLog() (Writes nextLogs in state and synchronously updates logsRef)
    │
    ├─────────────────────────────────────────────┐
    ▼                                             ▼
persistFitnessDatabase() (Local snapshot)    saveLog() (Firestore write if authenticated)
    │
    ▼ (Only after durable persistence succeeds)
updateCycleStart() (Only if cycleStart is missing/invalid and completing a core workout)
    │
    ▼
clearActiveSession() (Remove gl_active_session) → Render Completion Summary
```
- **Failure Rule**: If `addLog()` throws or fails, `clearActiveSession()` is NOT called. The active session draft is preserved in `localStorage` (`gl_active_session`) to prevent data loss.

### C. Fitness Calculation & Algorithmic Complexity
```
logs (Record<string, SessionLog>)
    │
    ▼ (Filter: isCompletedSession(l) && l.date <= todayStr)
buildFitnessIndex()
    ├─ Step 1: Filter valid logs: O(N)
    ├─ Step 2: Sort logs by date descending / ID descending: O(N log N)
    ├─ Step 3: Single chronological traversal over logs and sets: O(N + S)
    ├─ Step 4: Exercise frequency and PR sorting: O(E log E)
    ├─ Step 5: Distinct dates sorting & longest streak: O(D log D)
    └─ Overall Index Complexity: O(N log N + S + E log E + D log D)
    │
    ▼
Downstream Canonical Selectors
    ├─ selectLifetimeStats(index): O(1)
    ├─ selectWeightPRs(index), selectE1RMPRs(index): O(1)
    ├─ selectExerciseIndex(index, exId): O(1)
    ├─ selectExercise1RMProgression(index, exId): O(1)
    ├─ selectMonthlyHeatmapSummary(index, coreWorkoutByCycleDayMap, monthDate, cycleStart, now): Month-scoped O(N_month + D_month)
    └─ selectTimeRangeAnalytics(index, ...): O(L_range + S_range) (Filters index logs within requested date window)
    │
    ▼
Consumed by Dashboard, HistoryView, AnalyticsView, Calendar
```

#### Benchmark & Regression Verification (`fitnessPerformance.bench.ts`, `runPerformanceGate.ts` & `performanceBenchmark.test.ts`)
- Suites share `src/benchmarks/syntheticDataset.ts` and evaluate rolling/muscle selectors strictly against the dataset's deterministic anchor date (`dataset.lastDate`).
- Reproducible wall-clock throughput (100, 1,000, 5,000, and 10,000 logs, including `persistFitnessDatabase()` serialization & staging overhead) is measured via `npm run bench:performance` (`src/benchmarks/fitnessPerformance.bench.ts`) and gated via `npm run bench:gate` (`src/benchmarks/runPerformanceGate.ts`, 3 warm-ups + 7 measured runs, median compared against 40 unique baseline metrics in `src/benchmarks/baseline.json` captured on Debian 12 bookworm / Node `v22.24.0` / `linux/x64` / 2 vCPU, with `>10%` warning, `>20%` CI failure, and `0.05ms` noise floor). The gate fails on missing, duplicate, or unexpected/renamed metric keys (requiring explicit baseline review). Generated output `perf-results/benchmark-results.json` is ignored via `.gitignore` and uploaded only as a CI workflow artifact.
- `src/test/performanceBenchmark.test.ts` asserts structural invariants, deterministic outputs, `React.memo`, and debounce stability without brittle machine-dependent timing gates; `src/test/performanceGate.test.ts` validates median, threshold, completeness, uniqueness, and unexpected-key evaluator behavior. Mobile/Android frame budgets are defined with device metadata and baseline-relative deltas in `PROFILING.md`.

### D. Cloud Synchronization & Conflict Resolution
```
Local Mutation (commitFitnessSnapshot() / Domain Mutation Hooks)
    │
    ▼
syncDataBackground(uid)
    │
    ├─ 0. Purge offline deletions (delete doc; remove from gl_deleted_ids_${uid})
    ├─ 1. Parallel fetch cloud collections (getDocs)
    ├─ 2. Filter cloud docs against active tombstones (prevent resurrection)
    ├─ 3. Deterministic Merge (resolveLocalCloudRecord):
    │     - If local.updatedAt > cloud.updatedAt → local wins (upload to cloud)
    │     - If cloud.updatedAt > local.updatedAt → cloud wins (apply to local)
    │     - If local.updatedAt === cloud.updatedAt:
    │         - Content identical → equal (no upload)
    │         - Content differs → local wins (upload to cloud)
    │     - If tombstoned → tombstone wins (purge from cloud)
    └─ 4. Batch writes executed (commitBatchOperations, <= 400 operations/batch)
```
- **Concurrency Rule**: If a sync request arrives while `isSyncingRef.current` is true, `queuedSyncRef.current = { uid, generation }`. Exactly one follow-up sync runs for the queued UID/generation after the current sync finishes.

### E. Cycle Progression
```
appState.cycleStart (Anchor date YYYY-MM-DD) + completed core logs
    │
    ▼
buildCycleScheduleResolver({ cycleStart, referenceToday, coreWorkoutByCycleDayMap, logsByDate })
    │  (Calendar position via getCycleDay(); completion progression via chronological carry-forward)
    ▼
Cycle Day (1-8):
  Day 1: PUSH A     Day 2: PULL A     Day 3: HYBRID A   Day 4: RECOVERY (Rest)
  Day 5: PUSH B     Day 6: PULL B     Day 7: HYBRID B   Day 8: RECOVERY (Rest)
```
- **Rules**:
  - **Missed Core Workout Carry-Forward**: When a scheduled core training day has no completed core log, the pending core workout carries forward and reappears the next calendar day. Historical past dates remain deterministic and are not rewritten by later completions.
  - **Natural Rest Day Advancement**: Rest days (Days 4 and 8) naturally advance to the next cycle day without requiring a completed session log.
  - **Out-of-Order Core Progression**: Completing a different core workout than currently scheduled preserves an already valid `appState.cycleStart` (never rewriting historical Adherence, Streaks, or Calendar days), while `buildCycleScheduleResolver()` advances the next scheduled workout to `(completedCycleDay % 8) + 1`. Only an uninitialized or invalid `cycleStart` is anchored via `getAdjustedCycleStart(workout.cycleDay, new Date())` and `updateCycleStart()`.
  - **Bonus & Incomplete Isolation**: Bonus workouts (`isCore === false`) and incomplete sessions (`complete !== true`) never advance the core cycle or alter `cycleStart`.
  - **Core Workout Map Validation & UI Boundary**: `buildValidatedCoreWorkoutMap(workouts)` validates legacy 8-day cycle slots (`CycleEditor.tsx`), while Schema v3 program schedules (rotation or weekly) are canonically resolved via `buildProgramScheduleResolver()` (`src/utils/programSchedule.ts`) and configured in `ProgramScheduleEditor` (`src/components/manage/ProgramScheduleEditor.tsx`).

---

## 6. Date, Calendar & Timezone Semantics

1. **Date Representation & Timezone Boundary**:
   - Dates in logs, cycle anchors, and weight logs are represented strictly as `YYYY-MM-DD` calendar strings generated via `dk()` (`format(d, 'yyyy-MM-dd')` from `date-fns`).
   - All string date comparisons use lexicographical or calendar date comparisons, avoiding UTC/local midnight conversion shifts.
   - Display formatting uses `formatDateStr()` (e.g. `"Oct 24"`), constructing dates from year/month/day components without timezone offsets.
2. **Session Completion Date**:
   - When a session finishes, `date: dk()` records the user's current local calendar date.
3. **Upper Date Boundary (Future Dates)**:
   - In `buildFitnessIndex()`: `isCompleted = isCompletedSession(log) && (!log.date || log.date <= todayStr)`.
   - Any log with `date > todayStr` (future-dated) is excluded from completed sessions, lifetime volume, PRs, streaks, and adherence.
   - In weight tracking: `getSortedWeightEntries` filters out any weight entry where `date > todayStr`.
4. **Rolling Windows & Comparable Calendar Weeks**:
   - `getRollingDateRange(now, days)`: returns `{ start: dk(subDays(validNow, days - 1)), end: dk(validNow) }`. The interval is inclusive of `now`, spanning exactly `days` calendar dates.
   - `getPreviousDateRange(start, days)`: returns the preceding interval of length `days` immediately prior to `start`.
   - 28-day training frequency: `(completedSessions / 28) * 7` sessions per week compared to the preceding 28 days.
   - Performance Score evaluation window: evaluates adherence and set completion across rolling 28-day windows, strength progression across rolling 28D vs prior 28D baseline, and Volume Consistency (`windowType: 'calendar_weeks'`) across the latest 4 fully elapsed Monday–Sunday calendar weeks independent of the rolling 28D start date (exposing its exact Mon–Sun `dateRange` metadata while excluding partial in-progress weeks and completed weeks with no external tonnage).
   - Analytics period-over-period volume comparison marks zero-prior-tonnage (`priorVolume <= 0`) explicitly rather than defaulting to `+100%`, and distinguishes `custom` workouts from `unresolved` workout IDs.
5. **Cycle Anchor**:
   - Stored in `appState.cycleStart` as `YYYY-MM-DD`.
   - If missing or invalid, deterministically falls back to anchor to the target date as Day 1.

---

## 7. Cloud Synchronization & Failure Contracts

1. **Local-First Durability & Graceful Degradation**:
   - The primary data store is local `localStorage` via `gl_database_snapshot`.
   - If a cloud read, write, or authentication operation fails (network offline, Firestore down, rules error), `useFitnessSync` sets `syncStatus = 'failed'` and exposes a user-friendly error notice.
   - Local training functionality, active session recording, and historical metrics remain fully operational in offline mode.
2. **Deterministic Timestamp Conflict Resolution**:
   - Every record carries an integer `updatedAt` millisecond timestamp.
   - Local records with strictly newer `updatedAt` are uploaded to the cloud.
   - Cloud records with strictly newer `updatedAt` update local state.
   - If `local.updatedAt === cloud.updatedAt`:
     - If stringified contents match: considered equal; no action taken.
     - If contents differ: local version is preferred as tie-breaker (`winner: 'local'`) and queued for upload to reconcile cloud.
3. **Deletion Propagation & Tombstone Lifetime**:
   - Deletions (`defs`, `workouts`, `logs`, and local retry `weightDates`) are tracked in UID-scoped tombstones in `localStorage` under `gl_deleted_ids_${uid}`.
   - Deleting an individual body-weight date records a canonical deletion timestamp in `appState.deletedWeightDates[date]` and removes `weightLog.<date>` in Firestore via `deleteField()` while persisting `deletedWeightDates.<date>` (`deleteBodyWeightFields()`); `gl_deleted_ids_${uid}.weightDates` acts as the local offline retry queue. `readDeletedIdsTracker()` / `saveDeletedIdsTracker()` distinguish valid empty state from read/parse/write failures so corrupted or unwritable tombstones abort cloud reconciliation safely instead of permitting deleted items to resurrect.
   - During sync, remote deletion is attempted. For `defs`/`workouts`/`logs` and local retry `weightDates`, successful remote purge clears the local retry tracker, while `deletedWeightDates.<date>` remains persisted in Firestore and `AppState` across devices so stale offline entries (`<= deletedAt` or legacy un-timestamped entries) cannot resurrect after the deleting device clears its retry queue. Only a deliberate re-log with an explicit weight timestamp strictly newer than `deletedAt` supersedes the marker and clears `deletedWeightDates.<date>` via `deleteField()`.
   - Incoming cloud records or deleted weight dates matching active tombstones or deletion markers are dropped immediately, preventing deleted items from resurrecting upon reconnect.
4. **Retry Mechanism & Network Awareness**:
   - Sync retry on connection uses exponential backoff (2000 ms, 4000 ms) up to 3 attempts.
   - If `!navigator.onLine` or Firestore reports `unavailable`, retry backoff pauses and registers a `window.addEventListener('online')` handler to resume sync when connectivity returns.
   - Concurrency protection: `isSyncingRef` prevents overlapping background sync passes; `queuedSyncRef` ensures that rapid consecutive mutations execute one consolidated follow-up sync for the matching UID/generation.
5. **Account Isolation & Sign-Out**:
   - Tombstones are keyed per Firebase UID (`gl_deleted_ids_${uid}`) and **preserved** across ordinary `logout()` and account switching so offline deletions flush cleanly upon re-login (`gl_deleted_ids_anon` is cleared only when signing into an authenticated account from anonymous mode).
   - Pending cloud restore/import reconciliations use write-ahead persistence per UID in IndexedDB (`pending_cloud_sync`, `status: 'pending'`, with unique `operationId` and `baselineFingerprint`) prior to committing the restored snapshot (`lastReconciliationOperationId: operationId`) and starting cloud writes; `filterTombstonesExcludingSnapshot()` protects restored snapshot records from stale UID tombstones (and Step 0 aborts cleanly if `pending_cloud_sync` cannot be read and no valid same-UID/generation cache exists). On `retryPendingCloudSync()`, the local envelope marker is checked first (`lastReconciliationOperationId === operationId` skips local overwrite; matching `baselineFingerprint` or `resetOrigin: true` safely commits the pending snapshot locally; any newer unrelated local edits trigger an explicit recoverable conflict without overwriting local data) before running cloud writes and durable pending cleanup (`clearPendingCloudReconciliationFromDb(uid)`), after which stale UID tombstones are cleared.
   - Account-switch reset in `FitnessContext.tsx` synchronously clears `gl_deleted_ids_anon`, delegates local snapshot/draft cleanup to `resetToDefaultData()` in `useFitnessData.ts` (tagging the clean seed snapshot `resetOrigin: true`), and clears `clearActiveSession()` before awaiting `clearAutoBackupsForAccountReset()` (`clearBackupCheckpointsFromDb()`, preserving per-UID `pending_cloud_sync` records); on sign-out (`u === null`), `useFitnessSync.ts` waits for `resetToDefaultData()` to finish before publishing `user = null` so subsequent sign-ins never race against pending cleanup, and failed isolation cleanup fences `user` publication (`accountResetStatus: 'failed'`) with a single global recovery banner in `src/components/Layout.tsx` triggering `retryAccountReset()`.
6. **Explicitly Unverified Behaviors & Known Limitations**:
   - *Device Storage Multi-Tenant Partition*: If User A and User B share the same physical browser profile without signing out, local storage keys are shared. True local multi-account isolation without sign-out is not supported.
   - *Firestore Write Queue Depth*: Under prolonged offline usage with thousands of offline modifications, memory and storage bounds of the pending mutation queue are subject to browser local storage limits (~5-10 MB).

---

## 8. Testable Invariants

| # | Invariant Rule | Implementation Path | Verification Test Path | Status |
|---|---|---|---|---|
| 1 | **Single Completion Predicate**: A session is completed if and only if `isCompletedSession(log)` returns `true` (`log.complete === true`). Malformed flags (`completed`, `1`, `"true"`) evaluate to `false`. | `src/utils/fitnessCalculations.ts` | `src/test/dataSyncAndIsolationRegression.test.ts`, `src/test/canonicalFitnessPipeline.test.ts` | **VERIFIED & TESTED** |
| 2 | **Incomplete Sessions Isolation**: Incomplete sessions contribute 0 to volume, PRs, completed sets, streaks, or completion metrics. | `src/utils/fitnessDerivedSelectors.ts` | `src/test/canonicalFitnessPipeline.test.ts`, `src/test/sessionDataContract.test.ts` | **VERIFIED & TESTED** |
| 3 | **Active-Session Isolation**: In-progress edits in `useActiveSession` never enter `FitnessIndex` or historical metrics until persisted via `addLog()`. | `src/hooks/useActiveSession.ts`, `src/context/FitnessContext.tsx` | `src/test/sessionViewIdentity.test.ts` | **VERIFIED & TESTED** |
| 4 | **Exercise Identity Integrity**: `exerciseDefinitionId` is the single canonical key. Orphaned or missing definitions resolve to `Unknown Exercise`, never crash, and never output raw UUIDs as names. | `src/utils/exerciseResolver.ts` | `src/test/canonicalDataContract.test.ts`, `src/test/historyResolution.test.ts` | **VERIFIED & TESTED** |
| 5 | **Sets Accounting Distinction**: `completedSetsByDate` strictly counts `done: true` sets from completed sessions. `plannedSetsByDate` counts programmed/logged set rows across all sessions. | `src/utils/fitnessDerivedSelectors.ts` | `src/test/canonicalFitnessPipeline.test.ts` | **VERIFIED & TESTED** |
| 6 | **PR Pipeline & Consolidation**: Historical index tracks independent weight and e1RM PRs. Session summary compares against pre-session index and consolidates a set establishing both weight and e1RM records into exactly 1 visible PR event. | `src/utils/fitnessDerivedSelectors.ts`, `src/utils/sessionSelectors.ts`, `src/components/SessionView.tsx` | `src/test/sessionPRRegression.test.ts`, `src/test/canonicalFitnessPipeline.test.ts` | **VERIFIED & TESTED** |
| 7 | **Scheduled Core Adherence**: Adherence measures completion of the scheduled core workout for that cycle day. Bonus workouts do not satisfy core obligations; scheduled rest days do not enter the denominator. | `src/utils/trainingIntelligence.ts` | `src/test/analyticsAdherenceAndPerformanceScore.test.ts`, `src/test/routineCycleHardening.test.tsx` | **VERIFIED & TESTED** |
| 8 | **Completion-Aware Cycle & Recovery Advancement**: Incomplete core workouts carry forward when a scheduled training day is missed. Scheduled recovery days (Day 4 and Day 8) advance naturally to Day 5 / Day 1 without requiring a session log. Out-of-order core completions preserve valid historical `cycleStart` while `buildCycleScheduleResolver()` advances subsequent days; bonus and incomplete sessions are isolated. | `src/utils/fitnessCalculations.ts`, `src/utils/fitnessDerivedSelectors.ts` | `src/test/recoveryCycleAdvancement.test.ts`, `src/test/routineCycleHardening.test.tsx` | **VERIFIED & TESTED** |
| 9 | **Cross-Surface Consistency**: Equivalent metrics and time windows produce identical numbers across Dashboard, History, Analytics, and Calendar. | `src/context/FitnessDerivedContext.tsx` | `src/test/analyticsAdherenceAndPerformanceScore.test.ts`, `src/test/pipelineConsistencyRegression.test.ts` | **VERIFIED & TESTED** |
| 10 | **Distinct Semantic Values for Data Availability**: Missing data, zero values, and unavailable metrics remain semantically distinct (`available: false` vs score `0`). | `src/utils/trainingIntelligence.ts` | `src/test/analyticsAdherenceAndPerformanceScore.test.ts` | **VERIFIED & TESTED** |
| 11 | **Persistence Failure Safety**: If persistence throws, active workout state is retained in `gl_active_session` (including `completionLogId` pinned during `finishSession()` so retrying after a later `updateCycleStart()` failure never creates duplicate logs). Staged writes verify `gl_database_snapshot` before clearing `gl_snapshot_staging`. Boot reads/writes go through `src/lib/safeStorage.ts` so `storage_unavailable` / `SecurityError` fails safely to `src/components/ui/ErrorFallback.tsx` instead of falling back to an empty first-install seed or overwriting existing data. | `src/lib/safeStorage.ts`, `src/hooks/useFitnessData.ts`, `src/hooks/useActiveSession.ts`, `src/components/SessionView.tsx` | `src/test/supportingCodeAudit.test.ts`, `src/test/persistenceBoundaries.test.ts`, `src/test/routineCycleHardening.test.tsx`, `src/test/storageInitializationAndRuntime.test.tsx` | **VERIFIED & TESTED** |
| 12 | **Account Isolation & Tombstone Scoping**: Tombstones are scoped per Firebase UID (`gl_deleted_ids_${uid}`), preserved across logout/switch, and flushed before merge on re-login without cross-account leakage (`FitnessContext.tsx` / `useFitnessSync.ts` own clearing `gl_deleted_ids_anon`). Account transitions await `clearAutoBackupsForAccountReset()` (`clearBackupCheckpointsFromDb()`, leaving per-UID `pending_cloud_sync` intact) and fence user publication on cleanup failure (`retryAccountReset()`). Restore/import persists `PendingCloudReconciliation` (`status: 'pending'`, `operationId`, `baselineFingerprint`) write-ahead before local commit (`lastReconciliationOperationId`) and cloud writes; `retryPendingCloudSync()` performs idempotent local recovery (avoiding overwrite when `lastReconciliationOperationId` matches or newer unrelated local edits exist) before cloud reconciliation; `syncDataBackground()` aborts Step 0 tombstones if the pending read fails without a valid same-UID/generation cache; `filterTombstonesExcludingSnapshot()` shields restored records until durable `clearPendingCloudReconciliationFromDb()` succeeds; and all persistence callers verify `commitFitnessSnapshot()?.success === true`. | `src/utils/fitnessSyncHelpers.ts`, `src/hooks/useFitnessSync.ts`, `src/hooks/useFitnessBackups.ts`, `src/context/FitnessContext.tsx` | `src/test/persistenceHardeningSuite.test.ts`, `src/test/dataSyncAndIsolationRegression.test.ts`, `src/test/lifecycleDestructiveSyncBoundary.test.ts` | **VERIFIED & TESTED** |
| 13 | **Token & Primitive Ownership**: Design tokens in `src/styles/tokens.ts` and primitives in `src/components/ui/` own presentation rules. Features zero duplicate token aliases, a single canonical semantic color system (`orange`, `emerald`, `amber`, `red`, approved `indigo` for intelligence, and `zinc` for neutral), shared `CHART_THEME`, and canonical semantic radius scale. Modals trap focus and restore scroll cleanly. Pure calculations never import UI. | `src/styles/tokens.ts`, `src/components/ui/` | `src/test/statCardRegression.test.tsx`, `src/test/architectureContract.test.ts`, `src/test/designSystemRegression.test.ts` | **VERIFIED & TESTED** |
| 14 | **Performance & Algorithmic Complexity**: `buildFitnessIndex()` runs in O(N log N + S + E log E + D log D) time. Correctness across scale is verified deterministically in `performanceBenchmark.test.ts` without flaky wall-clock assertions; reproducible throughput (100–10,000 logs + `persistFitnessDatabase()`) runs via `npm run bench:performance` (`src/benchmarks/fitnessPerformance.bench.ts`). | `src/utils/fitnessDerivedSelectors.ts`, `src/benchmarks/fitnessPerformance.bench.ts` | `src/test/performanceBenchmark.test.ts`, `src/benchmarks/fitnessPerformance.bench.ts` | **MEASURED & BENCHMARKED** |
| 15 | **Deterministic Muscle Intelligence & Selector Purity**: `selectMuscleRecovery()` and `selectMuscleBalanceForRange()` are strictly deterministic. `selectMuscleRecovery()` requires an explicit reference date, rejects invalid format or calendar dates (`RangeError`/`TypeError`) without fallback to `new Date()`, and evaluates the 14-day trailing window against that date with full internal floating-point precision for residual values, maximum determination, and ranking. `selectMuscleBalanceForRange()` strictly validates date formats, calendar validity, and rejects reversed date ranges (`startDate > endDate`), returning null coverage when eligible sets are zero. | `src/utils/muscleIntelligence.ts` | `src/test/muscleIntelligence.test.ts`, `src/test/muscleBalanceRecovery.test.tsx` | **VERIFIED & TESTED** |

---

## 9. Architecture Change Protocol

Any engineer or AI coding agent modifying the codebase must treat a proposed modification as an **Architectural Change** if it:
1. Moves responsibility between modules (e.g. moving calculation logic into a UI component).
2. Adds or reverses an allowed dependency direction (e.g. importing UI components into calculations).
3. Modifies a canonical source of truth or changes data schemas.
4. Alters persistence, snapshot staging, sync retry, or conflict resolution behavior.
5. Modifies public interfaces of `FitnessContext` or `FitnessDerivedContext`.
6. Changes calculation semantics for volume, e1RM, streaks, adherence, or performance scores.
7. Modifies or weakens any of the 15 testable invariants above.

### A. Mandatory Stop-and-Report Gate (Unauthorized Requests)

When a requested change conflicts with an existing invariant, dependency rule, or data contract **WITHOUT prior maintainer authorization**, the engineer or AI agent **MUST STOP IMMEDIATELY** before writing code and output the following structured report:

```markdown
### ARCHITECTURAL CONFLICT REPORT
- **Conflict**: Description of the requested change and why it triggers this protocol.
- **Existing Documented Rule**: Exact section and invariant from ARCHITECTURE.md.
- **Code Evidence**: Specific file, line number, or interface implementing the current rule.
- **Reason for Conflict**: Why the requested change violates the existing architecture.
- **Smallest Compliant Alternative**: Localized change that satisfies user intent without violating architecture.
- **Broader Architectural Alternative**: Systemic change required if the architectural rule itself must evolve.
- **Affected Files & Systems**: Complete list of files impacted.
- **Decision Required**: Specific question requiring maintainer approval before proceeding.
```

### B. Approved Architectural Change Workflow

When an architectural change is **explicitly authorized** by the maintainer:
1. Document affected data contracts, migration risks, and backward compatibility paths.
2. Implement necessary schema migrations in `fitnessMigration.ts` (e.g. incrementing `CURRENT_SCHEMA_VERSION`).
3. Add regression tests validating both legacy and new behavior before altering implementation.
4. Update `ARCHITECTURE.md` to reflect the new canonical owner, dependency rule, data flow, or invariant status.
5. Verify complete build and test suite passes (`npm run build`, `npx vitest run`).

---

## 10. Documentation System & Source Locations

### A. Core Consolidated Documentation System

GAINLOG enforces a consolidated 4-document core documentation system alongside `security_spec.md`. Each document has strict single-responsibility boundaries and serves as an immutable source of truth for its domain:

| Document | Role & Authority | Primary Responsibilities |
|---|---|---|
| **`PRD.md`** | Canonical Product Source of Truth | Feature requirements, target personas, 8-day cycle protocol, PR rules, UX workflows, non-goals. |
| **`ARCHITECTURE.md`** | Canonical System & Technical Contract | System map, layer hierarchy, downward dependency rules, 15 testable invariants, change protocol. |
| **`AGENTS.md`** | AI Developer Operating Contract | Mandatory reading order, 6 high-risk subsystems, stop-and-approve gating, verification checklists. |
| **`DATA_MODEL.md`** | Domain Entity & Storage Contract | TypeScript schemas, validation bounds, storage keys (`gl_database_snapshot`), migrations, Firestore model. |
| **`STATE_MACHINES.md`** | Canonical State Machine Registry | Discriminated union states, named events, legal transitions, invariants, and test mappings. |
| **`security_spec.md`** | Security & Isolation Specification | Server-side Firestore rules (`/users/{uid}/**`), client-side sanitization, account segregation. |

### B. Codebase References & Source Locations

- **Product Requirements & Features**: `PRD.md`
- **Agent Governance & Gating Rules**: `AGENTS.md`
- **Domain Lifecycles & State Machines**: `STATE_MACHINES.md`, `src/state/`
- **Data Entities, Storage Keys & Migrations**: `DATA_MODEL.md`, `src/types/fitness.ts`, `src/utils/fitnessMigration.ts`, `src/utils/migration/v1ToV2.ts`, `src/utils/migration/activeDraftMigration.ts`, `src/utils/migration/v2ToV3.ts`, `src/utils/migration/backupValidation.ts`
- **Initial Training Protocol & Workouts**: `src/types/initialData.ts`
- **Local Persistence & Durability**: `src/lib/safeStorage.ts`, `src/hooks/useFitnessData.ts`, `src/utils/fitnessMigration.ts`
- **Startup Failure Diagnostics**: `src/lib/startupDiagnostics.ts`, `src/main.tsx`
- **Canonical Fitness Calculations**: `src/utils/fitnessCalculations.ts`, `src/utils/calculations/dateHelpers.ts`, `src/utils/calculations/sanitizers.ts`
- **Derived Selectors & Indexing**: `src/utils/fitnessDerivedSelectors.ts`, `src/utils/derived/types.ts`, `src/utils/derived/helpers.ts`, `src/utils/derived/indexSelectors.ts`, `src/utils/derived/analyticsSelectors.ts`, `src/utils/historySelectors.ts`, `src/utils/sessionSelectors.ts`
- **Training Intelligence Algorithms**: `src/utils/trainingIntelligence.ts`, `src/utils/intelligence/types.ts`, `src/utils/intelligence/performanceScore.ts`, `src/utils/intelligence/insightsSelectors.ts`
- **Exercise Identity Resolution**: `src/utils/exerciseResolver.ts`
- **Cloud Synchronization & Tombstones**: `src/hooks/useFitnessSync.ts`, `src/hooks/sync/syncBackgroundRunner.ts`, `src/hooks/sync/useRealtimeSyncListeners.ts`, `src/utils/fitnessSyncHelpers.ts`, `src/utils/sync/tombstones.ts`, `src/utils/sync/mergeAndReconcile.ts`, `src/services/fitnessFirestore.ts`
- **Dashboard, Calendar & History View Modules**: `src/components/Dashboard.tsx`, `src/components/dashboard/DashboardBodyWeightSection.tsx`, `src/components/dashboard/DashboardRoutineLibrarySection.tsx`, `src/components/dashboard/DashboardTodayProtocolSection.tsx`, `src/components/dashboard/DashboardVolumeAndMilestones.tsx`, `src/components/Calendar.tsx`, `src/components/calendar/CalendarDayBreakdown.tsx`, `src/components/calendar/CalendarDayDetailPanel.tsx`, `src/components/HistoryView.tsx`, `src/components/history/HistoryMonthlyReportsSection.tsx`, `src/components/history/HistorySessionsSection.tsx`, `src/components/history/HistorySessionDetail.tsx`, `src/components/history/HistorySessionEditForm.tsx`, `src/components/history/HistoryExercisesView.tsx`
- **Session Execution Modules**: `src/components/SessionView.tsx`, `src/components/session/useSessionFocusManager.ts`, `src/components/session/useSessionCoaching.ts`, `src/components/session/useSessionCompletion.ts`, `src/components/session/sessionOrchestration.ts`, `src/components/session/SessionHeaderBar.tsx`, `src/components/session/SessionRoutinePicker.tsx`, `src/components/session/SessionSummaryScreen.tsx`, `src/components/session/SessionExerciseCard.tsx`, `src/components/session/SessionSetRow.tsx`, `src/components/session/SessionDialogs.tsx`
- **Manage Configuration & Maintenance Modules**: `src/components/ManageView.tsx`, `src/components/manage/ProgramEditor.tsx`, `src/components/manage/ProgramList.tsx`, `src/components/manage/ProgramScheduleEditor.tsx`, `src/components/manage/RoutineList.tsx`, `src/components/manage/WorkoutEditor.tsx`, `src/components/manage/workoutEditorHelpers.ts`, `src/components/manage/RoutineMetaCard.tsx`, `src/components/manage/RestDayProtocolCard.tsx`, `src/components/manage/RoutineAssignmentCard.tsx`, `src/components/manage/AddExercisePanel.tsx`, `src/components/manage/ExerciseLibrary.tsx`, `src/components/manage/ExerciseEditor.tsx`, `src/components/manage/ExerciseAlternativePicker.tsx`, `src/components/manage/PreferencesSection.tsx`, `src/components/manage/AccountSection.tsx`, `src/components/manage/DataMaintenanceSection.tsx`, `src/components/manage/BackupExportSection.tsx`, `src/components/manage/BackupImportSection.tsx`, `src/components/manage/RestorePointsSection.tsx`, `src/components/manage/DataResetSection.tsx`
- **Schedule Resolution & Unit Conversion**: `src/utils/programSchedule.ts`, `src/utils/unitConversion.ts`
- **Design Tokens & UI Primitives**: `src/styles/tokens.ts`, `src/components/ui/`
- **Security Specification**: `security_spec.md`
- **Firestore Security Rules**: `firestore.rules`
- **CI / Build Workflow**: `.github/workflows/ci.yml`
- **Android Release & Signing Configuration**: `android/app/build.gradle`
- **Performance Benchmark Test Suite**: `src/test/performanceBenchmark.test.ts`
- **Architecture Contract Verification Test**: `src/test/architectureContract.test.ts`
- **State Machine Architecture Contract Test**: `src/test/stateMachineContract.test.ts`
- **Firebase Emulator Integration Tests**: `src/test/integration/firestoreRules.integration.test.ts`, `src/test/integration/fitnessFirestore.integration.test.ts`, `src/test/integration/fitnessSync.integration.test.tsx`
- **Playwright Browser E2E Harness & Specs**: `src/test/e2e/e2eEntry.tsx`, `playwright.config.ts`, `e2e/`
- **Real-Server Browser Runtime Smoke Tests**: `playwright.runtime.config.ts`, `e2e-runtime/runtime-smoke.spec.ts`, `server.ts`
- **Android Native WebView Smoke Checklist**: `docs/testing/ANDROID_FIREBASE_SMOKE.md`

### C. Integration-Test Boundary & Execution Model
- **Strict Separation from Unit Tests**: Emulator-backed integration tests (`src/test/integration/**`), Playwright E2E specs (`e2e/**`), and real-server runtime smoke tests (`e2e-runtime/**`) are excluded from fast `npm test` (`vitest.config.ts`) and isolated under `vitest.integration.config.ts`, `playwright.config.ts`, and `playwright.runtime.config.ts`. Integration tests execute via `npm run test:integration` inside `firebase emulators:exec --project demo-gainlog --only auth,firestore`; runtime smoke tests execute via `npm run test:runtime` against compiled `dist-server/server.cjs` (`APP_MODE=production`) and `npm run dev` (`APP_MODE=development`).
- **Server Runtime Mode Contract**: `server.ts` selects serving mode exclusively from explicit `APP_MODE=development|production` (ignoring ambient `NODE_ENV`). Development mode always attaches Vite middleware; production mode serves compiled assets strictly from `dist/` (or `WEB_DIST_DIR`) and validates compiled `/assets/` references in `index.html` before listening, failing fast without source-root fallbacks.
- **Production Bundle & Emulator Safety**: `src/lib/firebase.ts` connects Auth and Firestore SDK singletons to local emulators strictly when `VITE_FIREBASE_USE_EMULATOR === 'true'` and `projectId` matches `demo-*` (ignoring `firebase-applet-config.json` and failing fast on unsafe/incomplete integration config). `e2e.html` + `src/test/e2e/e2eEntry.tsx` are served only in Vite `integration` mode for Playwright and excluded from `vite build` (`dist/`).
- **Android Coverage Scope**: CI `android-build` validates native compilation and Capacitor packaging only; Android WebView Firebase Auth/Firestore runtime flows and Android App Links (`http`/`https` `gainlog.app` with `autoVerify="true"` + Digital Asset Links + cold-start/warm-resume `adb` checks) follow `docs/testing/ANDROID_FIREBASE_SMOKE.md` against a dedicated test Firebase project and real/emulator Android target.



