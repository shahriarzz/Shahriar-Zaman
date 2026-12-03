export type WorkoutType = 'push' | 'pull' | 'hybrid' | 'rest' | 'date' | 'upper' | 'lower' | 'custom';

export type ExerciseLoadMode = 'external' | 'bodyweight' | 'added_load' | 'assistance';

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

export interface ExerciseDefinition {
  id: string;
  name: string;
  target: string;
  equipment?: string;
  instructions?: string;
  tags?: string[];
  loadMode?: ExerciseLoadMode;
  movementPattern?: MovementPattern;
  updatedAt?: number;
}

export interface WorkoutExercise {
  exerciseDefinitionId: string;
  sets: number;
  reps: string;
  rest?: string;
  note?: string;
  tags?: string[];
}

// Helper alias for components building combined display objects from ExerciseDefinition + WorkoutExercise
export type Exercise = ExerciseDefinition & WorkoutExercise & { id: string };

export interface CardioFinisher {
  name: string;
  detail: string;
  duration: string;
}

export interface Workout {
  id: string;
  name: string;
  badge: string;
  type: WorkoutType;
  exercises: WorkoutExercise[];
  cardio?: CardioFinisher | null;
  cycleDay?: number | null;
  isCore?: boolean;
  restNotes?: string[];
  updatedAt?: number;
}

export interface SetLog {
  id: string;
  weight: string;
  reps: string;
  done: boolean;
}

export interface SessionLog {
  id: string;
  workoutId: string;
  date: string; // YYYY-MM-DD
  sets: Record<string, SetLog[]>; // exerciseDefinitionId -> sets
  complete: boolean;
  durationMinutes: number; // minutes
  updatedAt?: number;
}

export interface WeightLogEntry {
  weight: number;
  updatedAt?: number;
}

export interface AppState {
  cycleStart: string; // YYYY-MM-DD
  cycleStartUpdatedAt?: number; // Epoch milliseconds of last cycleStart change
  weightLog?: Record<string, number | WeightLogEntry>; // date -> kg or { weight, updatedAt }
  deletedWeightDates?: Record<string, number>; // date -> epoch milliseconds of latest body-weight deletion
  updatedAt?: number;
}

export const CURRENT_SCHEMA_VERSION = 2;

export interface FitnessDatabase {
  schemaVersion: number;
  exportDate?: string;
  exerciseDefinitions: ExerciseDefinition[];
  workouts: Workout[];
  logs: Record<string, SessionLog>;
  appState: AppState;
}
