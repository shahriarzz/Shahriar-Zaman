import React, { useCallback, useMemo } from 'react';
import { User } from 'firebase/auth';
import {
  AppState,
  CardioFinisher,
  ExerciseDefinition,
  ProgramSchedule,
  Routine,
  RoutineExercise,
  SessionLog,
  TrainingProgram,
  UserPreferences,
  WorkoutType,
} from '../types/fitness';
import { dk, generateId } from '../utils/fitnessHelpers';
import { sanitizeRoutine, sanitizeTrainingProgram } from '../utils/fitnessCalculations';
import { validateProgramSchedule } from '../utils/programSchedule';
import { DEFAULT_REST_SECONDS, sanitizeUserPreferences } from '../utils/unitConversion';
import { createInitialProgram, DEFAULT_PROGRAM_ID, INITIAL_ROUTINES } from '../types/initialData';
import {
  deleteProgramsBatch,
  deleteRoutinesBatch,
  saveAppState,
  saveProgram,
  saveProgramsBatch,
  saveRoutine,
  saveRoutinesBatch,
} from '../services/fitnessFirestore';
import { removeDeletedId, trackDeletedId } from '../utils/fitnessSyncHelpers';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrorHandler';
import { FitnessDatabaseSnapshot } from './useFitnessData';
import { PushAutoBackup } from './useFitnessBackups';

