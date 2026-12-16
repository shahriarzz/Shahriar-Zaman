import type { DocumentChange } from 'firebase/firestore';
import {
  db,
  doc,
  setDoc,
  getDoc,
  getDocs,
  collection,
  deleteDoc,
  deleteField,
  onSnapshot,
} from '../lib/firebase';
import {
  AppState,
  ExerciseDefinition,
  LegacyWorkout,
  Routine,
  SessionLog,
  TrainingProgram,
} from '../types/fitness';
import { commitBatchOperations } from '../utils/fitnessSyncHelpers';
import {
  sanitizeAppState,
  sanitizeExerciseDefinition,
  sanitizeRoutine,
  sanitizeSessionLog,
  sanitizeTrainingProgram,
  sanitizeWorkout,
} from '../utils/fitnessCalculations';

function stripUndefinedPlain(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => stripUndefinedPlain(item));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefinedPlain(v);
    }
  }
  return out;
}

// ==========================================
// EXERCISE DEFINITIONS FIRESTORE OPERATIONS
// ==========================================

export async function saveExerciseDefinition(uid: string, def: ExerciseDefinition): Promise<void> {
  const ref = doc(db, 'users', uid, 'exerciseDefinitions', def.id);
  await setDoc(ref, stripUndefinedPlain(def) as ExerciseDefinition);
}

export async function saveExerciseDefinitionsBatch(uid: string, defs: ExerciseDefinition[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'exerciseDefinitions');
  await commitBatchOperations<ExerciseDefinition>(defs, (batch, d) => {
    batch.set(doc(colRef, d.id), stripUndefinedPlain(d) as ExerciseDefinition);
  });
}

export async function deleteExerciseDefinition(uid: string, id: string): Promise<void> {
  const ref = doc(db, 'users', uid, 'exerciseDefinitions', id);
  await deleteDoc(ref);
}

export async function getExerciseDefinitions(uid: string): Promise<ExerciseDefinition[]> {
  const colRef = collection(db, 'users', uid, 'exerciseDefinitions');
  const snap = await getDocs(colRef);
  return snap.docs.map((d) => sanitizeExerciseDefinition(d.data(), d.id));
}

export function subscribeExerciseDefinitions(
  uid: string,
  onNext: (docChanges: DocumentChange[]) => void,
  onError?: (error: any) => void
): () => void {
  const colRef = collection(db, 'users', uid, 'exerciseDefinitions');
  return onSnapshot(
    colRef,
    (snapshot) => {
      onNext(snapshot.docChanges());
    },
    onError
  );
}

// ==========================================
// TRAINING PROGRAMS FIRESTORE OPERATIONS
// ==========================================

export async function saveProgram(uid: string, program: TrainingProgram): Promise<void> {
  const ref = doc(db, 'users', uid, 'programs', program.id);
  await setDoc(ref, stripUndefinedPlain(program) as TrainingProgram);
}

export async function saveProgramsBatch(uid: string, programs: TrainingProgram[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'programs');
  await commitBatchOperations<TrainingProgram>(programs, (batch, p) => {
    batch.set(doc(colRef, p.id), stripUndefinedPlain(p) as TrainingProgram);
  });
}

export async function deleteProgram(uid: string, id: string): Promise<void> {
  const ref = doc(db, 'users', uid, 'programs', id);
  await deleteDoc(ref);
}

export async function deleteProgramsBatch(uid: string, programIds: string[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'programs');
  await commitBatchOperations(programIds, (batch, id) => {
    batch.delete(doc(colRef, id));
  });
}

export async function getPrograms(uid: string): Promise<TrainingProgram[]> {
  const colRef = collection(db, 'users', uid, 'programs');
  const snap = await getDocs(colRef);
  return snap.docs.map((d) => sanitizeTrainingProgram(d.data(), d.id));
}

export function subscribePrograms(
  uid: string,
  onNext: (docChanges: DocumentChange[]) => void,
  onError?: (error: any) => void
): () => void {
  const colRef = collection(db, 'users', uid, 'programs');
  return onSnapshot(
    colRef,
    (snapshot) => {
      onNext(snapshot.docChanges());
    },
    onError
  );
}

// ==========================================
// ROUTINES FIRESTORE OPERATIONS
// ==========================================

export async function saveRoutine(uid: string, routine: Routine): Promise<void> {
  const ref = doc(db, 'users', uid, 'routines', routine.id);
  await setDoc(ref, stripUndefinedPlain(routine) as Routine);
}

export async function saveRoutinesBatch(uid: string, routines: Routine[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'routines');
  await commitBatchOperations<Routine>(routines, (batch, r) => {
    batch.set(doc(colRef, r.id), stripUndefinedPlain(r) as Routine);
  });
}

export async function deleteRoutine(uid: string, id: string): Promise<void> {
  const ref = doc(db, 'users', uid, 'routines', id);
  await deleteDoc(ref);
}

export async function deleteRoutinesBatch(uid: string, routineIds: string[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'routines');
  await commitBatchOperations(routineIds, (batch, id) => {
    batch.delete(doc(colRef, id));
  });
}

export async function getRoutines(uid: string): Promise<Routine[]> {
  const colRef = collection(db, 'users', uid, 'routines');
  const snap = await getDocs(colRef);
  return snap.docs.map((d) => sanitizeRoutine(d.data(), d.id));
}

