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
  onSnapshot
} from '../lib/firebase';
import { ExerciseDefinition, Workout, SessionLog, AppState } from '../types/fitness';
import { commitBatchOperations } from '../utils/fitnessSyncHelpers';
import { 
  sanitizeExerciseDefinition, 
  sanitizeWorkout, 
  sanitizeSessionLog,
  sanitizeAppState
} from '../utils/fitnessCalculations';

// ==========================================
// EXERCISE DEFINITIONS FIRESTORE OPERATIONS
// ==========================================

export async function saveExerciseDefinition(uid: string, def: ExerciseDefinition): Promise<void> {
  const ref = doc(db, 'users', uid, 'exerciseDefinitions', def.id);
  await setDoc(ref, def);
}

export async function saveExerciseDefinitionsBatch(uid: string, defs: ExerciseDefinition[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'exerciseDefinitions');
  await commitBatchOperations<ExerciseDefinition>(defs, (batch, d) => {
    batch.set(doc(colRef, d.id), d);
  });
}

export async function deleteExerciseDefinition(uid: string, id: string): Promise<void> {
  const ref = doc(db, 'users', uid, 'exerciseDefinitions', id);
  await deleteDoc(ref);
}

/**
 * Atomically deletes an exercise definition and updates affected workouts when <= 400 operations,
 * or chunks safely via commitBatchOperations (updating workouts before deleting the definition)
 * so Firestore's 500-write batch limit is never exceeded.
 */
export async function deleteExerciseDefinitionWithWorkouts(
  uid: string, 
  defId: string, 
  updatedWorkouts: Workout[]
): Promise<void> {
  const defRef = doc(db, 'users', uid, 'exerciseDefinitions', defId);
  const workoutsCol = collection(db, 'users', uid, 'workouts');

  type BatchOp =
    | { kind: 'setWorkout'; workout: Workout }
    | { kind: 'deleteDef' };

  const ops: BatchOp[] = [
    ...updatedWorkouts.map((workout): BatchOp => ({ kind: 'setWorkout', workout })),
    { kind: 'deleteDef' }
  ];

  await commitBatchOperations<BatchOp>(ops, (batch, op) => {
    if (op.kind === 'setWorkout') {
      batch.set(doc(workoutsCol, op.workout.id), {
        ...op.workout,
        exercises: op.workout.exercises || []
      });
    } else {
      batch.delete(defRef);
    }
  });
}

export async function getExerciseDefinitions(uid: string): Promise<ExerciseDefinition[]> {
  const colRef = collection(db, 'users', uid, 'exerciseDefinitions');
  const snap = await getDocs(colRef);
  return snap.docs.map(d => sanitizeExerciseDefinition(d.data(), d.id));
}

export function subscribeExerciseDefinitions(
  uid: string,
  onNext: (docChanges: DocumentChange[]) => void,
  onError?: (error: any) => void
): () => void {
  const colRef = collection(db, 'users', uid, 'exerciseDefinitions');
  return onSnapshot(colRef, (snapshot) => {
    onNext(snapshot.docChanges());
  }, onError);
}

// ==========================================
// WORKOUTS FIRESTORE OPERATIONS
// ==========================================

export async function saveWorkout(uid: string, workout: Workout): Promise<void> {
  const ref = doc(db, 'users', uid, 'workouts', workout.id);
  await setDoc(ref, {
    ...workout,
    exercises: workout.exercises || []
  });
}

export async function saveWorkoutsBatch(uid: string, workouts: Workout[]): Promise<void> {
  const colRef = collection(db, 'users', uid, 'workouts');
  await commitBatchOperations<Workout>(workouts, (batch, wo) => {
    batch.set(doc(colRef, wo.id), {
      ...wo,
      exercises: wo.exercises || []
    });
  });
}

export async function deleteWorkout(uid: string, id: string): Promise<void> {
  const ref = doc(db, 'users', uid, 'workouts', id);
  await deleteDoc(ref);
}

export async function getWorkouts(uid: string): Promise<Workout[]> {
  const colRef = collection(db, 'users', uid, 'workouts');
  const snap = await getDocs(colRef);
  return snap.docs.map(d => sanitizeWorkout(d.data(), d.id));
}

export function subscribeWorkouts(
  uid: string,
  onNext: (docChanges: DocumentChange[]) => void,
  onError?: (error: any) => void
): () => void {
  const colRef = collection(db, 'users', uid, 'workouts');
  return onSnapshot(colRef, (snapshot) => {
    onNext(snapshot.docChanges());
  }, onError);
}

// ==========================================
// LOGS FIRESTORE OPERATIONS
// ==========================================

export async function saveLog(uid: string, id: string, log: SessionLog): Promise<void> {
  const ref = doc(db, 'users', uid, 'logs', id);
  const { id: _, ...firebaseLog } = log as any;
  await setDoc(ref, firebaseLog);
}

export async function saveLogsBatch(uid: string, logs: Record<string, SessionLog>): Promise<void> {
  const colRef = collection(db, 'users', uid, 'logs');
  const logEntries = Object.entries(logs);
  await commitBatchOperations(logEntries, (batch, [id, val]) => {
    const { id: _, ...firebaseLog } = val as any;
    batch.set(doc(colRef, id), firebaseLog);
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
  snap.docs.forEach(d => {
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
  return onSnapshot(colRef, (snapshot) => {
    onNext(snapshot.docChanges());
  }, onError);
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
  await setDoc(ref, appState as any, { merge });
}

export async function deleteBodyWeightFields(
  uid: string,
  dates: string[],
  updatedAt: number,
  deletedTimestamps?: Record<string, number>
): Promise<void> {
  const validDates = Array.from(new Set(dates.filter(d => typeof d === 'string' && d.trim().length > 0)));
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
      updatedAt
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
  return onSnapshot(ref, (snap) => {
    if (snap.exists()) {
      onNext(sanitizeAppState(snap.data()), snap.metadata.hasPendingWrites);
    }
  }, onError);
}
