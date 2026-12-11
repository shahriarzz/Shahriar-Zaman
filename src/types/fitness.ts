export type WorkoutType = 'push' | 'pull' | 'hybrid' | 'rest' | 'date' | 'upper' | 'lower' | 'custom';

export type ExerciseLoadMode = 'external' | 'bodyweight' | 'added_load' | 'assistance';

export type ExerciseTrackingMode = 'weight_reps' | 'reps_only' | 'duration' | 'distance';

export type ExerciseLaterality = 'bilateral' | 'unilateral' | 'alternating' | 'not_applicable';

export type EquipmentCategory =
  | 'barbell'
  | 'dumbbell'
  | 'cable'
  | 'machine'
  | 'kettlebell'
  | 'bodyweight'
  | 'band'
  | 'smith_machine'
  | 'trap_bar'
  | 'ez_bar'
  | 'plate'
  | 'cardio_machine'
  | 'other';

export type MuscleGroup =
  | 'chest'
  | 'front_delts'
  | 'side_delts'
  | 'rear_delts'
  | 'lats'
  | 'upper_back'
  | 'lower_back'
  | 'biceps'
  | 'triceps'
  | 'forearms'
  | 'quads'
  | 'hamstrings'
  | 'glutes'
  | 'calves'
  | 'core';

export type MovementPattern =
  | 'horizontal_push'
  | 'vertical_push'
  | 'horizontal_pull'
  | 'vertical_pull'
  | 'squat'
  | 'hinge'
  | 'lunge'
  | 'carry'
  | 'core_stability'
  | 'rotation';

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