export function subscribeRoutines(
  uid: string,
  onNext: (docChanges: DocumentChange[]) => void,
  onError?: (error: any) => void
): () => void {
  const colRef = collection(db, 'users', uid, 'routines');
  return onSnapshot(
    colRef,
    (snapshot) => {
      onNext(snapshot.docChanges());
    },
    onError
  );
}

// ==========================================
// LEGACY WORKOUTS FIRESTORE MIGRATION HELPERS
// ==========================================

export async function getLegacyWorkouts(uid: string): Promise<LegacyWorkout[]> {
  const colRef = collection(db, 'users', uid, 'workouts');
  const snap = await getDocs(colRef);
  return snap.docs.map((d) => sanitizeWorkout(d.data(), d.id));
}

export async function deleteLegacyWorkout(uid: string, id: string): Promise<void> {
  const ref = doc(db, 'users', uid, 'workouts', id);
  await deleteDoc(ref);
}

export async function deleteLegacyWorkoutsBatch(uid: string, workoutIds: string[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'workouts');
  await commitBatchOperations(workoutIds, (batch, id) => {
    batch.delete(doc(colRef, id));
  });
}

// ==========================================
// LOGS FIRESTORE OPERATIONS
// ==========================================

export async function saveLog(uid: string, id: string, log: SessionLog): Promise<void> {
  const ref = doc(db, 'users', uid, 'logs', id);
  const { id: _, ...firebaseLog } = log as any;
  await setDoc(ref, stripUndefinedPlain(firebaseLog) as Record<string, unknown>);
}

export async function saveLogsBatch(uid: string, logs: Record<string, SessionLog>): Promise<void> {
  const colRef = collection(db, 'users', uid, 'logs');
  const logEntries = Object.entries(logs);
  await commitBatchOperations(logEntries, (batch, [id, val]) => {
    const { id: _, ...firebaseLog } = val as any;
    batch.set(doc(colRef, id), stripUndefinedPlain(firebaseLog) as Record<string, unknown>);
  });
}

export async function deleteLog(uid: string, id: string): Promise<void> {
  const ref = doc(db, 'users', uid, 'logs', id);
  await deleteDoc(ref);
}

export async function deleteLogsBatch(uid: string, docIds: string[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'logs');
  await commitBatchOperations(docIds, (batch, id) => {
    batch.delete(doc(colRef, id));
  });
}

export async function getLogs(uid: string): Promise<Record<string, SessionLog>> {
  const colRef = collection(db, 'users', uid, 'logs');
  const snap = await getDocs(colRef);
  const result: Record<string, SessionLog> = {};
  snap.docs.forEach((d) => {
    result[d.id] = sanitizeSessionLog({ ...d.data(), id: d.id });
  });
  return result;
}

export function subscribeLogs(
  uid: string,
  onNext: (docChanges: DocumentChange[]) => void,
  onError?: (error: any) => void
): () => void {
  const colRef = collection(db, 'users', uid, 'logs');
  return onSnapshot(
    colRef,
    (snapshot) => {
      onNext(snapshot.docChanges());
    },
    onError
  );
}

// ==========================================
// APP STATE FIRESTORE OPERATIONS
// ==========================================

export type AppStateFirestorePatch =
  | Partial<AppState>
  | (Omit<Partial<AppState>, 'weightLog' | 'deletedWeightDates'> & {
      weightLog?: Record<string, number | { weight: number; updatedAt?: number } | ReturnType<typeof deleteField>>;
      deletedWeightDates?: Record<string, number | ReturnType<typeof deleteField>>;
    });

export async function saveAppState(uid: string, appState: AppStateFirestorePatch, merge = true): Promise<void> {
  const ref = doc(db, 'users', uid);
  await setDoc(ref, stripUndefinedPlain(appState) as any, { merge });
}

export async function deleteBodyWeightFields(
  uid: string,
  dates: string[],
  updatedAt: number,
  deletedTimestamps?: Record<string, number>
): Promise<void> {
  const validDates = Array.from(new Set(dates.filter((d) => typeof d === 'string' && d.trim().length > 0)));
  if (validDates.length === 0) return;
  const ref = doc(db, 'users', uid);
  const weightDeletions: Record<string, ReturnType<typeof deleteField>> = {};
  const deletionMarkers: Record<string, number> = {};
  for (const date of validDates) {
    weightDeletions[date] = deleteField();
    const rawTs = deletedTimestamps?.[date];
    deletionMarkers[date] =
      typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs >= 0 ? Math.floor(rawTs) : Math.floor(updatedAt);
  }
  await setDoc(
    ref,
    {
      weightLog: weightDeletions,
      deletedWeightDates: deletionMarkers,
      updatedAt,
    } as any,
    { merge: true }
  );
}

export async function getAppState(uid: string): Promise<AppState | null> {
  const ref = doc(db, 'users', uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  return sanitizeAppState(snap.data());
}

export function subscribeAppState(
  uid: string,
  onNext: (data: AppState, hasPendingWrites: boolean) => void,
  onError?: (error: any) => void
): () => void {
  const ref = doc(db, 'users', uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onNext(sanitizeAppState(snap.data()), snap.metadata.hasPendingWrites);
      }
    },
    onError
  );
}
