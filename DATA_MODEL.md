# DATA_MODEL.md — Canonical Entity Schemas & Storage Contract for GAINLOG

> **Target Repository**: [Shahriar-Zaman/gainlog](https://github.com/shahriarzz/Shahriar-Zaman)  
> **Status**: Active Domain Contract  
> **Authority**: TypeScript definitions in `src/types/fitness.ts`, migrations in `src/utils/fitnessMigration.ts`, sanitization in `src/utils/fitnessCalculations.ts`, local persistence in `src/hooks/useFitnessData.ts`, and cloud sync in `src/services/fitnessFirestore.ts`.

---

## 1. Domain Entities & TypeScript Schemas

The canonical source of truth for all domain entities is `src/types/fitness.ts`.

### 1.1 `WorkoutType`
Canonical enumeration of supported workout categories:
```typescript
export type WorkoutType = 
  | 'push' 
  | 'pull' 
  | 'hybrid' 
  | 'rest' 
  | 'date' 
  | 'upper' 
  | 'lower' 
  | 'custom';
```

---

### 1.2 `ExerciseDefinition`, `ExerciseLoadMode`, `ExerciseTrackingMode`, `EquipmentCategory`, & `MovementPattern`
Defines an exercise in the user's library (Schema v3 canonical structure in `src/types/fitness.ts`):
```typescript
export type ExerciseLoadMode = 'external' | 'bodyweight' | 'added_load' | 'assistance';
export type ExerciseTrackingMode = 'weight_reps' | 'reps_only' | 'duration' | 'distance';
export type ExerciseLaterality = 'bilateral' | 'unilateral' | 'alternating' | 'not_applicable';

export interface ExerciseDefinition {
  id: string;
  name: string;
  aliases?: string[];
  target: string;                     // Legacy/fallback target text retained for backward display
  primaryMuscles: MuscleGroup[];
  secondaryMuscles: MuscleGroup[];
  equipment: EquipmentCategory[];
  customEquipment?: string;
  movementPattern?: MovementPattern;
  loadMode: ExerciseLoadMode;
  trackingMode: ExerciseTrackingMode;
  laterality?: ExerciseLaterality;
  instructions?: string;
  tags?: string[];
  archivedAt?: number;
  createdAt?: number;
  updatedAt?: number;
}
```

---

### 1.3 `RoutineExercise` & `SetPrescription`
Prescribes an exercise assignment within a `Routine` template (keyed in `SessionLog.sets` by `routineExerciseId`):
```typescript
export type SetType = 'warmup' | 'working' | 'drop' | 'failure' | 'amrap';

export interface SetPrescription {
  id: string;
  order: number;
  type: SetType;
  targetReps?: string;
  targetWeightKg?: number;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  targetRpe?: number;
  targetRir?: number;
  restSeconds?: number;
  tempo?: string;
}

export interface RoutineExercise {
  id: string; // routineExerciseId (unique assignment placement ID)
  exerciseDefinitionId: string;
  order: number;
  prescribedSets: number;
  prescribedReps: string;
  restSeconds?: number;
  note?: string;
  tags?: string[];
  setPrescriptions?: SetPrescription[];
  alternativeExerciseDefinitionIds?: string[];
  supersetGroupId?: string;
}
```

---

### 1.4 `CardioFinisher`
Optional cardio finisher attached to a routine template:
```typescript
export interface CardioFinisher {
  name: string;
  detail: string;
  duration: string;
}
```

---

### 1.5 `Routine` & `TrainingProgram`
Canonical Schema v3 authoring templates and program schedules:
```typescript
export interface Routine {
  id: string;
  name: string;
  badge?: string;
  description?: string;
  type: WorkoutType;
  exerciseAssignments: RoutineExercise[];
  cardio?: CardioFinisher | null;
  restNotes?: string[];
  status: 'active' | 'archived';
  createdAt: number;
  updatedAt: number;
}

export type ProgramSchedule =
  | {
      mode: 'rotation';
      anchorDate: string; // YYYY-MM-DD
      cycleLength: number;
      slots: ScheduleSlot[];
      progressionMode?: 'carry_forward' | 'strict_calendar';
    }
  | {
      mode: 'weekly';
      days: WeeklyScheduleSlot[];
    };

export interface TrainingProgram {
  id: string;
  name: string;
  description?: string;
  routineIds: string[];
  schedule: ProgramSchedule;
  status: 'active' | 'archived';
  createdAt: number;
  updatedAt: number;
}
```
*Routine Archival Invariant*: Archiving a routine (`archiveRoutine(routineId, resolutions?)`) atomically replaces or unassigns impacted active program slots and updates `routineIds` in a single snapshot commit while historical `SessionLog.routineSnapshot` records remain intact.

---

### 1.6 `SetLog`
Represents an executed set within a session:
```typescript
export interface SetLog {
  id: string;
  weight: string;            // Canonical kg numeric string (or '' if blank)
  reps: string;              // Integer reps string (or '' if blank)
  done: boolean;
  setType?: SetType;
  rpe?: number;              // Performed RPE (never auto-populated from SetPrescription.targetRpe)
  rir?: number;              // Performed RIR (never auto-populated from SetPrescription.targetRir)
  durationSeconds?: number;
  distanceMeters?: number;
  tempo?: string;
  note?: string;
}
```

---

### 1.7 `SessionLog`
Represents a recorded workout session keyed by `routineExerciseId` with immutable routine, exercise, and schedule context:
```typescript
export interface SessionLog {
  id: string;
  routineId: string;
  programId?: string;
  date: string; // YYYY-MM-DD
  sets: Record<string, SetLog[]>; // routineExerciseId -> SetLog[]
  routineSnapshot: RoutineSnapshot;
  exerciseSnapshots: Record<string, ExerciseSnapshot>;
  scheduleOccurrenceId?: string | null;
  scheduleSnapshot?: HistoricalScheduleSnapshot | null;
  complete: boolean;
  durationMinutes: number;
  migrationWarnings?: string[];
  updatedAt?: number;
}
```

---

### 1.8 `AppState`, `UserPreferences`, & `WeightLogEntry`
Tracks active program pointer, canonical user preferences, cycle compatibility anchor, and body weight logs:
```typescript
export interface UserPreferences {
  unitSystem: 'metric' | 'imperial';
  distanceUnit: 'km' | 'mi';
  defaultRestSeconds: number;
  weightIncrementKg: number;
  autoStartRestTimer?: boolean;
  showRpeRir?: boolean;
  weekStartsOn: 0 | 1;
  updatedAt?: number;
}

export interface AppState {
  activeProgramId: string | null;
  preferences: UserPreferences;
  cycleStart: string;
  cycleStartUpdatedAt?: number;
  weightLog?: Record<string, number | WeightLogEntry>;
  deletedWeightDates?: Record<string, number>;
  updatedAt?: number;
}
```

---

### 1.9 `ActiveSession` (Draft Session State)
Maintained in `src/hooks/useActiveSession.ts` to persist in-progress workout state (`gl_active_session`):
```typescript
export interface ActiveSession {
  routineId: string;
  programId?: string;
  scheduleOccurrenceId?: string | null;
  scheduleSnapshot?: HistoricalScheduleSnapshot | null;
  routineSnapshotAtStart?: Routine; // Frozen routine definition isolating active workouts from mid-session Manage edits/archival
  startTime: number;
  sessionSets: Record<string, SetLog[]>;
  exerciseOverrides?: Record<string, { exerciseDefinitionId: string; plannedExerciseDefinitionId?: string; isSubstitution?: boolean }>;
  extraExercises?: RoutineExercise[];
  completionLogId?: string;
}
```
*Durability Boundary*: Weight/reps keystrokes coalesce via a 250ms debounce (`scheduleDebouncedSave`), while session start, discrete set done/add/delete actions, `finishSession()`, `SessionView`/provider unmount, `visibilitychange: hidden`, `pagehide`, and `beforeunload` flush synchronously to `gl_active_session`.

---

### 1.10 Canonical `FitnessDatabase` vs Local Storage Wrapper

#### A. Canonical Domain / Export Payload (`FitnessDatabase`)
```typescript
export interface FitnessDatabase {
  schemaVersion: number;              // CURRENT_SCHEMA_VERSION = 3
  exportDate?: string;
  exerciseDefinitions: ExerciseDefinition[];
  programs: TrainingProgram[];
  routines: Routine[];
  logs: Record<string, SessionLog>;   // Keyed by SessionLog.id
  appState: AppState;
}
```
*Canonical Unit Invariant*: Schema v3 backups and exports always store canonical metric weights (`kg`) and distances (`meters`). Legacy `importUnitSystem` (`imperial` → `kg`) conversion runs strictly on pre-v3 (`schemaVersion < 3` / `isCanonicalV3 !== true`) backups and migrations.

#### B. Local Storage Persistence Wrapper (`VersionedFitnessSnapshot`)
```typescript
export interface FitnessDatabaseSnapshot {
  exerciseDefinitions: ExerciseDefinition[];
  programs: TrainingProgram[];
  routines: Routine[];
  logs: Record<string, SessionLog>;
  appState: AppState;
}

export interface VersionedFitnessSnapshot {
  schemaVersion: number;                    // CURRENT_SCHEMA_VERSION = 3
  timestamp: number;
  data: FitnessDatabaseSnapshot;
  lastReconciliationOperationId?: string | null;
  resetOrigin?: boolean;
}
```

---

### 1.11 Derived Analytics Entities (`FitnessIndex` Extensions)

The canonical index constructed in memory by `buildFitnessIndex()` in `src/utils/fitnessDerivedSelectors.ts` includes fine-grained muscle intelligence and workload recovery structures. These entities are **purely derived in-memory data structures** extending `FitnessIndex`; they require **zero changes to raw log storage schema, Firestore sync payloads, or migration versions**.

#### A. 15 Canonical Anatomical Groups (`MuscleGroup`)
Defined in `src/utils/muscleIntelligence.ts`:
`'chest' | 'front_delts' | 'side_delts' | 'rear_delts' | 'lats' | 'upper_back' | 'lower_back' | 'biceps' | 'triceps' | 'forearms' | 'quads' | 'hamstrings' | 'glutes' | 'calves' | 'core'`

#### B. Three-Tier Involvement Roles & Weighted Set Equivalents (WSE)
- `primary`: 1.0 WSE
- `secondary_strong`: 0.5 WSE
- `secondary_moderate`: 0.25 WSE
- Minor / Stabilizer: 0.0 WSE (excluded from attribution)

#### C. Derived Index Fields
```typescript
export interface FitnessIndex {
  // Existing canonical index fields ...
  eligibleSetRowsByDate: Record<string, number>;
  completedSessionCountByDate: Record<string, number>;
  volumeByMuscleCategoryByDate: Record<string, Record<MuscleCategory, number>>;
  setsByMuscleCategoryByDate: Record<string, Record<MuscleCategory, number>>;
  movementPatternSetsByDate: Record<string, Record<MovementPatternCategory, number>>;
  repBandPRsMap: Map<string, Partial<Record<RepBandKey, RepBandPRRecord>>>;
  nonExternalProgressionByExercise: Map<string, NonExternalProgressionPoint[]>;
  muscleStimulusByDate: Record<string, Record<MuscleGroup, number>>;
  muscleAttributionCoverageByDate: Record<string, AttributionCoverageCounts>;
  lifetimeLastTrainedDateByMuscle: Record<MuscleGroup, string | null>;
}

export interface AttributionCoverageCounts {
  curatedSets: number;
  inferredSets: number;
  unclassifiedSets: number;
  totalEligibleSets: number; // Denominator invariant: each completed set counted exactly once
}
```

#### D. Derived PR Attribution (`PREvent`)
Defined in `src/utils/trainingIntelligence.ts`:
- `calculatePREvents(index, todayStr)` evaluates external-load exercises only and stamps each generated `PREvent` with `logId?: string` identifying the exact session log where the milestone occurred.
- `partitionSessionPREvents()` matches PRs to sessions strictly by `logId` when present; legacy unkeyed events fall back to matching `date` only when that date contains a single eligible completed session.

---

### 1.12 UI Navigation & Tab State (`src/types/tabViewState.ts`)
Transient in-memory view state preserved across primary tab transitions without changing persisted schemas:
- `HistoryNavigationTarget`: `{ date?: string; logId?: string; exerciseDefinitionId?: string; searchQuery?: string; view?: 'sessions' | 'exercises' }`
- `HistoryTabState`: Preserves `activeView` (`'sessions' | 'exercises'`), independent `search` and `exerciseSearch`, `expandedDate`, `selectedExKey`, `activeMonthTab`, `showMonthlyReports`, `showAllSessions`, `selectedExerciseId`, `chartRange` (`'30d' | '90d' | 'all'`), `chartMetric`, `muscleFilter`, `workoutTypeFilter`, `frequencyFilter` (`'all' | '4plus' | '1to3' | '0'`), and `exerciseSort` (`'recent' | 'frequent' | 'az'`).
- `AnalyticsTabState`: Preserves `timeRange`, `muscleMetric`, `selected1RMExerciseId`, `currentHeatmapMonth`, and optional `weeklyTrendMetric` (`'volume' | 'category' | 'sets' | 'sessions'`).


---

## 2. Field Invariants & Sanitization Bounds

All inputs passing through JSON imports, network responses, and data mutations are validated via pure sanitization functions in `src/utils/fitnessCalculations.ts`:

### 2.1 Verified Sanitization Functions & Bounds

| Field / Attribute | Target Type | Valid Range / Parsing Rules | Sanitization Function | Fallback / Behavior |
|---|---|---|---|---|
| **Weight** | `string` (in `SetLog`) | `0 <= weight <= 5,000` (numeric string or finite number, regex `/^\d+(\.\d+)?$/`) | `parseStrictWeight()` | Rejects negative, non-numeric (e.g. `'12abc'`), and `> 5,000`. Sets invalid values to `''`. |
| **Reps** | `string` (in `SetLog`) | `0 <= reps <= 1,000` (integer only, regex `/^\d+$/`) | `parseStrictReps()` | Rejects decimals (e.g. `'5.5'`), negative, and non-numeric. Sets invalid values to `''`. |
| **Workout Sets** | `number` | `1 <= sets <= 50` (integer) | `sanitizeWorkoutSetCount()` / `sanitizeWorkout()` / `canonicalizeWorkoutExercise()` | Decimals are floored if within `1..50`; non-finite, boolean, non-numeric, or out-of-range defaults to `3`. |
| **Workout Reps / Rest** | `string` | Freeform prescription string | `sanitizeWorkout()` | Default reps: `'10–12'`; default rest: `'90s'`. |
| **Workout Type** | `WorkoutType` | Must match `'push' \| 'pull' \| 'hybrid' \| 'rest' \| 'date' \| 'upper' \| 'lower' \| 'custom'` | `sanitizeWorkout()` | Invalid or unlisted types normalize to `'custom'`. |
| **Cycle Day** | `number \| null` | Integer `1 <= cycleDay <= 8`, or `null` | `sanitizeWorkout()` | Out-of-range or non-integer becomes `null`. |
| **Session Duration** | `number` | Finite number `>= 0` (integer minutes) | `sanitizeSessionLog()` | `Math.floor(durationMin)`. Negative or non-finite defaults to `0`. |
| **Session Date** | `string` | Regex `/^\d{4}-\d{2}-\d{2}$/`, valid calendar date via `isValid(parseISO())` | `sanitizeSessionLog()` | Invalid date becomes empty string `''` (never silently defaults to today). |
| **Strict Booleans (`complete`, `done`, `isCore`)** | `boolean` | Strictly boolean `=== true` | `parseStrictBoolean()` | Non-boolean truthy values (`"false"`, `"0"`, `"yes"`, `1`) evaluate strictly to `false`; `complete` also forces `false` if `id`, `workoutId`, or `date` is invalid. |
| **Exercise Definition** | `ExerciseDefinition` | `id`, `name`, `target`, `equipment`, `instructions`, optional `loadMode`, optional `movementPattern` | `sanitizeExerciseDefinition()` | `name` defaults to `'Exercise'`, `target` defaults to `'General'`. Invalid `loadMode`/`movementPattern` strings are omitted (never written as `undefined`). Non-`'external'` load modes contribute `0` to standard barbell tonnage (`calculateSetVolume`) and external-load e1RM PR tracking. |
| **Updated Timestamp** | `number` | Finite number `>= 0` | All sanitizers | Coerced to `0` (except omitted `WeightLogEntry.updatedAt`, which remains `undefined` to preserve legacy `AppState.updatedAt` fallback). |

### 2.2 Boundary A: Import & Migration Validation (`src/utils/fitnessMigration.ts`)
- **JSON Structure Check**: `validateAndSanitizeFitnessData(parsed)` checks that `parsed` is a non-null object and not an array. Non-JSON text or malformed structures return `{ success: false, message: 'Invalid JSON file structure.' }`.
- **Schema Version Gating**: Inspects `parsed.schemaVersion ?? parsed.version` (defaults to 1). If `version > CURRENT_SCHEMA_VERSION` (`version > 3`, defined in `src/types/fitness.ts`), the importer strictly rejects the file with an explicit error message requiring an app update.
- **Payload Shape Detection**:
  - If `version === 3` (`CURRENT_SCHEMA_VERSION`): validates/sanitizes `exerciseDefinitions`, `programs`, `routines`, `logs`, and `appState` directly.
  - If `version === 2` and `Array.isArray(parsed.exerciseDefinitions)`: migrates through `migrateV2ToV3()` into canonical v3 `programs`/`routines`/`logs`.
  - If `Array.isArray(parsed.workouts)`: treats as legacy v1 backup and passes through `migrateV1ToV2()` followed by `migrateV2ToV3()`.
  - If no recognized shape exists, rejects with an unrecognized backup format error.
- **Normalization & Sanitization**:
  - Every workout exercise is passed through `canonicalizeWorkoutExercise()`.
  - Every session log is passed through `sanitizeSessionLog()`.
  - `appState.cycleStart` is normalized; legacy `bodyWeightLogs` arrays are mapped to `weightLog` dictionaries.
- **Orphan Reference Healing**: Maps all exercise definitions. If a workout or log references an unknown `exerciseDefinitionId`, a fallback definition is synthesized (`name: 'Exercise'`, `target: 'General'`) to prevent dangling foreign keys.
- **Built-in Exercise Metadata Backfill**: `backfillBuiltInExerciseDefinitions()` in `src/utils/exerciseResolver.ts` runs during `migrateV1ToV2()` and `loadInitialFitnessData()`, backfilling missing `movementPattern` and `loadMode` defaults from `INITIAL_EXERCISE_DEFINITIONS` when a saved exercise ID matches a built-in exercise (and target agrees for target-sensitive fields), without overwriting custom user overrides or existing valid metadata.
- **Unenforced Import Boundaries**: Freeform string fields (`instructions`, `notes`, `restNotes`) are not length-capped or sanitized for markup; non-standard workout IDs are preserved as strings without UUID validation.

### 2.3 Boundary B: Local Persistence & Storage Validation (`src/hooks/useFitnessData.ts`)
- **Runtime vs Compile-Time Reality**: TypeScript interfaces (`ExerciseDefinition`, `Workout`, `SessionLog`) provide **compile-time checking only**. At runtime, JavaScript state updates (`setWorkouts`, `setLogs`) do not perform automated schema validation on internal memory mutations.
- **Write Path Validation**: `persistFitnessDatabase()` does not re-sanitize the database on every write; it assumes upstream mutations were sanitized at the action boundary (`addLog`, `finishSession`). It stringifies the current in-memory state and performs staged writing with read-back verification.
- **Read Path Validation**: `loadInitialFitnessData()` runs `validateSnapshotStructure(candidate)`:
  - Validates `schemaVersion` is a positive finite number `<= CURRENT_SCHEMA_VERSION`.
  - Checks top-level array/object types: `Array.isArray(exerciseDefinitions)`, `Array.isArray(workouts)`, `typeof logs === 'object'`, `typeof appState === 'object'`.
  - Performs shallow item checks: confirms every definition has `typeof d.id === 'string'` and `typeof d.name === 'string'`; every workout has `typeof w.id === 'string'` and `typeof w.name === 'string'`.
  - Does **not** validate deep nested log sets or weight numbers during snapshot load; deep log sanitization occurs downstream via `migrateV1ToV2()`.
- **Corruption Quarantine**: If JSON parsing fails or `validateSnapshotStructure()` returns null, the raw string is saved to `gl_corrupt_snapshot_backup`, and the loader falls back to `gl_snapshot_staging`, then discrete keys.

### 2.4 Boundary C: Cloud Synchronization & Firestore Rules (`src/services/fitnessFirestore.ts`, `firestore.rules`)
- **Client-Side Outbound (Write)**: Writes in-memory documents directly (`saveExerciseDefinition`, `saveWorkout`, `saveLog`, `saveAppState`). `saveLog` strips the `id` field from the body because the Firestore document ID is the log ID.
- **Client-Side Inbound (Read)**:
  - `getExerciseDefinitions()` passes each document through `sanitizeExerciseDefinition()`.
  - `getWorkouts()` passes each document through `sanitizeWorkout()`.
  - `getLogs()` passes each document through `sanitizeSessionLog()`.
  - `getAppState()` passes the Firestore root document through `sanitizeAppState()`.
  - Real-time snapshot listeners pass individual changes through their respective entity sanitizers.
- **Server-Side Security Rules Responsibilities (`firestore.rules`)**:
  - Enforces authenticated access (`request.auth != null`).
  - Enforces strict user isolation: a user can only read or write under `/users/{userId}/**` where `request.auth.uid == userId`.
  - Denies deletion of root user profile documents (`allow delete: if false;`).
  - **Unenforced Server-Side Boundaries**: `firestore.rules` does **NOT** validate document schemas, property names, data types, biological numeric limits, or orphan relationships. Server-side rules enforce identity and access control; data validity is strictly the client's responsibility.

### 2.5 Inferred & Unverified Constraints (Explicit Labels)
- **String Length Limits**: The code trims notes and names (`.trim()`), but does **not** enforce fixed maximum character truncation (e.g. no hard 500-character cap in code). Length limits are documentation guidelines, not active code-enforced boundaries.
- **RPE (Rate of Perceived Exertion)**: RPE is **not** an active field in canonical `SetLog` or `SessionLog`. It is supported only in `RawSetLog` as an optional input during migration and is not persisted in v2.

---

## 3. Storage Key Registry & Persistence Lifecycle

All local persistence in GAINLOG is managed across browser `localStorage` and IndexedDB (`gainlog_backups_db`, `DB_VERSION = 2`).

### Real Storage Key Registry (`localStorage`)

| Storage Key | Lifecycle & Ownership | Contents | Authoritative Source |
|---|---|---|---|
| **`gl_database_snapshot`** | Primary Canonical Store | JSON string of `VersionedFitnessSnapshot` (`{ schemaVersion: 3, timestamp, data }`) | `src/hooks/useFitnessData.ts` |
| **`gl_snapshot_staging`** | Snapshot Staging and Recovery Buffer | Staged JSON string written and verified before removing staging | `src/hooks/useFitnessData.ts` |
| **`gl_pre_v3_migration_backup`** | Pre-v3 Upgrade Backup | Verified read-back snapshot preserved before upgrading pre-v3 local storage to Schema v3 | `src/utils/fitnessMigration.ts` (`src/utils/migration/v2ToV3.ts`) |
| **`gl_corrupt_snapshot_backup`** | Quarantine Buffer | Quarantined JSON backup of corrupted/invalid snapshot detected during boot | `src/utils/fitnessMigration.ts` |
| **`gl_exercise_definitions`** | Discrete Mirror Key | JSON array of `ExerciseDefinition[]` | `src/hooks/useFitnessData.ts` |
| **`gl_programs`** | Discrete Mirror Key | JSON array of `TrainingProgram[]` | `src/hooks/useFitnessData.ts` |
| **`gl_routines`** | Discrete Mirror Key | JSON array of `Routine[]` | `src/hooks/useFitnessData.ts` |
| **`gl_workouts`** | Legacy Mirror Key | JSON array of legacy `Workout[]` (pre-v3 migration fallback) | `src/utils/fitnessMigration.ts` (`src/utils/migration/v1ToV2.ts`) |
| **`gl_logs`** | Discrete Mirror Key | JSON object of `Record<string, SessionLog>` | `src/hooks/useFitnessData.ts` |
| **`gl_state`** | Discrete Mirror Key | JSON object of `AppState` | `src/hooks/useFitnessData.ts` |
| **`gl_schema_version`** | Discrete Mirror Key | String representation of schema version (`"3"`) | `src/hooks/useFitnessData.ts` |
| **`gl_active_session`** | Active Workout Draft | JSON string of `ActiveSession` (`{ routineId, routineSnapshotAtStart, scheduleOccurrenceId, scheduleSnapshot, startTime, sessionSets }`) | `src/hooks/useActiveSession.ts` |
| **`gl_auto_backups`** | Legacy Checkpoint Vault (Migrated) | Legacy `AutoBackupEntry[]` retained until atomic IndexedDB migration commits (`migrateLegacyLocalStorageBackups()`) | `src/utils/fitnessBackupDb.ts` |
| **`gl_auto_backups_meta`** | Checkpoint Metadata Summary | Lightweight checkpoint metadata (`timestamp`, `desc`, `changeType`) synced after durable IndexedDB writes | `src/hooks/useFitnessBackups.ts` |
| **`gl_deleted_ids_${uid}`** | Scoped Sync Tombstones | JSON object `{ defs: string[], programs: string[], routines: string[], workouts: string[], logs: string[], weightDates: string[] }` partitioned by UID and retained across logout/switch | `src/utils/fitnessSyncHelpers.ts` (`src/utils/sync/tombstones.ts`) |
| **`gl_deleted_ids_anon`** | Unauthenticated Tombstones | JSON object of tombstones for unauthenticated/offline sessions (cleared on login) | `src/utils/fitnessSyncHelpers.ts` (`src/utils/sync/tombstones.ts`) |
| **`gl_deleted_ids`** | Legacy Fallback Tombstones | Fallback tombstone key for backward compatibility | `src/utils/fitnessSyncHelpers.ts` (`src/utils/sync/tombstones.ts`) |

### IndexedDB Stores (`gainlog_backups_db`, `DB_VERSION = 2`)

| Object Store | Key Path | Contents & Lifecycle | Authoritative Source |
|---|---|---|---|
| **`auto_backups`** | `timestamp` | Up to 8 `AutoBackupEntry` snapshots; opened via single-flight `openBackupDb()` and gated by `initializationPromiseRef` hydration barrier | `src/utils/fitnessBackupDb.ts`, `src/hooks/useFitnessBackups.ts` |
| **`pending_cloud_sync`** | `uid` | Durable write-ahead `PendingCloudReconciliation` record (`{ uid, kind, snapshot, sourceTimestamp, sourceId, createdAt, status: 'pending' \| 'retrying' \| 'failed', lastError, operationId, baselineFingerprint }`) persisted BEFORE local commit and cloud writes on restore/import; cleared per UID strictly via `clearPendingCloudReconciliationFromDb(uid)` (never wiped by `clearBackupCheckpointsFromDb()`; full clear available via `clearAllPendingCloudReconciliationsFromDb()`) | `src/utils/fitnessBackupDb.ts`, `src/hooks/useFitnessBackups.ts` |

### Removed & Non-Existent Keys
- GAINLOG does **not** read or write `gl_theme`, `gl_auth_cache`, or `gl_migration_backup`.
- Discrete keys are strictly `gl_exercise_definitions` (not `gl_exercises`) and `gl_state` (not `gl_app_state`).

---

## 4. Durability, Staging & Crash Recovery Contract

### A. Staged Snapshot Write and Recovery Protocol (`persistFitnessDatabase`)
1. Serialize `VersionedFitnessSnapshot` to JSON.
2. Write serialized string to `gl_snapshot_staging`.
3. Write serialized string to canonical key `gl_database_snapshot`.
4. Verify write by reading `localStorage.getItem('gl_database_snapshot') === serialized`.
5. Only after verification succeeds, delete `gl_snapshot_staging`.
6. Best-effort mirror data to discrete keys (`gl_exercise_definitions`, `gl_workouts`, `gl_logs`, `gl_state`, `gl_schema_version`). Discrete key mirroring failure is caught and non-fatal.
7. If an error occurs (e.g. storage quota exceeded during canonical write), `gl_snapshot_staging` is **not deleted**, preserving the staged data for boot recovery.

### B. Startup Recovery Protocol (`loadInitialFitnessData`, `inspectLocalFitnessStorage`)
1. **Safe Storage Access Guard**: All `localStorage` host access, reads, writes, and removals route through `src/lib/safeStorage.ts`. `inspectLocalFitnessStorage()` distinguishes `'storage_unavailable' | 'missing' | 'valid' | 'corrupt' | 'staging_recoverable'`, and `readCanonicalSnapshotEnvelope()` reports `{ status: 'storage_unavailable', error }` if reading fails. Inaccessible storage (`SecurityError` on `window.localStorage` getter, `getItem`, or unverified first-install write) throws `SafeStorageError` immediately to `ErrorBoundary` / `ErrorFallback` instead of treating storage as an empty first install, overwriting existing keys, or entering a silent memory-only mode.
2. **Canonical Check**: Inspect `gl_database_snapshot`. If JSON parses and `validateSnapshotStructure()` passes, migrate/return data.
3. **Quarantine on Failure**: If parsing or validation fails, copy the corrupted raw value to `gl_corrupt_snapshot_backup`.
4. **Staging Recovery**: If canonical snapshot is missing or corrupted, inspect `gl_snapshot_staging`. If valid, promote it to `gl_database_snapshot`, delete staging, and return recovered data.
5. **Discrete Key Fallback**: If neither snapshot nor staging is valid, attempt recovery by parsing discrete keys (`gl_exercise_definitions`, `gl_workouts`, `gl_logs`, `gl_state`).
6. **Fresh Install Seed**: Only when all storage reads succeed and all core keys are absent (`missing`), initialize initial seed data from `src/types/initialData.ts`, write and verify `gl_database_snapshot`, and commit discrete mirrors.

### C. Atomicity Reality
Browser `localStorage` does **not** provide multi-key atomic transactions. The two-phase staging ensures that the single canonical snapshot (`gl_database_snapshot`) is verified before clearing staging. Discrete mirror keys are maintained sequentially on a best-effort basis and must never be treated as the authoritative primary store.

---

## 5. Backup, Export & Import Contract

### 5.1 Export JSON Format (Legacy v2 Reference Shape)
Current exports generated by `exportBackup()` in `src/hooks/useFitnessBackups.ts` emit `schemaVersion: 3` (`CURRENT_SCHEMA_VERSION` with `programs`, `routines`, `routineId`, `exerciseAssignments`, and `exerciseSnapshots`). The example below documents the retained legacy v2 import compatibility shape:
```json
{
  "schemaVersion": 2,
  "exportDate": "2026-10-13T01:00:00.000Z",
  "exerciseDefinitions": [
    {
      "id": "bench_press",
      "name": "Barbell Bench Press",
      "target": "Chest",
      "equipment": "Barbell",
      "instructions": "Retract scapulae and press to lockout.",
      "tags": ["compound", "push"],
      "updatedAt": 1776000000000
    }
  ],
  "workouts": [
    {
      "id": "push_a",
      "name": "Push A",
      "badge": "PUSH",
      "type": "push",
      "cycleDay": 1,
      "isCore": true,
      "exercises": [
        {
          "exerciseDefinitionId": "bench_press",
          "sets": 3,
          "reps": "8–10",
          "rest": "90s",
          "note": "",
          "tags": []
        }
      ],
      "cardio": null,
      "restNotes": [],
      "updatedAt": 1776000000000
    }
  ],
  "logs": {
    "log-uuid-1": {
      "id": "log-uuid-1",
      "workoutId": "push_a",
      "date": "2026-10-12",
      "sets": {
        "bench_press": [
          { "id": "set_0", "weight": "80", "reps": "10", "done": true },
          { "id": "set_1", "weight": "80", "reps": "8", "done": true }
        ]
      },
      "complete": true,
      "durationMinutes": 45,
      "updatedAt": 1776000000000
    }
  },
  "appState": {
    "cycleStart": "2026-10-01",
    "weightLog": {
      "2026-10-12": { "weight": 78.5, "updatedAt": 1776000000000 }
    },
    "updatedAt": 1776000000000
  }
}
```

### 5.2 Import & Migration Behavior (`importBackup`)
1. **JSON Parsing**: Validates valid JSON structure; rejects non-object or array root payloads.
2. **Schema Version Detection**: Inspects `parsed.schemaVersion ?? parsed.version` (defaults to 1 if omitted).
3. **Version Rejection**: If `version > CURRENT_SCHEMA_VERSION` (`version > 3`, defined in `src/types/fitness.ts`), the import fails cleanly with an unsupported version message.
4. **V1 Legacy Normalization**: If `version === 1` or `workouts` array is present without `exerciseDefinitions`, `migrateV1ToV2()` extracts exercise definitions directly from workout exercises.
5. **Orphan Reference Protection**: If a workout or log references an `exerciseDefinitionId` missing from `exerciseDefinitions`, a fallback definition is synthesized (`name: 'Exercise'`, `target: 'General'`) to prevent broken foreign-key relationships.
6. **Pre-Import Checkpoint (Hydration-Gated)**: After awaiting initial IndexedDB hydration (`ensureHydrated()`), a pre-import checkpoint snapshot is durably written and pruned in `auto_backups` (`changeType: 'manual'`, `desc: 'Pre-Import Savepoint'`) before local state mutates.
7. **Write-Ahead Cloud Reconciliation & Restore / Import Tombstone Policy**:
   - Unauthenticated restore/import clears anonymous tombstones only (`clearDeletedIdsTracker()`).
   - Authenticated restore/import creates and persists a `PendingCloudReconciliation` (`status: 'pending'`, unique `operationId`, deterministic `baselineFingerprint`) in IndexedDB (`pending_cloud_sync`) **before** committing the restored snapshot locally (`reconciliationOperationId: operationId`, verifying `commitFitnessSnapshot()?.success === true`) and starting cloud writes. If write-ahead persistence fails, cloud writes do not execute and local commit recovery is gated so retryable metadata or explicit error feedback is returned. If local commit fails, pending-record cleanup is attempted cleanly while preserving the pre-operation checkpoint (if cleanup also fails, the pending record remains retryable on next run).
   - If cloud writes fail or the app restarts before/during local commit or cloud writes, `'pending'` / `'failed'` metadata and `gl_deleted_ids_${uid}` remain intact. `retryPendingCloudSync()` reads both the pending record and `readCanonicalSnapshotEnvelope()` before touching Firestore: if `lastReconciliationOperationId === operationId`, it skips local overwrite; if the current local snapshot matches `baselineFingerprint` or `resetOrigin === true`, it safely commits the pending snapshot locally and verifies `commitResult.success === true`; if local state matches neither, it preserves the newer local edits and returns a recoverable conflict instead of overwriting them. Cloud writes and `clearPendingCloudReconciliationFromDb(uid)` proceed only after local state is verified, after which stale UID tombstones are cleared. During background sync, Step 0 aborts before deleting cloud docs if `getPendingCloudReconciliationFromDb(uid)` fails without a valid same-UID/generation cache, and `filterTombstonesExcludingSnapshot()` shields records present in the pending snapshot from premature deletion.
8. **Active Session Preservation**: `importBackup()` updates `exerciseDefinitions`, `workouts`, `logs`, and `appState`, but does **not** clear or overwrite `gl_active_session`. An in-progress workout draft remains preserved in localStorage.

---

## 6. Cloud Firestore Data Model & Sync Contract

When authenticated via Firebase Auth, GAINLOG synchronizes training data with Cloud Firestore.

### 6.1 Document & Subcollection Hierarchy
All user data is strictly scoped under `/users/{userId}`:
```
/users/{userId}                                     (Root user document: stores AppState fields)
  ├── activeProgramId: string | null                (Active TrainingProgram document ID or null)
  ├── preferences: UserPreferences                  (Unit, distance, increment, rest, weekStartsOn)
  ├── cycleStart: string                            (YYYY-MM-DD compatibility anchor)
  ├── cycleStartUpdatedAt?: number                  (Epoch milliseconds isolated from weight updates)
  ├── weightLog: map<string, number | map>          (date -> weight in kg or { weight, updatedAt? })
  ├── deletedWeightDates?: map<string, number>      (date -> canonical cloud deletion epoch milliseconds)
  ├── updatedAt: number                             (Epoch milliseconds)
  │
  ├── /exerciseDefinitions/{exerciseDefId}          (Subcollection: ExerciseDefinition documents)
  │     ├── id, name, aliases, target, primaryMuscles, secondaryMuscles, equipment, loadMode, trackingMode, laterality, instructions, tags, archivedAt, createdAt, updatedAt
  │
  ├── /programs/{programId}                         (Subcollection: TrainingProgram documents)
  │     ├── id, name, description, routineIds, schedule, status, createdAt, updatedAt
  │
  ├── /routines/{routineId}                         (Subcollection: Routine documents)
  │     ├── id, name, badge, description, type, exerciseAssignments, cardio, restNotes, status, createdAt, updatedAt
  │
  ├── /workouts/{workoutId}                         (Legacy schema-v2 subcollection: read-only migration path)
  │
  └── /logs/{logId}                                 (Subcollection: SessionLog documents)
        ├── routineId, programId, date, sets, routineSnapshot, exerciseSnapshots, scheduleOccurrenceId, scheduleSnapshot, complete, durationMinutes, migrationWarnings, updatedAt
        (Note: log.id is omitted from document body; Firestore doc ID represents id)
```

*Architectural Boundary Note*: `AppState` is stored directly on the root user document `/users/{userId}`, **not** in a separate subcollection (`/users/{userId}/appState/current` does not exist).

### 6.2 Cloud Sync Protocols & Invariants
1. **Batch Chunking**: `commitBatchOperations` chunks all batch writes and deletes to **400 operations per batch** (under Firestore's 500-operation limit).
2. **Deterministic Conflict Resolution (`resolveLocalCloudRecord`)**:
   - Compares integer millisecond timestamps (`local.updatedAt` vs `cloud.updatedAt`).
   - If `local.updatedAt > cloud.updatedAt`: Local record uploaded to cloud (`winner: 'local'`).
   - If `cloud.updatedAt > local.updatedAt`: Cloud record replaces local (`winner: 'cloud'`).
   - If timestamps are equal: If stringified content matches, considered equal. If content differs, **local wins** as tie-breaker (`winner: 'local'`) and is uploaded to cloud.
3. **Tombstones & Resurrection Prevention**:
   - Deletions in local UI register IDs/dates in `gl_deleted_ids_${uid}` (`{ defs: [], workouts: [], logs: [], weightDates: {} }`).
   - Deleting an individual weight date also persists `appState.deletedWeightDates[date]` locally and in Firestore while removing `weightLog.<date>` via `deleteField()` (`deleteBodyWeightFields()`). Clearing `gl_deleted_ids_${uid}.weightDates` after cloud sync does NOT delete `deletedWeightDates.<date>`, so offline devices reconnecting later continue to observe the deletion marker (`<= deletedAt` and legacy un-timestamped entries remain suppressed unless a deliberate re-log carries an explicit weight timestamp `> deletedAt`, which resolves `deletedWeightDates.<date>` atomically via `deleteField()`).
   - `readDeletedIdsTracker()` and `saveDeletedIdsTracker()` return explicit read/write status; cloud reconciliation aborts safely if tombstone storage is unreadable, corrupt, or fails to persist.
   - Sync purges queued tombstones from Firestore first.
   - Incoming cloud records or deleted weight dates matching active tombstones or deletion markers are filtered out immediately, preventing deleted items from resurrecting.
4. **Retry & Network Awareness**:
   - On initial connection failure, background sync retries up to 3 times with exponential backoff (2000 ms, 4000 ms).
   - If `navigator.onLine === false` or Firestore reports `unavailable`, retry pauses and waits for the `window` `'online'` event.
   - `isSyncingRef` mutex prevents concurrent sync passes; `queuedSyncRef` ensures that rapid consecutive local mutations trigger one consolidated follow-up sync for the active UID/generation.
5. **Account Isolation & Sign-Out**:
   - When switching accounts (`prevUid !== currentUid`) or signing out (`logout()`), **UID-scoped tombstones (`gl_deleted_ids_${uid}`) are preserved** per UID so offline deletions still propagate when that user signs in again. Only unauthenticated tombstones (`gl_deleted_ids_anon`) are cleared when entering an authenticated account from anonymous mode.
   - `resetToDefaultData()` in `useFitnessData.ts` wipes snapshot/discrete keys (`gl_database_snapshot`, `gl_snapshot_staging`, `gl_exercise_definitions`, `gl_workouts`, `gl_logs`, `gl_state`) and re-seeds fresh default data, `clearActiveSession()` removes `gl_active_session`, `FitnessContext.tsx` / `useFitnessSync.ts` own clearing anonymous/legacy tombstones (`gl_deleted_ids_anon` / `gl_deleted_ids`), and `FitnessContext` awaits `clearAutoBackupsForAccountReset()` (which clears `gl_auto_backups`, `gl_auto_backups_meta`, and IndexedDB `auto_backups` via `clearBackupCheckpointsFromDb()` while leaving per-UID `pending_cloud_sync` records intact). If reset fails, `useFitnessSync` fences the incoming account (`accountResetStatus: 'failed'`, `retryAccountReset()`) rather than publishing mixed state.