export interface ExerciseDefinition {
  id: string;
  name: string;
  aliases?: string[];
  /** Legacy free-text target retained for fallback display and migration traceability */
  target: string;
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

export interface RoutineExercise {
  id: string;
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

/** Display-only merged view of RoutineExercise + ExerciseDefinition without mutating persisted scopes */
export interface ResolvedRoutineExercise {
  id: string; // RoutineExercise.id
  routineExerciseId: string;
  exerciseDefinitionId: string;
  order: number;
  prescribedSets: number;
  prescribedReps: string;
  restSeconds: number;
  note: string;
  assignmentTags: string[];
  setPrescriptions?: SetPrescription[];
  alternativeExerciseDefinitionIds?: string[];
  supersetGroupId?: string;
  name: string;
  aliases: string[];
  target: string;
  primaryMuscles: MuscleGroup[];
  secondaryMuscles: MuscleGroup[];
  equipment: EquipmentCategory[];
  customEquipment?: string;
  movementPattern?: MovementPattern;
  loadMode: ExerciseLoadMode;
  trackingMode: ExerciseTrackingMode;
  laterality?: ExerciseLaterality;
  instructions: string;
  globalTags: string[];
  archivedAt?: number;
  /** Display-only combined tags (never write back to global or assignment entities) */
  tags: string[];
  isUnknown?: boolean;
}

export interface CardioFinisher {
  name: string;
  detail: string;
  duration: string;
}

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

export type ScheduleSlotKind = 'routine' | 'rest' | 'recovery';

export interface ScheduleSlot {
  position: number; // 1..cycleLength
  kind: ScheduleSlotKind;
  routineId?: string | null;
  label?: string;
  note?: string;
}

export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sun .. 6 = Sat

export interface WeeklyScheduleSlot {
  weekday: WeekdayIndex;
  kind: ScheduleSlotKind | 'unassigned';
  routineId?: string | null;
  label?: string;
  note?: string;
}

export type RotationProgressionMode = 'carry_forward' | 'strict_calendar';

export type ProgramSchedule =
  | {
      mode: 'rotation';
      anchorDate: string; // YYYY-MM-DD
      cycleLength: number;
      slots: ScheduleSlot[];
      progressionMode?: RotationProgressionMode;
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

export interface SetLog {
  id: string;
  weight: string;
  reps: string;
  done: boolean;
  setType?: SetType;
  rpe?: number;
  rir?: number;
  durationSeconds?: number;
  distanceMeters?: number;
  tempo?: string;
  note?: string;
}

export interface RoutineSnapshot {
  name: string;
  type: WorkoutType;
  badge?: string;
  description?: string;
}

export interface ExerciseSnapshot {
  routineExerciseId: string;
  exerciseDefinitionId: string;
  plannedExerciseDefinitionId?: string;
  isSubstitution?: boolean;
  name: string;
  primaryMuscles: MuscleGroup[];
  secondaryMuscles: MuscleGroup[];
  equipment: EquipmentCategory[];
  customEquipment?: string;
  movementPattern?: MovementPattern;
  loadMode?: ExerciseLoadMode;
  trackingMode?: ExerciseTrackingMode;
  laterality?: ExerciseLaterality;
  target?: string;
  metadataIncomplete?: boolean;
}

export interface HistoricalScheduleSnapshot {
  programId?: string;
  programName?: string;
  mode?: ProgramSchedule['mode'];
  schedulePosition?: number | null;
  weekday?: WeekdayIndex;
  kind?: ScheduleSlotKind | 'unassigned';
  expectedRoutineId?: string | null;
  expectedRoutineName?: string;
  wasScheduledDay?: boolean;
  wasScheduledRoutineMatch?: boolean;
  label?: string;
}

export interface SessionLog {
  id: string;
  routineId: string;
  programId?: string;
  date: string; // YYYY-MM-DD
  sets: Record<string, SetLog[]>; // routineExerciseId -> SetLog[]
  routineSnapshot: RoutineSnapshot;
  exerciseSnapshots: Record<string, ExerciseSnapshot>; // routineExerciseId -> ExerciseSnapshot
  scheduleOccurrenceId?: string | null;
  scheduleSnapshot?: HistoricalScheduleSnapshot | null;
  complete: boolean;
  durationMinutes: number;
  migrationWarnings?: string[];
  updatedAt?: number;
}

export interface WeightLogEntry {
  weight: number; // Always canonical kg
  updatedAt?: number;
}

export type UnitSystem = 'metric' | 'imperial';
export type DistanceUnit = 'km' | 'mi';

export interface UserPreferences {
  unitSystem: UnitSystem;
  defaultRestSeconds: number;
  weightIncrementKg: number;
  distanceUnit: DistanceUnit;
}

export interface AppState {
  activeProgramId: string | null;
  preferences: UserPreferences;
  /** Compatibility/migration anchor mirror; canonical rotation anchor lives on active program schedule */
  cycleStart?: string;
  cycleStartUpdatedAt?: number;
  weightLog?: Record<string, number | WeightLogEntry>; // date -> kg or { weight, updatedAt }
  deletedWeightDates?: Record<string, number>;
  updatedAt?: number;
}

export const CURRENT_SCHEMA_VERSION = 3;

export interface FitnessDatabase {
  schemaVersion: number;
  exportDate?: string;
  exerciseDefinitions: ExerciseDefinition[];
  programs: TrainingProgram[];
  routines: Routine[];
  logs: Record<string, SessionLog>;
  appState: AppState;
  migrationWarnings?: string[];
}

export const ACTIVE_SESSION_DRAFT_VERSION = 2;

export interface ActiveSessionDraft {
  draftSchemaVersion: number;
  routineId: string;
  programId?: string | null;
  startTime: number;
  /** Keyed strictly by routineExerciseId */
  sessionSets: Record<string, SetLog[]>;
  /** Keyed by routineExerciseId -> performed exerciseDefinitionId for session-only swaps */
  exerciseSubstitutions?: Record<string, string>;
  routineSnapshot: RoutineSnapshot;
  routineSnapshotAtStart?: Routine;
  scheduleOccurrenceId?: string | null;
  scheduleSnapshot?: HistoricalScheduleSnapshot | null;
  exerciseSnapshots: Record<string, ExerciseSnapshot>;
  completionLogId?: string;
  migrationWarning?: string;
}

/** Legacy v1/v2 types used strictly at migration and legacy Firestore/backup import boundaries */
export interface LegacyWorkoutExercise {
  exerciseDefinitionId?: string;
  exerciseId?: string;
  id?: string;
  sets?: number;
  reps?: string;
  rest?: string;
  note?: string;
  tags?: string[];
}

export interface LegacyWorkout {
  id: string;
  name: string;
  badge?: string;
  type: WorkoutType;
  exercises: LegacyWorkoutExercise[];
  cardio?: CardioFinisher | null;
  cycleDay?: number | null;
  isCore?: boolean;
  restNotes?: string[];
  updatedAt?: number;
}
