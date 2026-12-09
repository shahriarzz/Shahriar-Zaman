import React, { useCallback, useMemo } from 'react';
import { User } from 'firebase/auth';
import { AppState, ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../types/fitness';
import { generateId } from '../utils/fitnessHelpers';
import {
  getTombstonePersistenceError,
  hasTombstonePersistenceFailure,
  removeDeletedId,
  trackDeletedId,
} from '../utils/fitnessSyncHelpers';
import { deleteExerciseDefinition, saveExerciseDefinition } from '../services/fitnessFirestore';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrorHandler';
import { FitnessDatabaseSnapshot } from './useFitnessData';
import { PushAutoBackup } from './useFitnessBackups';
import { getExerciseUsage } from '../utils/exerciseResolver';
import { sanitizeExerciseDefinition } from '../utils/fitnessCalculations';

interface UseFitnessExercisesProps {
  user: User | null;
  exerciseDefsRef: React.MutableRefObject<ExerciseDefinition[]>;
  programsRef: React.MutableRefObject<TrainingProgram[]>;
  routinesRef: React.MutableRefObject<Routine[]>;
  logsRef: React.MutableRefObject<Record<string, SessionLog>>;
  appStateRef: React.MutableRefObject<AppState>;
  commitFitnessSnapshot: (partialSnapshot: Partial<FitnessDatabaseSnapshot>) => {
    success: boolean;
    snapshot: FitnessDatabaseSnapshot;
  };
  pushAutoBackup: PushAutoBackup;
  setSyncStatus: (status: 'idle' | 'syncing' | 'synced' | 'failed' | 'offline') => void;
  setSyncError: (err: string | null) => void;
}

export function useFitnessExercises({
  user,
  exerciseDefsRef,
  programsRef,
  routinesRef,
  logsRef,
  appStateRef,
  commitFitnessSnapshot,
  pushAutoBackup,
  setSyncStatus,
  setSyncError,
}: UseFitnessExercisesProps) {
  const addExerciseDefinition = useCallback(
    async (
      defData: Omit<ExerciseDefinition, 'id' | 'primaryMuscles' | 'secondaryMuscles' | 'equipment' | 'loadMode' | 'trackingMode'> &
        Partial<Pick<ExerciseDefinition, 'id' | 'primaryMuscles' | 'secondaryMuscles' | 'equipment' | 'loadMode' | 'trackingMode'>>
    ): Promise<ExerciseDefinition> => {
      const now = Date.now();
      const id = defData.id || `ex-${generateId()}`;
      const sanitized = sanitizeExerciseDefinition(
        {
          ...defData,
          id,
          createdAt: defData.createdAt ?? now,
          updatedAt: now,
        },
        id
      );

      const currentDefs = exerciseDefsRef.current;
      const existingIdx = currentDefs.findIndex((d) => d.id === id);
      const nextDefs =
        existingIdx !== -1
          ? currentDefs.map((d, idx) => (idx === existingIdx ? sanitized : d))
          : [...currentDefs, sanitized];

      const commitRes = commitFitnessSnapshot({ exerciseDefinitions: nextDefs });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when adding exercise definition.');
      }

      if (user) {
        try {
          await saveExerciseDefinition(user.uid, sanitized);
        } catch (e) {
          console.error('Failed to add exercise definition to cloud', e);
          handleFirestoreError(e, OperationType.WRITE, `users/${user.uid}/exerciseDefinitions/${id}`);
          setSyncStatus('failed');
          setSyncError('Saved exercise definition locally, but cloud sync failed.');
        }
      }

      return sanitized;
    },
    [user, exerciseDefsRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const updateExerciseDefinition = useCallback(
    async (def: ExerciseDefinition): Promise<void> => {
      const now = Date.now();
      const existing = exerciseDefsRef.current.find((d) => d.id === def.id);
      const sanitized = sanitizeExerciseDefinition(
        {
          ...def,
          createdAt: def.createdAt ?? existing?.createdAt ?? now,
          updatedAt: now,
        },
        def.id
      );

      const nextDefs = exerciseDefsRef.current.map((d) => (d.id === def.id ? sanitized : d));

      const commitRes = commitFitnessSnapshot({ exerciseDefinitions: nextDefs });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when updating exercise definition.');
      }

      if (user) {
        try {
          await saveExerciseDefinition(user.uid, sanitized);
        } catch (e) {
          console.error('Failed to update exercise definition in cloud', e);
          handleFirestoreError(e, OperationType.WRITE, `users/${user.uid}/exerciseDefinitions/${def.id}`);
          setSyncStatus('failed');
          setSyncError('Updated exercise definition locally, but cloud sync failed.');
        }
      }
    },
    [user, exerciseDefsRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const archiveExerciseDefinition = useCallback(
    async (id: string): Promise<void> => {
      const now = Date.now();
      const target = exerciseDefsRef.current.find((d) => d.id === id);
      if (!target) return;

      const archivedDef: ExerciseDefinition = {
        ...target,
        archivedAt: now,
        updatedAt: now,
      };
      const nextDefs = exerciseDefsRef.current.map((d) => (d.id === id ? archivedDef : d));

      const commitRes = commitFitnessSnapshot({ exerciseDefinitions: nextDefs });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when archiving exercise definition.');
      }

      void pushAutoBackup(
        programsRef.current,
        routinesRef.current,
        logsRef.current,
        appStateRef.current,
        'auto-edit',
        `Archived exercise: ${archivedDef.name}`,
        nextDefs
      );

      if (user) {
        try {
          await saveExerciseDefinition(user.uid, archivedDef);
        } catch (e) {
          console.error('Failed to archive exercise definition in cloud', e);
          handleFirestoreError(e, OperationType.WRITE, `users/${user.uid}/exerciseDefinitions/${id}`);
          setSyncStatus('failed');
          setSyncError('Archived exercise locally, but cloud sync failed.');
        }
      }
    },
    [user, exerciseDefsRef, programsRef, routinesRef, logsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const unarchiveExerciseDefinition = useCallback(
    async (id: string): Promise<void> => {
      const now = Date.now();
      const target = exerciseDefsRef.current.find((d) => d.id === id);
      if (!target) return;

      const { archivedAt: _removed, ...rest } = target;
      const restoredDef: ExerciseDefinition = {
        ...rest,
        updatedAt: now,
      };
      const nextDefs = exerciseDefsRef.current.map((d) => (d.id === id ? restoredDef : d));

      const commitRes = commitFitnessSnapshot({ exerciseDefinitions: nextDefs });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when restoring exercise definition.');
      }

      if (user) {
        try {
          await saveExerciseDefinition(user.uid, restoredDef);
        } catch (e) {
          console.error('Failed to restore exercise definition in cloud', e);
          handleFirestoreError(e, OperationType.WRITE, `users/${user.uid}/exerciseDefinitions/${id}`);
          setSyncStatus('failed');
          setSyncError('Restored exercise locally, but cloud sync failed.');
        }
      }
    },
    [user, exerciseDefsRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  /**
   * Maintenance-only permanent purge for unreferenced definitions.
   * Refuses deletion if still assigned in any routine or referenced in historical logs.
   */
  const permanentlyDeleteUnusedExerciseDefinition = useCallback(
    async (id: string): Promise<{ success: boolean; error?: string }> => {
      const usage = getExerciseUsage(id, routinesRef.current);
      if (usage.count > 0) {
        return {
          success: false,
          error: `Cannot permanently remove exercise used in ${usage.routines.length} routine(s); archive it instead.`,
        };
      }
      const usedInLogs = (Object.values(logsRef.current) as SessionLog[]).some((log) =>
        Object.values(log.exerciseSnapshots || {}).some(
          (snap) => snap.exerciseDefinitionId === id || snap.plannedExerciseDefinitionId === id
        )
      );
      if (usedInLogs) {
        return {
          success: false,
          error: 'Cannot permanently remove exercise referenced in historical session logs; archive it instead.',
        };
      }

      const nextDefs = exerciseDefsRef.current.filter((d) => d.id !== id);
      const commitRes = commitFitnessSnapshot({ exerciseDefinitions: nextDefs });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when purging unused exercise definition.');
      }

      const tombRes = trackDeletedId('defs', id, user?.uid);
      void pushAutoBackup(
        programsRef.current,
        routinesRef.current,
        logsRef.current,
        appStateRef.current,
        'auto-edit',
        `Removed unused exercise definition: ${id}`,
        nextDefs
      );

      if (user) {
        try {
          await deleteExerciseDefinition(user.uid, id);
          removeDeletedId('defs', id, user.uid);
          if (!tombRes.success && hasTombstonePersistenceFailure(user.uid)) {
            setSyncStatus('failed');
            setSyncError(getTombstonePersistenceError(user.uid) || 'Deletion marker storage is unavailable.');
          }
        } catch (e) {
          console.error('Failed to sync exercise definition deletion to cloud', e);
          handleFirestoreError(e, OperationType.DELETE, `users/${user.uid}/exerciseDefinitions/${id}`);
          setSyncStatus('failed');
          setSyncError(
            tombRes.success
              ? 'Removed exercise locally, but cloud sync failed.'
              : 'Removed exercise locally, but failed to save deletion marker for cloud sync.'
          );
        }
      }

      return { success: true };
    },
    [user, exerciseDefsRef, programsRef, routinesRef, logsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  return useMemo(
    () => ({
      addExerciseDefinition,
      updateExerciseDefinition,
      archiveExerciseDefinition,
      unarchiveExerciseDefinition,
      permanentlyDeleteUnusedExerciseDefinition,
    }),
    [
      addExerciseDefinition,
      updateExerciseDefinition,
      archiveExerciseDefinition,
      unarchiveExerciseDefinition,
      permanentlyDeleteUnusedExerciseDefinition,
    ]
  );
}