interface UseFitnessProgramsAndRoutinesProps {
  user: User | null;
  programsRef: React.MutableRefObject<TrainingProgram[]>;
  routinesRef: React.MutableRefObject<Routine[]>;
  exerciseDefsRef: React.MutableRefObject<ExerciseDefinition[]>;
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

export interface CreateProgramInput {
  name: string;
  description?: string;
  routineIds?: string[];
  schedule?: ProgramSchedule;
  activate?: boolean;
}

export interface CreateRoutineInput {
  name: string;
  badge?: string;
  description?: string;
  type: WorkoutType;
  exerciseAssignments?: RoutineExercise[];
  cardio?: CardioFinisher | null;
  restNotes?: string[];
  programId?: string;
}

export interface RoutineArchivalResolution {
  programId: string;
  slotKey: string; // e.g. 'slot-1' (rotation position) or 'day-1' (weekday 0..6)
  action: 'replace' | 'unassign';
  replacementRoutineId?: string;
}

function cleanSupersetSingles(assignments: RoutineExercise[]): RoutineExercise[] {
  const counts = new Map<string, number>();
  assignments.forEach((a) => {
    if (a.supersetGroupId) {
      counts.set(a.supersetGroupId, (counts.get(a.supersetGroupId) ?? 0) + 1);
    }
  });
  return assignments.map((a, idx) => {
    const keepGroup = a.supersetGroupId && (counts.get(a.supersetGroupId) ?? 0) >= 2;
    const { supersetGroupId: _drop, ...rest } = a;
    return {
      ...rest,
      order: idx,
      ...(keepGroup ? { supersetGroupId: a.supersetGroupId } : {}),
    };
  });
}

export function useFitnessWorkouts({
  user,
  programsRef,
  routinesRef,
  exerciseDefsRef,
  logsRef,
  appStateRef,
  commitFitnessSnapshot,
  pushAutoBackup,
  setSyncStatus,
  setSyncError,
}: UseFitnessProgramsAndRoutinesProps) {
  // ==========================================
  // TRAINING PROGRAM ACTIONS
  // ==========================================

  const createProgram = useCallback(
    async (input: CreateProgramInput): Promise<TrainingProgram> => {
      const now = Date.now();
      const id = `program-${generateId()}`;
      const defaultSchedule: ProgramSchedule = input.schedule ?? {
        mode: 'weekly',
        days: [0, 1, 2, 3, 4, 5, 6].map((wd) => ({
          weekday: wd as 0 | 1 | 2 | 3 | 4 | 5 | 6,
          kind: 'unassigned',
        })),
      };

      const program = sanitizeTrainingProgram(
        {
          id,
          name: input.name.trim() || 'New Program',
          ...(input.description?.trim() ? { description: input.description.trim() } : {}),
          routineIds: input.routineIds ?? [],
          schedule: defaultSchedule,
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
        id
      );

      const nextPrograms = [...programsRef.current, program];
      const nextState: AppState | undefined = input.activate
        ? {
            ...appStateRef.current,
            activeProgramId: program.id,
            ...(program.schedule.mode === 'rotation'
              ? { cycleStart: program.schedule.anchorDate, cycleStartUpdatedAt: now }
              : {}),
            updatedAt: now,
          }
        : undefined;

      const commitRes = commitFitnessSnapshot({
        programs: nextPrograms,
        ...(nextState ? { appState: nextState } : {}),
      });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when creating program.');
      }

      void pushAutoBackup(
        nextPrograms,
        routinesRef.current,
        logsRef.current,
        nextState ?? appStateRef.current,
        'auto-edit',
        `Created program: ${program.name}`,
        exerciseDefsRef.current
      );

      if (user) {
        try {
          await saveProgram(user.uid, program);
          if (nextState) {
            await saveAppState(
              user.uid,
              {
                activeProgramId: nextState.activeProgramId,
                ...(nextState.cycleStart ? { cycleStart: nextState.cycleStart } : {}),
                ...(nextState.cycleStartUpdatedAt !== undefined
                  ? { cycleStartUpdatedAt: nextState.cycleStartUpdatedAt }
                  : {}),
                updatedAt: now,
              },
              true
            );
          }
        } catch (err) {
          console.error('Failed to sync new program to cloud', err);
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/programs/${program.id}`);
          setSyncStatus('failed');
          setSyncError('Created program locally, but cloud sync failed.');
        }
      }

      return program;
    },
    [user, programsRef, routinesRef, exerciseDefsRef, logsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const updateProgram = useCallback(
    async (
      program: TrainingProgram,
      options: { syncCloud?: boolean; recordBackup?: boolean } = {}
    ): Promise<void> => {
      const { syncCloud = true, recordBackup = true } = options;
      const now = Date.now();
      const updatedProgram = sanitizeTrainingProgram({ ...program, updatedAt: now }, program.id);
      const exists = programsRef.current.some((p) => p.id === updatedProgram.id);
      const nextPrograms = exists
        ? programsRef.current.map((p) => (p.id === updatedProgram.id ? updatedProgram : p))
        : [...programsRef.current, updatedProgram];

      const isActiveRotation =
        appStateRef.current.activeProgramId === updatedProgram.id &&
        updatedProgram.schedule.mode === 'rotation';
      const nextState: AppState | undefined = isActiveRotation
        ? {
            ...appStateRef.current,
            cycleStart: (updatedProgram.schedule as Extract<ProgramSchedule, { mode: 'rotation' }>).anchorDate,
            cycleStartUpdatedAt: now,
            updatedAt: now,
          }
        : undefined;

      const commitRes = commitFitnessSnapshot({
        programs: nextPrograms,
        ...(nextState ? { appState: nextState } : {}),
      });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when updating program.');
      }

      if (recordBackup) {
        void pushAutoBackup(
          nextPrograms,
          routinesRef.current,
          logsRef.current,
          nextState ?? appStateRef.current,
          'auto-edit',
          `Updated program: ${updatedProgram.name}`,
          exerciseDefsRef.current
        );
      }

      if (syncCloud && user) {
        try {
          await saveProgram(user.uid, updatedProgram);
          if (nextState) {
            await saveAppState(user.uid, { cycleStart: nextState.cycleStart, cycleStartUpdatedAt: now, updatedAt: now }, true);
          }
        } catch (err) {
          console.error('Failed to sync updated program to cloud', err);
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/programs/${updatedProgram.id}`);
          setSyncStatus('failed');
          setSyncError('Saved program locally, but cloud sync failed.');
        }
      }
    },
    [user, programsRef, routinesRef, exerciseDefsRef, logsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const duplicateProgram = useCallback(
    async (
      programId: string,
      options: { duplicateRoutines?: boolean; newName?: string } = {}
    ): Promise<TrainingProgram | null> => {
      const source = programsRef.current.find((p) => p.id === programId);
      if (!source) return null;

      const now = Date.now();
      const { duplicateRoutines = false, newName } = options;
      const clonedRoutineMap = new Map<string, string>();
      let addedRoutines: Routine[] = [];

      if (duplicateRoutines) {
        const referencedIds = new Set<string>(source.routineIds);
        if (source.schedule.mode === 'rotation') {
          source.schedule.slots.forEach((s) => s.routineId && referencedIds.add(s.routineId));
        } else {
          source.schedule.days.forEach((d) => d.routineId && referencedIds.add(d.routineId));
        }

        addedRoutines = routinesRef.current
          .filter((r) => referencedIds.has(r.id))
          .map((srcRoutine) => {
            const nextRoutineId = `routine-${generateId()}`;
            clonedRoutineMap.set(srcRoutine.id, nextRoutineId);
            const groupIdMap = new Map<string, string>();
            const nextAssignments: RoutineExercise[] = srcRoutine.exerciseAssignments.map((a, idx) => {
              let nextGroupId: string | undefined;
              if (a.supersetGroupId) {
                nextGroupId = groupIdMap.get(a.supersetGroupId) ?? `sg-${generateId()}`;
                groupIdMap.set(a.supersetGroupId, nextGroupId);
              }
              return {
                ...a,
                id: `rex-${generateId()}`,
                order: idx,
                ...(nextGroupId ? { supersetGroupId: nextGroupId } : {}),
              };
            });
            return {
              ...srcRoutine,
              id: nextRoutineId,
              name: `${srcRoutine.name} (Copy)`,
              exerciseAssignments: nextAssignments,
              createdAt: now,
              updatedAt: now,
            };
          });
      }

      const mapRoutineRef = (id?: string | null) =>
        id ? clonedRoutineMap.get(id) ?? id : id;

      const nextSchedule: ProgramSchedule =
        source.schedule.mode === 'rotation'
          ? {
              ...source.schedule,
              slots: source.schedule.slots.map((s) => ({
                ...s,
                ...(s.routineId ? { routineId: mapRoutineRef(s.routineId) } : {}),
              })),
            }
          : {
              ...source.schedule,
              days: source.schedule.days.map((d) => ({
                ...d,
                ...(d.routineId ? { routineId: mapRoutineRef(d.routineId) } : {}),
              })),
            };

      const nextProgram: TrainingProgram = {
        ...source,
        id: `program-${generateId()}`,
        name: newName?.trim() || `${source.name} (Copy)`,
        routineIds: source.routineIds.map((rid) => mapRoutineRef(rid) || rid),
        schedule: nextSchedule,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };

      const nextPrograms = [...programsRef.current, nextProgram];
      const nextRoutines =
        addedRoutines.length > 0 ? [...routinesRef.current, ...addedRoutines] : routinesRef.current;

      const commitRes = commitFitnessSnapshot({
        programs: nextPrograms,
        ...(addedRoutines.length > 0 ? { routines: nextRoutines } : {}),
      });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when duplicating program.');
      }

      if (user) {
        try {
          if (addedRoutines.length > 0) {
            await saveRoutinesBatch(user.uid, addedRoutines);
          }
          await saveProgram(user.uid, nextProgram);
        } catch (err) {
          console.error('Failed to sync duplicated program to cloud', err);
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/programs/${nextProgram.id}`);
          setSyncStatus('failed');
          setSyncError('Duplicated program locally, but cloud sync failed.');
        }
      }

      return nextProgram;
    },
    [user, programsRef, routinesRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const archiveProgram = useCallback(
    async (programId: string): Promise<void> => {
      const target = programsRef.current.find((p) => p.id === programId);
      if (!target) return;
      const now = Date.now();
      const archivedProg: TrainingProgram = {
        ...target,
        status: 'archived',
        updatedAt: now,
      };
      const nextPrograms = programsRef.current.map((p) => (p.id === programId ? archivedProg : p));
      const wasActive = appStateRef.current.activeProgramId === programId;
      const nextState: AppState | undefined = wasActive
        ? {
            ...appStateRef.current,
            activeProgramId: null,
            updatedAt: now,
          }
        : undefined;

      const commitRes = commitFitnessSnapshot({
        programs: nextPrograms,
        ...(nextState ? { appState: nextState } : {}),
      });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when archiving program.');
      }

      void pushAutoBackup(
        nextPrograms,
        routinesRef.current,
        logsRef.current,
        nextState ?? appStateRef.current,
        'auto-edit',
        `Archived program: ${archivedProg.name}`,
        exerciseDefsRef.current
      );

      if (user) {
        try {
          await saveProgram(user.uid, archivedProg);
          if (nextState) {
            await saveAppState(user.uid, { activeProgramId: null, updatedAt: now }, true);
          }
        } catch (err) {
          console.error('Failed to archive program in cloud', err);
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/programs/${programId}`);
          setSyncStatus('failed');
          setSyncError('Archived program locally, but cloud sync failed.');
        }
      }
    },
    [user, programsRef, routinesRef, exerciseDefsRef, logsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const restoreProgram = useCallback(
    async (programId: string): Promise<void> => {
      const target = programsRef.current.find((p) => p.id === programId);
      if (!target) return;
      const now = Date.now();
      const restored: TrainingProgram = {
        ...target,
        status: 'active',
        updatedAt: now,
      };
      const nextPrograms = programsRef.current.map((p) => (p.id === programId ? restored : p));
      const commitRes = commitFitnessSnapshot({ programs: nextPrograms });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when restoring program.');
      }

      if (user) {
        try {
          await saveProgram(user.uid, restored);
        } catch (err) {
          console.error('Failed to restore program in cloud', err);
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/programs/${programId}`);
          setSyncStatus('failed');
          setSyncError('Restored program locally, but cloud sync failed.');
        }
      }
    },
    [user, programsRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const setActiveProgram = useCallback(
    async (programId: string | null): Promise<{ success: boolean; error?: string }> => {
      if (programId !== null) {
        const target = programsRef.current.find((p) => p.id === programId);
        if (!target) {
          return { success: false, error: 'Selected program does not exist.' };
        }
        if (target.status === 'archived') {
          return { success: false, error: 'Archived programs must be restored before activating.' };
        }
      }

      const targetProgram = programId ? programsRef.current.find((p) => p.id === programId) : undefined;
      const now = Date.now();
      const nextState: AppState = {
        ...appStateRef.current,
        activeProgramId: programId,
        ...(targetProgram?.schedule.mode === 'rotation'
          ? {
              cycleStart: targetProgram.schedule.anchorDate,
              cycleStartUpdatedAt: now,
            }
          : {}),
        updatedAt: now,
      };

      const commitRes = commitFitnessSnapshot({ appState: nextState });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when setting active program.');
      }

      if (user) {
        try {
          await saveAppState(
            user.uid,
            {
              activeProgramId: programId,
              ...(nextState.cycleStart ? { cycleStart: nextState.cycleStart } : {}),
              ...(nextState.cycleStartUpdatedAt !== undefined
                ? { cycleStartUpdatedAt: nextState.cycleStartUpdatedAt }
                : {}),
              updatedAt: now,
            },
            true
          );
        } catch (err) {
          console.error('Failed to update active program in cloud', err);
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
          setSyncStatus('failed');
          setSyncError('Updated active program locally, but cloud sync failed.');
        }
      }

      return { success: true };
    },
    [user, programsRef, appStateRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const updateProgramSchedule = useCallback(
    async (
      programId: string,
      schedule: ProgramSchedule
    ): Promise<{ success: boolean; warnings?: string[]; error?: string }> => {
      const target = programsRef.current.find((p) => p.id === programId);
      if (!target) {
        return { success: false, error: 'Program not found.' };
      }

      const validation = validateProgramSchedule({ ...target, schedule }, routinesRef.current);
      if (!validation.valid) {
        return {
          success: false,
          warnings: validation.warnings,
          error: validation.warnings[0] || 'Schedule configuration contains invalid references or structure.',
        };
      }

      const referencedIds = new Set<string>(target.routineIds);
      if (schedule.mode === 'rotation') {
        schedule.slots.forEach((s) => s.routineId && referencedIds.add(s.routineId));
      } else {
        schedule.days.forEach((d) => d.routineId && referencedIds.add(d.routineId));
      }

      const updatedProgram = sanitizeTrainingProgram(
        {
          ...target,
          routineIds: Array.from(referencedIds),
          schedule,
          updatedAt: Date.now(),
        },
        target.id
      );

      await updateProgram(updatedProgram);
      return { success: true, warnings: validation.warnings };
    },
    [programsRef, routinesRef, updateProgram]
  );

  // ==========================================
  // ROUTINE & ASSIGNMENT ACTIONS
  // ==========================================

  const createRoutine = useCallback(
    async (input: CreateRoutineInput): Promise<Routine> => {
      const now = Date.now();
      const id = `routine-${generateId()}`;
      const routine = sanitizeRoutine(
        {
          id,
          name: input.name.trim() || 'New Routine',
          ...(input.badge?.trim() ? { badge: input.badge.trim() } : {}),
          ...(input.description?.trim() ? { description: input.description.trim() } : {}),
          type: input.type,
          exerciseAssignments: input.exerciseAssignments ?? [],
          cardio: input.cardio ?? null,
          restNotes: input.restNotes ?? [],
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
        id
      );

      const nextRoutines = [...routinesRef.current, routine];
      let nextPrograms: TrainingProgram[] | undefined;
      let updatedProg: TrainingProgram | undefined;

      const targetProgramId = input.programId ?? appStateRef.current.activeProgramId;
      if (targetProgramId) {
        const prog = programsRef.current.find((p) => p.id === targetProgramId);
        if (prog && !prog.routineIds.includes(routine.id)) {
          updatedProg = {
            ...prog,
            routineIds: [...prog.routineIds, routine.id],
            updatedAt: now,
          };
          nextPrograms = programsRef.current.map((p) => (p.id === prog.id ? updatedProg! : p));
        }
      }

      const commitRes = commitFitnessSnapshot({
        routines: nextRoutines,
        ...(nextPrograms ? { programs: nextPrograms } : {}),
      });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when creating routine.');
      }

      void pushAutoBackup(
        nextPrograms ?? programsRef.current,
        nextRoutines,
        logsRef.current,
        appStateRef.current,
        'auto-edit',
        `Created routine: ${routine.name}`,
        exerciseDefsRef.current
      );

      if (user) {
        try {
          await saveRoutine(user.uid, routine);
          if (updatedProg) {
            await saveProgram(user.uid, updatedProg);
          }
        } catch (err) {
          console.error('Failed to sync new routine to cloud', err);
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/routines/${routine.id}`);
          setSyncStatus('failed');
          setSyncError('Created routine locally, but cloud sync failed.');
        }
      }

      return routine;
    },
    [user, programsRef, routinesRef, exerciseDefsRef, logsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const setRoutines = useCallback(
    async (updater: Routine[] | ((prev: Routine[]) => Routine[])): Promise<void> => {
      const now = Date.now();
      const rawNext = typeof updater === 'function' ? updater(routinesRef.current) : updater;
      const sanitizedNext = rawNext.map((item) =>
        sanitizeRoutine({ ...item, updatedAt: now }, item.id)
      );

      const commitRes = commitFitnessSnapshot({ routines: sanitizedNext });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when saving routines.');
      }

      void pushAutoBackup(
        programsRef.current,
        sanitizedNext,
        logsRef.current,
        appStateRef.current,
        'auto-edit',
        'Updated Routines',
        exerciseDefsRef.current
      );

      if (user) {
        try {
          await saveRoutinesBatch(user.uid, sanitizedNext);
        } catch (error) {
          console.error('Failed to sync updated routines to cloud', error);
          handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}/routines`);
          setSyncStatus('failed');
          setSyncError('Saved routines locally, but cloud sync failed.');
        }
      }
    },
    [user, programsRef, routinesRef, exerciseDefsRef, logsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const updateRoutine = useCallback(
    async (
      routine: Routine,
      options: { syncCloud?: boolean; recordBackup?: boolean } = {}
    ): Promise<void> => {
      const { syncCloud = true, recordBackup = true } = options;
      const now = Date.now();
      const sanitizedRoutine = sanitizeRoutine(
        {
          ...routine,
          exerciseAssignments: cleanSupersetSingles(routine.exerciseAssignments || []),
          updatedAt: now,
        },
        routine.id
      );

      const currentRoutines = routinesRef.current;
      const exists = currentRoutines.some((r) => r.id === sanitizedRoutine.id);
      const nextRoutines = exists
        ? currentRoutines.map((r) => (r.id === sanitizedRoutine.id ? sanitizedRoutine : r))
        : [...currentRoutines, sanitizedRoutine];

      const commitRes = commitFitnessSnapshot({ routines: nextRoutines });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when updating routine.');
      }

      if (recordBackup) {
        void pushAutoBackup(
          programsRef.current,
          nextRoutines,
          logsRef.current,
          appStateRef.current,
          'auto-edit',
          `Updated routine: ${sanitizedRoutine.name || sanitizedRoutine.id}`,
          exerciseDefsRef.current
        );
      }

      if (syncCloud && user) {
        try {
          await saveRoutine(user.uid, sanitizedRoutine);
        } catch (error) {
          console.error('Failed to sync updated routine to cloud', error);
          handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}/routines/${sanitizedRoutine.id}`);
          setSyncStatus('failed');
          setSyncError('Saved routine locally, but cloud sync failed.');
        }
      }
    },
    [user, programsRef, routinesRef, exerciseDefsRef, logsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const duplicateRoutine = useCallback(
    async (routineId: string, newName?: string): Promise<Routine | null> => {
      const source = routinesRef.current.find((r) => r.id === routineId);
      if (!source) return null;

      const now = Date.now();
      const groupIdMap = new Map<string, string>();
      const clonedAssignments: RoutineExercise[] = (source.exerciseAssignments || []).map((a, idx) => {
        let nextGroupId: string | undefined;
        if (a.supersetGroupId) {
          nextGroupId = groupIdMap.get(a.supersetGroupId) ?? `sg-${generateId()}`;
          groupIdMap.set(a.supersetGroupId, nextGroupId);
        }
        return {
          ...a,
          id: `rex-${generateId()}`,
          order: idx,
          ...(nextGroupId ? { supersetGroupId: nextGroupId } : {}),
        };
      });

      const cloned: Routine = {
        ...source,
        id: `routine-${generateId()}`,
        name: newName?.trim() || `${source.name} (Copy)`,
        exerciseAssignments: clonedAssignments,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };

      const nextRoutines = [...routinesRef.current, cloned];
      const commitRes = commitFitnessSnapshot({ routines: nextRoutines });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when duplicating routine.');
      }

      if (user) {
        try {
          await saveRoutine(user.uid, cloned);
        } catch (err) {
          console.error('Failed to sync duplicated routine to cloud', err);
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/routines/${cloned.id}`);
          setSyncStatus('failed');
          setSyncError('Duplicated routine locally, but cloud sync failed.');
        }
      }

      return cloned;
    },
    [user, routinesRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const archiveRoutine = useCallback(
    async (routineId: string, resolutions?: RoutineArchivalResolution[]): Promise<void> => {
      const target = routinesRef.current.find((r) => r.id === routineId);
      if (!target) return;

      const now = Date.now();
      const archivedRoutine = sanitizeRoutine(
        {
          ...target,
          exerciseAssignments: cleanSupersetSingles(target.exerciseAssignments || []),
          status: 'archived',
          updatedAt: now,
        },
        target.id
      );
      const nextRoutines: Routine[] = routinesRef.current.map((r) =>
        r.id === routineId ? archivedRoutine : r
      );
      const routineMap = new Map<string, Routine>(nextRoutines.map((r) => [r.id, r]));

      const resolutionByProgramAndSlot = new Map<string, RoutineArchivalResolution>();
      (resolutions || []).forEach((res) => {
        resolutionByProgramAndSlot.set(`${res.programId}::${res.slotKey}`, res);
      });

      const updatedPrograms: TrainingProgram[] = [];
      const nextPrograms = programsRef.current.map((prog) => {
        let changed = false;
        const nextRoutineIds = new Set((prog.routineIds || []).filter((rid) => rid !== routineId));
        if (nextRoutineIds.size !== (prog.routineIds || []).length) {
          changed = true;
        }

        let nextSchedule = prog.schedule;
        if (prog.schedule.mode === 'rotation') {
          const nextSlots = prog.schedule.slots.map((slot) => {
            if (slot.routineId !== routineId) return slot;
            changed = true;
            const res = resolutionByProgramAndSlot.get(`${prog.id}::slot-${slot.position}`);
            if (res?.action === 'replace' && res.replacementRoutineId && res.replacementRoutineId !== routineId) {
              const replacement = routineMap.get(res.replacementRoutineId);
              if (replacement && replacement.status !== 'archived') {
                nextRoutineIds.add(replacement.id);
                return {
                  position: slot.position,
                  kind: replacement.type === 'rest' ? ('recovery' as const) : ('routine' as const),
                  routineId: replacement.id,
                  ...(replacement.type === 'rest' ? { label: replacement.name } : {}),
                };
              }
            }
            return { position: slot.position, kind: 'rest' as const };
          });
          if (changed) {
            nextSchedule = { ...prog.schedule, slots: nextSlots };
          }
        } else {
          const nextDays = prog.schedule.days.map((day) => {
            if (day.routineId !== routineId) return day;
            changed = true;
            const res = resolutionByProgramAndSlot.get(`${prog.id}::day-${day.weekday}`);
            if (res?.action === 'replace' && res.replacementRoutineId && res.replacementRoutineId !== routineId) {
              const replacement = routineMap.get(res.replacementRoutineId);
              if (replacement && replacement.status !== 'archived') {
                nextRoutineIds.add(replacement.id);
                return {
                  weekday: day.weekday,
                  kind: replacement.type === 'rest' ? ('recovery' as const) : ('routine' as const),
                  routineId: replacement.id,
                  ...(replacement.type === 'rest' ? { label: replacement.name } : {}),
                };
              }
            }
            return { weekday: day.weekday, kind: 'unassigned' as const };
          });
          if (changed) {
            nextSchedule = { ...prog.schedule, days: nextDays };
          }
        }

        if (!changed) return prog;
        const sanitizedProg = sanitizeTrainingProgram(
          {
            ...prog,
            routineIds: Array.from(nextRoutineIds),
            schedule: nextSchedule,
            updatedAt: now,
          },
          prog.id
        );
        updatedPrograms.push(sanitizedProg);
        return sanitizedProg;
      });

      const commitRes = commitFitnessSnapshot({
        routines: nextRoutines,
        ...(updatedPrograms.length > 0 ? { programs: nextPrograms } : {}),
      });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when archiving routine.');
      }

      void pushAutoBackup(
        updatedPrograms.length > 0 ? nextPrograms : programsRef.current,
        nextRoutines,
        logsRef.current,
        appStateRef.current,
        'auto-edit',
        `Archived routine: ${archivedRoutine.name || archivedRoutine.id}`,
        exerciseDefsRef.current
      );

      if (user) {
        try {
          await saveRoutine(user.uid, archivedRoutine);
          if (updatedPrograms.length > 0) {
            await saveProgramsBatch(user.uid, updatedPrograms);
          }
        } catch (error) {
          console.error('Failed to sync archived routine to cloud', error);
          handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}/routines/${archivedRoutine.id}`);
          setSyncStatus('failed');
          setSyncError('Archived routine locally, but cloud sync failed.');
        }
      }
    },
    [
      user,
      programsRef,
      routinesRef,
      exerciseDefsRef,
      logsRef,
      appStateRef,
      commitFitnessSnapshot,
      pushAutoBackup,
      setSyncStatus,
      setSyncError,
    ]
  );

  const restoreRoutine = useCallback(
    async (routineId: string): Promise<void> => {
      const target = routinesRef.current.find((r) => r.id === routineId);
      if (!target) return;
      await updateRoutine({ ...target, status: 'active' });
    },
    [routinesRef, updateRoutine]
  );

  const reorderRoutines = useCallback(
    async (orderedRoutineIds: string[]): Promise<void> => {
      const byId = new Map<string, Routine>(routinesRef.current.map((r): [string, Routine] => [r.id, r]));
      const reordered: Routine[] = [];
      orderedRoutineIds.forEach((id) => {
        const r = byId.get(id);
        if (r) {
          reordered.push(r);
          byId.delete(id);
        }
      });
      byId.forEach((r) => reordered.push(r));
      await setRoutines(reordered);
    },
    [routinesRef, setRoutines]
  );

  const assignExerciseToRoutine = useCallback(
    async (
      routineId: string,
      exerciseDefId: string,
      programming?: Partial<Omit<RoutineExercise, 'id' | 'exerciseDefinitionId' | 'order'>>
    ): Promise<RoutineExercise | null> => {
      const target = routinesRef.current.find((r) => r.id === routineId);
      if (!target) return null;

      const currentAssignments = target.exerciseAssignments || [];
      const newAssignment: RoutineExercise = {
        id: `rex-${generateId()}`,
        exerciseDefinitionId: exerciseDefId,
        order: currentAssignments.length,
        prescribedSets: programming?.prescribedSets ?? 3,
        prescribedReps: programming?.prescribedReps ?? '10–12',
        restSeconds: programming?.restSeconds ?? appStateRef.current.preferences?.defaultRestSeconds ?? DEFAULT_REST_SECONDS,
        note: programming?.note ?? '',
        tags: programming?.tags ?? [],
        ...(programming?.setPrescriptions ? { setPrescriptions: programming.setPrescriptions } : {}),
        ...(programming?.alternativeExerciseDefinitionIds
          ? { alternativeExerciseDefinitionIds: programming.alternativeExerciseDefinitionIds }
          : {}),
        ...(programming?.supersetGroupId ? { supersetGroupId: programming.supersetGroupId } : {}),
      };

      const nextRoutine: Routine = {
        ...target,
        exerciseAssignments: [...currentAssignments, newAssignment],
      };
      await updateRoutine(nextRoutine, { recordBackup: false });
      return newAssignment;
    },
    [routinesRef, appStateRef, updateRoutine]
  );

  const removeExerciseFromRoutine = useCallback(
    async (routineId: string, routineExerciseId: string): Promise<void> => {
      const target = routinesRef.current.find((r) => r.id === routineId);
      if (!target) return;

      const filtered = (target.exerciseAssignments || []).filter((a) => a.id !== routineExerciseId);
      const nextAssignments = cleanSupersetSingles(filtered);
      await updateRoutine(
        {
          ...target,
          exerciseAssignments: nextAssignments,
        },
        { recordBackup: false }
      );
    },
    [routinesRef, updateRoutine]
  );

  const reorderRoutineExercises = useCallback(
    async (routineId: string, orderedAssignmentIds: string[]): Promise<void> => {
      const target = routinesRef.current.find((r) => r.id === routineId);
      if (!target) return;

      const byId = new Map<string, RoutineExercise>(
        (target.exerciseAssignments || []).map((a): [string, RoutineExercise] => [a.id, a])
      );
      const reordered: RoutineExercise[] = [];
      orderedAssignmentIds.forEach((aid) => {
        const a = byId.get(aid);
        if (a) {
          reordered.push({ ...a, order: reordered.length });
          byId.delete(aid);
        }
      });
      byId.forEach((a) => {
        reordered.push({ ...a, order: reordered.length });
      });

      await updateRoutine(
        {
          ...target,
          exerciseAssignments: reordered,
        },
        { recordBackup: false }
      );
    },
    [routinesRef, updateRoutine]
  );

  const updateRoutineExercise = useCallback(
    async (
      routineId: string,
      routineExerciseId: string,
      patch: Partial<Omit<RoutineExercise, 'id'>>
    ): Promise<void> => {
      const target = routinesRef.current.find((r) => r.id === routineId);
      if (!target) return;

      const nextAssignments = (target.exerciseAssignments || []).map((a) =>
        a.id === routineExerciseId
          ? {
              ...a,
              ...patch,
              id: a.id,
            }
          : a
      );

      await updateRoutine(
        {
          ...target,
          exerciseAssignments: cleanSupersetSingles(nextAssignments),
        },
        { recordBackup: false }
      );
    },
    [routinesRef, updateRoutine]
  );

  const groupRoutineExercisesSuperset = useCallback(
    async (routineId: string, assignmentIds: string[]): Promise<string | null> => {
      const target = routinesRef.current.find((r) => r.id === routineId);
      if (!target) return null;
      const selected = new Set(assignmentIds);
      if (selected.size < 2) return null;

      const groupId = `sg-${generateId()}`;
      const nextAssignments = (target.exerciseAssignments || []).map((a) =>
        selected.has(a.id) ? { ...a, supersetGroupId: groupId } : a
      );
      await updateRoutine(
        {
          ...target,
          exerciseAssignments: cleanSupersetSingles(nextAssignments),
        },
        { recordBackup: false }
      );
      return groupId;
    },
    [routinesRef, updateRoutine]
  );

  const ungroupRoutineExerciseSuperset = useCallback(
    async (routineId: string, assignmentId: string): Promise<void> => {
      const target = routinesRef.current.find((r) => r.id === routineId);
      if (!target) return;

      const nextAssignments = (target.exerciseAssignments || []).map((a) => {
        if (a.id !== assignmentId) return a;
        const { supersetGroupId: _removed, ...rest } = a;
        return rest;
      });
      await updateRoutine(
        {
          ...target,
          exerciseAssignments: cleanSupersetSingles(nextAssignments),
        },
        { recordBackup: false }
      );
    },
    [routinesRef, updateRoutine]
  );

  // ==========================================
  // USER PREFERENCES ACTION
  // ==========================================

  const updateUserPreferences = useCallback(
    async (
      patch: Partial<UserPreferences>
    ): Promise<{ success: boolean; preferences?: UserPreferences; error?: string }> => {
      if (patch.defaultRestSeconds !== undefined) {
        if (
          typeof patch.defaultRestSeconds !== 'number' ||
          !Number.isFinite(patch.defaultRestSeconds) ||
          patch.defaultRestSeconds < 10 ||
          patch.defaultRestSeconds > 3600
        ) {
          return { success: false, error: 'Default rest duration must be between 10 and 3600 seconds.' };
        }
      }
      if (patch.weightIncrementKg !== undefined) {
        if (
          typeof patch.weightIncrementKg !== 'number' ||
          !Number.isFinite(patch.weightIncrementKg) ||
          patch.weightIncrementKg < 0.25 ||
          patch.weightIncrementKg > 50
        ) {
          return { success: false, error: 'Weight increment must be between 0.25 and 50 kg.' };
        }
      }

      const now = Date.now();
      const nextPreferences = sanitizeUserPreferences({
        ...appStateRef.current.preferences,
        ...patch,
      });
      const nextState: AppState = {
        ...appStateRef.current,
        preferences: nextPreferences,
        updatedAt: now,
      };

      const commitRes = commitFitnessSnapshot({ appState: nextState });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when updating preferences.');
      }

      if (user) {
        try {
          await saveAppState(user.uid, { preferences: nextPreferences, updatedAt: now }, true);
        } catch (err) {
          console.error('Failed to sync user preferences to cloud', err);
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
          setSyncStatus('failed');
          setSyncError('Saved preferences locally, but cloud sync failed.');
        }
      }

      return { success: true, preferences: nextPreferences };
    },
    [user, appStateRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const resetDefaultProgramsAndRoutines = useCallback(async (): Promise<void> => {
    const now = Date.now();
    const anchorDate = appStateRef.current.cycleStart || dk(new Date());
    await pushAutoBackup(
      programsRef.current,
      routinesRef.current,
      logsRef.current,
      appStateRef.current,
      'manual',
      'Pre-Reset Programs & Routines Savepoint',
      exerciseDefsRef.current
    );

    const defaultProgram = sanitizeTrainingProgram(
      { ...createInitialProgram(anchorDate), createdAt: now, updatedAt: now },
      DEFAULT_PROGRAM_ID
    );
    const defaultRoutines = INITIAL_ROUTINES.map((r) =>
      sanitizeRoutine({ ...r, createdAt: now, updatedAt: now }, r.id)
    );
    const defaultRoutineIds = new Set(defaultRoutines.map((r) => r.id));
    const removedProgramIds = programsRef.current
      .map((p) => p.id)
      .filter((id) => id !== DEFAULT_PROGRAM_ID);
    const removedRoutineIds = routinesRef.current
      .map((r) => r.id)
      .filter((id) => !defaultRoutineIds.has(id));

    if (user?.uid) {
      removeDeletedId('programs', DEFAULT_PROGRAM_ID, user.uid);
      defaultRoutines.forEach((r) => removeDeletedId('routines', r.id, user.uid));
      removedProgramIds.forEach((id) => trackDeletedId('programs', id, user.uid));
      removedRoutineIds.forEach((id) => trackDeletedId('routines', id, user.uid));
    }

    const nextState: AppState = {
      ...appStateRef.current,
      activeProgramId: DEFAULT_PROGRAM_ID,
      cycleStart: anchorDate,
      cycleStartUpdatedAt: now,
      updatedAt: now,
    };

    const commitRes = commitFitnessSnapshot({
      programs: [defaultProgram],
      routines: defaultRoutines,
      appState: nextState,
    });
    if (!commitRes || commitRes.success !== true) {
      throw new Error('Local snapshot commit did not report success when resetting programs and routines.');
    }

    if (user) {
      try {
        await saveProgramsBatch(user.uid, [defaultProgram]);
        await saveRoutinesBatch(user.uid, defaultRoutines);
        await saveAppState(
          user.uid,
          {
            activeProgramId: DEFAULT_PROGRAM_ID,
            cycleStart: anchorDate,
            cycleStartUpdatedAt: now,
            updatedAt: now,
          },
          true
        );
        if (removedProgramIds.length > 0) {
          await deleteProgramsBatch(user.uid, removedProgramIds);
          removedProgramIds.forEach((id) => removeDeletedId('programs', id, user.uid));
        }
        if (removedRoutineIds.length > 0) {
          await deleteRoutinesBatch(user.uid, removedRoutineIds);
          removedRoutineIds.forEach((id) => removeDeletedId('routines', id, user.uid));
        }
      } catch (err) {
        console.error('Failed to sync reset programs and routines to cloud', err);
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
        setSyncStatus('failed');
        setSyncError('Reset default programs & routines locally, but cloud sync failed.');
      }
    }
  }, [
    user,
    programsRef,
    routinesRef,
    logsRef,
    appStateRef,
    exerciseDefsRef,
    commitFitnessSnapshot,
    pushAutoBackup,
    setSyncStatus,
    setSyncError,
  ]);

  return useMemo(
    () => ({
      createProgram,
      updateProgram,
      duplicateProgram,
      archiveProgram,
      restoreProgram,
      setActiveProgram,
      updateProgramSchedule,
      createRoutine,
      setRoutines,
      updateRoutine,
      duplicateRoutine,
      archiveRoutine,
      restoreRoutine,
      reorderRoutines,
      assignExerciseToRoutine,
      removeExerciseFromRoutine,
      reorderRoutineExercises,
      updateRoutineExercise,
      groupRoutineExercisesSuperset,
      ungroupRoutineExerciseSuperset,
      updateUserPreferences,
      resetDefaultProgramsAndRoutines,
    }),
    [
      createProgram,
      updateProgram,
      duplicateProgram,
      archiveProgram,
      restoreProgram,
      setActiveProgram,
      updateProgramSchedule,
      createRoutine,
      setRoutines,
      updateRoutine,
      duplicateRoutine,
      archiveRoutine,
      restoreRoutine,
      reorderRoutines,
      assignExerciseToRoutine,
      removeExerciseFromRoutine,
      reorderRoutineExercises,
      updateRoutineExercise,
      groupRoutineExercisesSuperset,
      ungroupRoutineExerciseSuperset,
      updateUserPreferences,
      resetDefaultProgramsAndRoutines,
    ]
  );
}
