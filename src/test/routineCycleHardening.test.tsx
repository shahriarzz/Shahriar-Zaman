// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let mockForceReducedMotion: boolean | null = null;
vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return {
    ...actual,
    useReducedMotion: () => mockForceReducedMotion ?? actual.useReducedMotion(),
  };
});
import {
  ACTIVE_SESSION_DRAFT_VERSION,
  CURRENT_SCHEMA_VERSION,
  ExerciseDefinition,
  LegacyWorkout,
  Routine,
  SessionLog,
  TrainingProgram,
} from '../types/fitness';
import {
  createInitialProgram,
  INITIAL_EXERCISE_DEFINITIONS,
  INITIAL_PROGRAM_SLOTS,
  INITIAL_ROUTINES,
} from '../types/initialData';
import {
  getCycleDay,
  getAdjustedCycleStart,
  dk,
  isValidCalendarDate,
  CYCLE_LENGTH
} from '../utils/fitnessCalculations';
import {
  buildValidatedCoreWorkoutMap,
  selectNextCycleDay,
  selectCycleDayForDate,
  selectCoreWorkoutForCycleDay,
  selectTodayCoreWorkout,
  buildFitnessIndex
} from '../utils/fitnessDerivedSelectors';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { loadInitialFitnessData } from '../utils/fitnessMigration';
import { SessionView } from '../components/SessionView';
import { CycleEditor } from '../components/manage/CycleEditor';
import { Dashboard } from '../components/Dashboard';
import { Calendar } from '../components/Calendar';
import { FitnessContext, FitnessContextType } from '../context/FitnessContext';
import { ActiveSessionProvider } from '../context/ActiveSessionContext';
import { FitnessDerivedProvider, FitnessDerivedContext } from '../context/FitnessDerivedContext';
import { ConfirmContext } from '../context/ConfirmContext';
import {
  makeTestAppState,
  makeTestProgram,
  makeTestRoutine,
  makeTestSessionLog,
} from './testFixtures';

describe('Routine Cycle Verification and Regression Hardening', () => {
  const initialRoutines: Routine[] = INITIAL_ROUTINES;
  const initialDefs: ExerciseDefinition[] = INITIAL_EXERCISE_DEFINITIONS;
  const defsMap = createExerciseDefinitionMap(initialDefs);

  const initialLegacyWorkouts: LegacyWorkout[] = INITIAL_PROGRAM_SLOTS.map((slot) => {
    const routine = initialRoutines.find(r => r.id === slot.routineId);
    return {
      id: routine?.id || `rest-${slot.position}`,
      name: routine?.name || slot.label || 'Recovery Day',
      type: routine?.type || 'rest',
      badge: routine?.badge || `DAY ${slot.position}`,
      cycleDay: slot.position,
      isCore: true,
      restNotes: routine?.restNotes,
      ...(routine?.cardio ? { cardio: routine.cardio } : {}),
      exercises: (routine?.exerciseAssignments || []).map(a => ({
        exerciseDefinitionId: a.exerciseDefinitionId,
        sets: a.prescribedSets,
        reps: a.prescribedReps,
        rest: `${a.restSeconds}s`,
        note: a.note,
        tags: a.tags,
      })),
    };
  });

  function createMockFitnessContext(overrides: Partial<FitnessContextType> = {}): FitnessContextType {
    const cycleAnchor = overrides.appState?.cycleStart ?? dk();
    const defaultProg = createInitialProgram(isValidCalendarDate(cycleAnchor) ? cycleAnchor : dk());
    const programs = overrides.programs ?? [defaultProg];
    const activeProg = overrides.activeProgram !== undefined
      ? overrides.activeProgram
      : programs.find(p => p.id === (overrides.appState?.activeProgramId ?? defaultProg.id)) ?? defaultProg;

    return {
      user: null,
      loading: false,
      syncStatus: 'idle',
      syncError: null,
      login: vi.fn(),
      logout: vi.fn(),
      retrySync: vi.fn(),
      accountResetStatus: 'idle',
      accountResetError: null,
      retryAccountReset: vi.fn().mockResolvedValue({ success: true }),
      exerciseDefinitions: initialDefs,
      programs,
      routines: initialRoutines,
      activeProgram: activeProg,
      logs: {},
      appState: makeTestAppState({ cycleStart: cycleAnchor, activeProgramId: activeProg?.id ?? null }),
      migrationWarnings: [],
      dismissMigrationWarnings: vi.fn(),
      databaseLifecycleState: { phase: 'ready' },
      retryStorageCommit: vi.fn().mockReturnValue({ success: true }),
      addExerciseDefinition: vi.fn(),
      updateExerciseDefinition: vi.fn(),
      archiveExerciseDefinition: vi.fn(),
      unarchiveExerciseDefinition: vi.fn(),
      permanentlyDeleteUnusedExerciseDefinition: vi.fn().mockResolvedValue({ success: true }),
      createProgram: vi.fn(),
      updateProgram: vi.fn(),
      duplicateProgram: vi.fn().mockResolvedValue(null),
      archiveProgram: vi.fn(),
      restoreProgram: vi.fn(),
      setActiveProgram: vi.fn().mockResolvedValue({ success: true }),
      updateProgramSchedule: vi.fn().mockResolvedValue({ success: true }),
      createRoutine: vi.fn(),
      setRoutines: vi.fn(),
      updateRoutine: vi.fn(),
      duplicateRoutine: vi.fn().mockResolvedValue(null),
      archiveRoutine: vi.fn(),
      restoreRoutine: vi.fn(),
      reorderRoutines: vi.fn(),
      assignExerciseToRoutine: vi.fn().mockResolvedValue(null),
      removeExerciseFromRoutine: vi.fn(),
      reorderRoutineExercises: vi.fn(),
      updateRoutineExercise: vi.fn(),
      groupRoutineExercisesSuperset: vi.fn().mockResolvedValue(null),
      ungroupRoutineExerciseSuperset: vi.fn(),
      updateUserPreferences: vi.fn().mockResolvedValue({ success: true }),
      resetDefaultProgramsAndRoutines: vi.fn().mockResolvedValue(undefined),
      addLog: vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false }),
      deleteLog: vi.fn(),
      resetLogs: vi.fn(),
      updateCycleStart: vi.fn().mockResolvedValue(undefined),
      commitFitnessSnapshot: vi.fn((partial) => ({
        success: true,
        snapshot: {
          exerciseDefinitions: partial.exerciseDefinitions ?? initialDefs,
          programs: partial.programs ?? programs,
          routines: partial.routines ?? initialRoutines,
          logs: partial.logs ?? {},
          appState: partial.appState ?? makeTestAppState({ cycleStart: cycleAnchor })
        }
      })),
      activeSession: null,
      startActiveSession: vi.fn(),
      updateActiveSessionSets: vi.fn(),
      clearActiveSession: vi.fn(),
      logBodyWeight: vi.fn(),
      deleteBodyWeight: vi.fn(),
      pushAutoBackup: vi.fn().mockResolvedValue({ success: true }),
      getAutoBackups: vi.fn().mockReturnValue([]),
      clearAutoBackups: vi.fn().mockResolvedValue({ success: true }),
      restoreAutoBackup: vi.fn().mockResolvedValue({ success: true, message: '', restoreStatus: 'restored_locally' }),
      createManualBackup: vi.fn().mockResolvedValue({ success: true, message: '' }),
      exportBackup: vi.fn().mockReturnValue('{}'),
      exportHistoryCsv: vi.fn().mockReturnValue(''),
      validateBackupImport: vi.fn().mockReturnValue({ success: true }),
      importBackup: vi.fn().mockResolvedValue({ success: true, message: '', restoreStatus: 'restored_locally' }),
      retryPendingCloudSync: vi.fn().mockResolvedValue({ success: true, message: '', restoreStatus: 'fully_synced' }),
      isBackupsLoading: false,
      hasPendingCloudSync: false,
      pendingCloudSyncError: null,
      ...overrides
    };
  }

  describe('P1 — Core Workout Map Validation & Order-Independent Fallback', () => {
    it('1. Valid 8-day core workouts assemble clean map with isValid: true and 0 errors', () => {
      const result = buildValidatedCoreWorkoutMap(initialLegacyWorkouts);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.coreWorkoutByCycleDayMap.size).toBe(CYCLE_LENGTH);

      for (let day = 1; day <= CYCLE_LENGTH; day++) {
        const wo = result.coreWorkoutByCycleDayMap.get(day) as LegacyWorkout;
        expect(wo).toBeDefined();
        expect(wo?.cycleDay).toBe(day);
        expect(wo?.isCore).toBe(true);
      }
    });

    it('2. Duplicate Day 1 with default routine first resolves Day 1 to canonical push-a', () => {
      const defaultFirst: LegacyWorkout[] = [
        ...initialLegacyWorkouts,
        {
          id: 'custom-push-dupe',
          name: 'Custom Competing Push',
          type: 'push',
          badge: 'DAY 1 · COMPETING',
          cycleDay: 1,
          isCore: true,
          exercises: []
        }
      ];

      const result = buildValidatedCoreWorkoutMap(defaultFirst);
      expect(result.isValid).toBe(false);
      expect(result.errors.some(e => e.includes('Duplicate core workout cycleDay 1'))).toBe(true);

      const resolvedDay1 = result.coreWorkoutByCycleDayMap.get(1) as LegacyWorkout;
      expect(resolvedDay1?.id).toBe('push-a');
      expect(resolvedDay1?.isCore).toBe(true);
    });

    it('3. Duplicate Day 1 with custom routine first resolves Day 1 to canonical push-a', () => {
      const customFirst: LegacyWorkout[] = [
        {
          id: 'custom-push-dupe',
          name: 'Custom Competing Push',
          type: 'push',
          badge: 'DAY 1 · COMPETING',
          cycleDay: 1,
          isCore: true,
          exercises: []
        },
        ...initialLegacyWorkouts
      ];

      const result = buildValidatedCoreWorkoutMap(customFirst);
      expect(result.isValid).toBe(false);
      expect(result.errors.some(e => e.includes('Duplicate core workout cycleDay 1'))).toBe(true);

      // Deterministic fallback contract: MUST NOT select custom-push-dupe merely because it was first in array!
      const resolvedDay1 = result.coreWorkoutByCycleDayMap.get(1) as LegacyWorkout;
      expect(resolvedDay1?.id).toBe('push-a');
      expect(resolvedDay1?.isCore).toBe(true);
    });

    it('4. Duplicate Day 1 with two conflicting custom entries resolves Day 1 to canonical push-a regardless of order', () => {
      const customA: LegacyWorkout = {
        id: 'custom-a',
        name: 'Custom Push A',
        type: 'push',
        badge: 'DAY 1 · A',
        cycleDay: 1,
        isCore: true,
        exercises: []
      };
      const customB: LegacyWorkout = {
        id: 'custom-b',
        name: 'Custom Push B',
        type: 'push',
        badge: 'DAY 1 · B',
        cycleDay: 1,
        isCore: true,
        exercises: []
      };

      const others = initialLegacyWorkouts.filter(w => w.cycleDay !== 1);

      // Order 1: customA before customB
      const resultOrder1 = buildValidatedCoreWorkoutMap([customA, customB, ...others]);
      expect(resultOrder1.isValid).toBe(false);
      expect(resultOrder1.coreWorkoutByCycleDayMap.get(1)?.id).toBe('push-a');

      // Order 2: customB before customA
      const resultOrder2 = buildValidatedCoreWorkoutMap([customB, customA, ...others]);
      expect(resultOrder2.isValid).toBe(false);
      expect(resultOrder2.coreWorkoutByCycleDayMap.get(1)?.id).toBe('push-a');
    });

    it('5. Valid customized Day 2 is preserved when Day 1 is duplicated', () => {
      const customDay2: LegacyWorkout = {
        id: 'pull-a-custom',
        name: 'Heavy Pull Specialized',
        type: 'pull',
        badge: 'DAY 2 · HEAVY PULL',
        cycleDay: 2,
        isCore: true,
        exercises: []
      };

      const workoutsWithDupeDay1AndCustomDay2: LegacyWorkout[] = [
        ...initialLegacyWorkouts.filter(w => w.cycleDay !== 2),
        customDay2,
        {
          id: 'competing-day-1',
          name: 'Extra Day 1',
          type: 'push',
          badge: 'DAY 1 · EXTRA',
          cycleDay: 1,
          isCore: true,
          exercises: []
        }
      ];

      const result = buildValidatedCoreWorkoutMap(workoutsWithDupeDay1AndCustomDay2);
      expect(result.isValid).toBe(false);
      // Day 1 has duplicate -> falls back to initial push-a
      expect(result.coreWorkoutByCycleDayMap.get(1)?.id).toBe('push-a');
      // Day 2 has exactly 1 valid core workout -> preserves user's custom routine!
      expect(result.coreWorkoutByCycleDayMap.get(2)?.id).toBe('pull-a-custom');
      expect(result.coreWorkoutByCycleDayMap.get(2)?.name).toBe('Heavy Pull Specialized');
    });

    it('6. Detects invalid cycleDay (out of bounds or non-integer) and provides safe initial fallback', () => {
      const invalidWorkouts: LegacyWorkout[] = initialLegacyWorkouts.map(w => {
        if (w.cycleDay === 3) {
          return { ...w, cycleDay: 9 as any }; // Out of bounds
        }
        return w;
      });

      const result = buildValidatedCoreWorkoutMap(invalidWorkouts);
      expect(result.isValid).toBe(false);
      expect(result.errors.some(e => e.includes('Invalid core workout cycleDay "9"'))).toBe(true);
      expect(result.errors.some(e => e.includes('Missing core workout for cycle day 3'))).toBe(true);

      // Deterministic fallback for day 3 must be populated from initial data (hybrid-a)
      const day3Wo = result.coreWorkoutByCycleDayMap.get(3);
      expect(day3Wo).toBeDefined();
      expect(day3Wo?.id).toBe('hybrid-a');
    });

    it('7. Keeps bonus workouts strictly outside the core-day mapping using strict isCore === true', () => {
      const workoutsWithBonus: LegacyWorkout[] = [
        ...initialLegacyWorkouts,
        {
          id: 'date-night-bonus',
          name: 'Date Night Mobility',
          type: 'date',
          badge: 'BONUS',
          isCore: false,
          cycleDay: 1, // Mistakenly has cycleDay assigned
          exercises: []
        },
        {
          id: 'truthy-core-bonus',
          name: 'Non-boolean Core',
          type: 'custom',
          badge: 'BONUS 2',
          isCore: ('yes' as unknown) as boolean, // Truthy but not boolean true
          cycleDay: 1,
          exercises: []
        }
      ];

      const result = buildValidatedCoreWorkoutMap(workoutsWithBonus);
      expect(result.coreWorkoutByCycleDayMap.get(1)?.id).toBe('push-a');
      expect((result.coreWorkoutByCycleDayMap.get(1) as LegacyWorkout)?.isCore).toBe(true);
    });

    it('8. Detects missing cycle days and restores safe initial fallback', () => {
      const strippedWorkouts = initialLegacyWorkouts.filter(w => w.cycleDay !== 5 && w.cycleDay !== 6);
      const result = buildValidatedCoreWorkoutMap(strippedWorkouts);

      expect(result.isValid).toBe(false);
      expect(result.errors.some(e => e.includes('Missing core workout for cycle day 5'))).toBe(true);
      expect(result.errors.some(e => e.includes('Missing core workout for cycle day 6'))).toBe(true);

      expect(result.coreWorkoutByCycleDayMap.get(5)?.id).toBe('push-b');
      expect(result.coreWorkoutByCycleDayMap.get(6)?.id).toBe('pull-b');
    });
  });

  describe('P1 — Anchor Calendar Validation & One-Time Storage Repair', () => {
    beforeEach(() => {
      localStorage.clear();
    });

    it('1. isValidCalendarDate validates strict YYYY-MM-DD and actual calendar validity', () => {
      // Valid calendar dates
      expect(isValidCalendarDate('2026-10-01')).toBe(true);
      expect(isValidCalendarDate('2024-02-29')).toBe(true); // Leap year
      expect(isValidCalendarDate('2026-12-31')).toBe(true);

      // Missing, empty, or wrong type
      expect(isValidCalendarDate(null)).toBe(false);
      expect(isValidCalendarDate(undefined)).toBe(false);
      expect(isValidCalendarDate('')).toBe(false);
      expect(isValidCalendarDate(12345)).toBe(false);
      expect(isValidCalendarDate({})).toBe(false);

      // Malformed date formats
      expect(isValidCalendarDate('not-a-date')).toBe(false);
      expect(isValidCalendarDate('2026-10')).toBe(false);
      expect(isValidCalendarDate('2026-1-1')).toBe(false);
      expect(isValidCalendarDate('2026/10/01')).toBe(false);

      // Impossible calendar dates
      expect(isValidCalendarDate('2026-02-31')).toBe(false);
      expect(isValidCalendarDate('2026-04-31')).toBe(false); // April has 30 days
      expect(isValidCalendarDate('2025-02-29')).toBe(false); // 2025 is not a leap year
    });

    it('2. getCycleDay falls back to target date when cycleStart is invalid without throwing or mutating', () => {
      const targetDate = '2026-10-05';

      expect(getCycleDay('not-a-date', targetDate)).toBe(1);
      expect(getCycleDay('2026-02-31', targetDate)).toBe(1);
      expect(getCycleDay(undefined, targetDate)).toBe(1);
      expect(getCycleDay(null as any, targetDate)).toBe(1);
    });

    it('3. loadInitialFitnessData repairs invalid anchor in canonical snapshot once to storage', () => {
      const initialProgram = createInitialProgram('2026-02-31');
      const invalidSnapshot = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        timestamp: 1000,
        data: {
          exerciseDefinitions: initialDefs,
          programs: [initialProgram],
          routines: initialRoutines,
          logs: {},
          appState: makeTestAppState({ cycleStart: '2026-02-31', activeProgramId: initialProgram.id }) // Impossible calendar date!
        }
      };

      localStorage.setItem('gl_database_snapshot', JSON.stringify(invalidSnapshot));
      localStorage.setItem('gl_schema_version', String(CURRENT_SCHEMA_VERSION));

      const loaded = loadInitialFitnessData();

      // Repaired anchor must be valid calendar date
      expect(isValidCalendarDate(loaded.appState.cycleStart)).toBe(true);
      expect(loaded.appState.cycleStart).toBe(dk());

      // Repaired anchor must have been persisted back to localStorage
      const updatedSnapshotRaw = localStorage.getItem('gl_database_snapshot');
      expect(updatedSnapshotRaw).not.toBeNull();
      const updatedSnapshot = JSON.parse(updatedSnapshotRaw!);
      expect(updatedSnapshot.data.appState.cycleStart).toBe(dk());

      const updatedStateRaw = localStorage.getItem('gl_state');
      expect(updatedStateRaw).not.toBeNull();
      const updatedState = JSON.parse(updatedStateRaw!);
      expect(updatedState.cycleStart).toBe(dk());
    });

    it('4. loadInitialFitnessData preserves valid anchor without resetting cycle', () => {
      const validAnchor = '2026-05-10';
      const initialProgram = createInitialProgram(validAnchor);
      const validSnapshot = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        timestamp: 1000,
        data: {
          exerciseDefinitions: initialDefs,
          programs: [initialProgram],
          routines: initialRoutines,
          logs: {},
          appState: makeTestAppState({ cycleStart: validAnchor, activeProgramId: initialProgram.id })
        }
      };

      localStorage.setItem('gl_database_snapshot', JSON.stringify(validSnapshot));
      localStorage.setItem('gl_schema_version', String(CURRENT_SCHEMA_VERSION));

      const loaded = loadInitialFitnessData();
      expect(loaded.appState.cycleStart).toBe(validAnchor);
    });
  });

  describe('P1 — CycleEditor Schedule Slot & Validation Regression Suite', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('1. Unscheduled bonus routines remain outside the 8-day rotation schedule slots', async () => {
      const bonusRoutine = makeTestRoutine({
        id: 'date-night-bonus',
        name: 'Date Night Mobility Protocol',
        type: 'date',
        badge: 'BONUS',
        exerciseAssignments: []
      });
      const program = createInitialProgram('2026-10-01');
      const routineList: Routine[] = [...initialRoutines, bonusRoutine];
      const ctx = createMockFitnessContext({ programs: [program], routines: routineList });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={ctx}>
            <CycleEditor program={program} routines={routineList} onSelectRoutine={vi.fn()} />
          </FitnessContext.Provider>
        );
      });

      const cycleSlots = container.querySelectorAll('[data-testid^="cycle-slot-"]');
      expect(cycleSlots).toHaveLength(CYCLE_LENGTH);
      expect(cycleSlots[0].textContent).toContain('Push Day A');
      expect(cycleSlots[0].textContent).not.toContain('Date Night Mobility Protocol');
    });

    it('2. Surfaces validation warning when a rotation slot references a missing or archived routine', async () => {
      const archivedRoutine = makeTestRoutine({
        id: 'archived-push',
        name: 'Archived Push',
        type: 'push',
        status: 'archived',
        exerciseAssignments: []
      });
      const baseProgram = createInitialProgram('2026-10-01');
      const brokenProgram: TrainingProgram = {
        ...baseProgram,
        schedule: {
          mode: 'rotation',
          anchorDate: '2026-10-01',
          cycleLength: 8,
          progressionMode: 'carry_forward',
          slots: [
            { position: 1, kind: 'routine', routineId: 'archived-push' },
            ...(baseProgram.schedule.mode === 'rotation' ? baseProgram.schedule.slots.slice(1) : []),
          ],
        },
      };
      const routines = [...initialRoutines, archivedRoutine];
      const ctx = createMockFitnessContext({ programs: [brokenProgram], routines });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={ctx}>
            <CycleEditor program={brokenProgram} routines={routines} onSelectRoutine={vi.fn()} />
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('Schedule validation warnings');
      const cycleSlots = container.querySelectorAll('[data-testid^="cycle-slot-"]');
      expect(cycleSlots).toHaveLength(CYCLE_LENGTH);
    });

    it('3. Renders valid rotation slots in ascending order from Day 1 through Day 8 with customizations preserved', async () => {
      const customPull = makeTestRoutine({
        id: 'custom-pull-day-2',
        name: 'Custom Hypertrophy Pull',
        type: 'pull',
        badge: 'DAY 2 · PULL',
        exerciseAssignments: []
      });
      const baseProgram = createInitialProgram('2026-10-01');
      const customProgram: TrainingProgram = {
        ...baseProgram,
        schedule: {
          mode: 'rotation',
          anchorDate: '2026-10-01',
          cycleLength: 8,
          progressionMode: 'carry_forward',
          slots: (baseProgram.schedule.mode === 'rotation' ? baseProgram.schedule.slots : []).map((s) =>
            s.position === 2 ? { ...s, routineId: 'custom-pull-day-2' } : s
          ),
        },
      };
      const routines = [customPull, ...initialRoutines];
      const ctx = createMockFitnessContext({ programs: [customProgram], routines });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={ctx}>
            <CycleEditor program={customProgram} routines={routines} onSelectRoutine={vi.fn()} />
          </FitnessContext.Provider>
        );
      });

      const cycleSlots = container.querySelectorAll('[data-testid^="cycle-slot-"]');
      expect(cycleSlots).toHaveLength(CYCLE_LENGTH);

      const dayNumbers = Array.from(cycleSlots).map(el =>
        el.querySelector('.font-display')?.textContent?.trim()
      );
      expect(dayNumbers).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);

      const slot2 = container.querySelector('[data-testid="cycle-slot-2"]')!;
      expect(slot2.textContent).toContain('Custom Hypertrophy Pull');
    });

    it('4. Clicking Open Routine on a scheduled slot invokes onSelectRoutine with its routine ID', async () => {
      const onSelectRoutine = vi.fn();
      const program = createInitialProgram('2026-10-01');
      const ctx = createMockFitnessContext({ programs: [program], routines: initialRoutines });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={ctx}>
            <CycleEditor program={program} routines={initialRoutines} onSelectRoutine={onSelectRoutine} />
          </FitnessContext.Provider>
        );
      });

      const slot1 = container.querySelector('[data-testid="cycle-slot-1"]')!;
      const openBtn = Array.from(slot1.querySelectorAll('button')).find(
        b => b.textContent?.includes('Open Routine')
      ) as HTMLButtonElement;
      expect(openBtn).toBeDefined();

      await act(async () => {
        openBtn.click();
      });

      expect(onSelectRoutine).toHaveBeenCalledTimes(1);
      expect(onSelectRoutine).toHaveBeenCalledWith('push-a');
    });
  });

  describe('P1 — Production Component Testing: SessionView Finish Transaction & Failure Contract', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('Scenario 1: Complete expected core workout: log persisted, anchor untouched, draft cleared in order', async () => {
      const today = dk();
      const callOrder: string[] = [];
      const mockAddLog = vi.fn().mockImplementation(async () => {
        callOrder.push('addLog');
        return { success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false };
      });
      const mockUpdateCycleStart = vi.fn().mockImplementation(async () => {
        callOrder.push('updateCycleStart');
      });
      const mockClearActiveSession = vi.fn().mockImplementation(() => {
        callOrder.push('clearActiveSession');
      });

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart: today }),
        addLog: mockAddLog,
        updateCycleStart: mockUpdateCycleStart,
        clearActiveSession: mockClearActiveSession
      });

      const derivedIndex = buildFitnessIndex([], defsMap, today);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedContext.Provider
              value={
                {
                  index: derivedIndex,
                  getLatestForExercise: () => null,
                  getLatestForAssignment: () => null,
                  getWeightPRForExercise: () => null,
                  getE1RMPRForExercise: () => null,
                  getHistoryForExercise: () => []
                } as any
              }
            >
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <SessionView routineId="push-a" onExit={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedContext.Provider>
          </FitnessContext.Provider>
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const finishBtn = buttons.find(b => b.textContent?.includes('Finish') || b.textContent?.includes('✓'));
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn!.click();
      });

      const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn).toBeDefined();
      await act(async () => {
        confirmBtn!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).not.toHaveBeenCalled();
      expect(mockClearActiveSession).toHaveBeenCalledTimes(1);
      expect(callOrder).toEqual(['addLog', 'clearActiveSession']);
      expect(container.textContent).toContain('Session Cleared');
    });

    it('Scenario 2: Establish initial cycleStart when missing: operations execute in strict sequence (addLog -> updateCycleStart -> clearActiveSession)', async () => {
      const today = dk();
      const callOrder: string[] = [];
      const mockAddLog = vi.fn().mockImplementation(async () => {
        callOrder.push('addLog');
        return { success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false };
      });
      const mockUpdateCycleStart = vi.fn().mockImplementation(async () => {
        callOrder.push('updateCycleStart');
      });
      const mockClearActiveSession = vi.fn().mockImplementation(() => {
        callOrder.push('clearActiveSession');
      });

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart: '' }),
        addLog: mockAddLog,
        updateCycleStart: mockUpdateCycleStart,
        clearActiveSession: mockClearActiveSession
      });

      const derivedIndex = buildFitnessIndex([], defsMap, today);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedContext.Provider
              value={
                {
                  index: derivedIndex,
                  getLatestForExercise: () => null,
                  getLatestForAssignment: () => null,
                  getWeightPRForExercise: () => null,
                  getE1RMPRForExercise: () => null,
                  getHistoryForExercise: () => []
                } as any
              }
            >
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <SessionView routineId="push-b" onExit={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedContext.Provider>
          </FitnessContext.Provider>
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const finishBtn = buttons.find(b => b.textContent?.includes('Finish') || b.textContent?.includes('✓'));
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn!.click();
      });

      const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn).toBeDefined();
      await act(async () => {
        confirmBtn!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).toHaveBeenCalledTimes(1);
      const expectedAdjustedAnchor = getAdjustedCycleStart(5, today);
      expect(mockUpdateCycleStart).toHaveBeenCalledWith(expectedAdjustedAnchor);
      expect(mockClearActiveSession).toHaveBeenCalledTimes(1);
      expect(callOrder).toEqual(['addLog', 'updateCycleStart', 'clearActiveSession']);
    });

    it('Scenario 2b: Completing out-of-order core workout when valid cycleStart exists preserves historical cycleStart', async () => {
      const today = dk();
      const mockAddLog = vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false });
      const mockUpdateCycleStart = vi.fn().mockResolvedValue(undefined);
      const mockClearActiveSession = vi.fn();

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart: today }),
        addLog: mockAddLog,
        updateCycleStart: mockUpdateCycleStart,
        clearActiveSession: mockClearActiveSession
      });

      const derivedIndex = buildFitnessIndex([], defsMap, today);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedContext.Provider
              value={
                {
                  index: derivedIndex,
                  getLatestForExercise: () => null,
                  getLatestForAssignment: () => null,
                  getWeightPRForExercise: () => null,
                  getE1RMPRForExercise: () => null,
                  getHistoryForExercise: () => []
                } as any
              }
            >
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <SessionView routineId="push-b" onExit={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedContext.Provider>
          </FitnessContext.Provider>
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const finishBtn = buttons.find(b => b.textContent?.includes('Finish') || b.textContent?.includes('✓'));
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn!.click();
      });

      const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn).toBeDefined();
      await act(async () => {
        confirmBtn!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).not.toHaveBeenCalled();
      expect(mockClearActiveSession).toHaveBeenCalledTimes(1);
    });

    it('Scenario 3: Complete bonus workout: cycleStart is unchanged', async () => {
      const today = dk();
      const mockAddLog = vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false });
      const mockUpdateCycleStart = vi.fn().mockResolvedValue(undefined);
      const mockClearActiveSession = vi.fn();

      const bonusRoutine = makeTestRoutine({
        id: 'bonus-mobility',
        name: 'Bonus Mobility Protocol',
        badge: 'BONUS',
        type: 'date',
        exerciseAssignments: []
      });

      const contextValue = createMockFitnessContext({
        routines: [...initialRoutines, bonusRoutine],
        appState: makeTestAppState({ cycleStart: today }),
        addLog: mockAddLog,
        updateCycleStart: mockUpdateCycleStart,
        clearActiveSession: mockClearActiveSession
      });

      const derivedIndex = buildFitnessIndex([], defsMap, today);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedContext.Provider
              value={
                {
                  index: derivedIndex,
                  getLatestForExercise: () => null,
                  getLatestForAssignment: () => null,
                  getWeightPRForExercise: () => null,
                  getE1RMPRForExercise: () => null,
                  getHistoryForExercise: () => []
                } as any
              }
            >
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <SessionView routineId="bonus-mobility" onExit={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedContext.Provider>
          </FitnessContext.Provider>
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const finishBtn = buttons.find(b => b.textContent?.includes('Finish') || b.textContent?.includes('✓'));
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).not.toHaveBeenCalled();
      expect(mockClearActiveSession).toHaveBeenCalledTimes(1);
    });

    it('Scenario 7: Failed addLog persistence: cycle not realigned and active session draft preserved', async () => {
      const today = dk();
      const mockAddLog = vi.fn().mockRejectedValue(new Error('IndexedDB storage quota exceeded'));
      const mockUpdateCycleStart = vi.fn().mockResolvedValue(undefined);
      const mockClearActiveSession = vi.fn();

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart: today }),
        addLog: mockAddLog,
        updateCycleStart: mockUpdateCycleStart,
        clearActiveSession: mockClearActiveSession
      });

      const derivedIndex = buildFitnessIndex([], defsMap, today);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedContext.Provider
              value={
                {
                  index: derivedIndex,
                  getLatestForExercise: () => null,
                  getLatestForAssignment: () => null,
                  getWeightPRForExercise: () => null,
                  getE1RMPRForExercise: () => null,
                  getHistoryForExercise: () => []
                } as any
              }
            >
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <SessionView routineId="push-b" onExit={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedContext.Provider>
          </FitnessContext.Provider>
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const finishBtn = buttons.find(b => b.textContent?.includes('Finish') || b.textContent?.includes('✓'));
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn!.click();
      });

      const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn).toBeDefined();
      await act(async () => {
        confirmBtn!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).not.toHaveBeenCalled();
      expect(mockClearActiveSession).not.toHaveBeenCalled();
      expect(container.textContent).not.toContain('Session Cleared');
      expect(finishBtn).toBeDefined();
    });

    it('Failure Contract: updateCycleStart absorbs cloud failure internally while local update succeeds', async () => {
      const today = dk();
      const mockAddLog = vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: true, cloudAttempted: true });
      const mockUpdateCycleStart = vi.fn().mockImplementation(async () => Promise.resolve());
      const mockClearActiveSession = vi.fn();

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart: '' }),
        addLog: mockAddLog,
        updateCycleStart: mockUpdateCycleStart,
        clearActiveSession: mockClearActiveSession
      });

      const derivedIndex = buildFitnessIndex([], defsMap, today);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedContext.Provider
              value={
                {
                  index: derivedIndex,
                  getLatestForExercise: () => null,
                  getLatestForAssignment: () => null,
                  getWeightPRForExercise: () => null,
                  getE1RMPRForExercise: () => null,
                  getHistoryForExercise: () => []
                } as any
              }
            >
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <SessionView routineId="push-b" onExit={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedContext.Provider>
          </FitnessContext.Provider>
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const finishBtn = buttons.find(b => b.textContent?.includes('Finish') || b.textContent?.includes('✓'));
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn!.click();
      });

      const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn).toBeDefined();
      await act(async () => {
        confirmBtn!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).toHaveBeenCalledTimes(1);
      expect(mockClearActiveSession).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('Session Cleared');
    });

    it('Scenario 8: Idempotent completion retry after updateCycleStart failure does not create a second log', async () => {
      const today = dk();
      const recordedLogs: Record<string, SessionLog> = {};
      let currentActiveSession: any = {
        draftSchemaVersion: ACTIVE_SESSION_DRAFT_VERSION,
        routineId: 'push-b',
        routineSnapshot: { name: 'Push Day B', type: 'push' },
        exerciseSnapshots: {},
        startTime: Date.now() - 60000,
        sessionSets: {},
      };
      let failCycleUpdate = true;

      const mockAddLog = vi.fn().mockImplementation(async (id: string, log: SessionLog) => {
        recordedLogs[id] = log;
        return { success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false };
      });
      const mockUpdateCycleStart = vi.fn().mockImplementation(async () => {
        if (failCycleUpdate) {
          throw new Error('Temporary cycle update failure');
        }
      });
      const mockClearActiveSession = vi.fn().mockImplementation(() => {
        currentActiveSession = null;
      });

      const derivedIndex = buildFitnessIndex([], defsMap, today);

      const renderSession = async () => {
        const contextValue = createMockFitnessContext({
          appState: makeTestAppState({ cycleStart: '' }),
          logs: { ...recordedLogs },
          activeSession: currentActiveSession,
          addLog: mockAddLog,
          updateCycleStart: mockUpdateCycleStart,
          clearActiveSession: mockClearActiveSession,
        });

        await act(async () => {
          root.render(
            <FitnessContext.Provider value={contextValue}>
              <FitnessDerivedContext.Provider
                value={
                  {
                    index: derivedIndex,
                    getLatestForExercise: () => null,
                    getLatestForAssignment: () => null,
                    getWeightPRForExercise: () => null,
                    getE1RMPRForExercise: () => null,
                    getHistoryForExercise: () => []
                  } as any
                }
              >
                <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                  <SessionView routineId="push-b" onExit={vi.fn()} />
                </ConfirmContext.Provider>
              </FitnessDerivedContext.Provider>
            </FitnessContext.Provider>
          );
        });
      };

      await renderSession();

      const getFinishButton = () =>
        Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.includes('Finish') || b.textContent?.includes('✓')
        )!;

      // Attempt 1: addLog succeeds, updateCycleStart throws
      await act(async () => {
        getFinishButton().click();
      });
      const confirmBtn1 = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn1).toBeDefined();
      await act(async () => {
        confirmBtn1!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).toHaveBeenCalledTimes(1);
      expect(mockClearActiveSession).not.toHaveBeenCalled();
      expect(Object.keys(recordedLogs)).toHaveLength(1);
      expect(container.textContent).not.toContain('Session Cleared');

      // Re-render with updated logs reflecting persisted first attempt
      failCycleUpdate = false;
      await renderSession();

      // Attempt 2: Retry completion — must NOT call addLog again, must complete cycle realignment and finish
      await act(async () => {
        getFinishButton().click();
      });
      const confirmBtn2 = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn2).toBeDefined();
      await act(async () => {
        confirmBtn2!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).toHaveBeenCalledTimes(2);
      expect(mockClearActiveSession).toHaveBeenCalledTimes(1);
      expect(Object.keys(recordedLogs)).toHaveLength(1);
      expect(container.textContent).toContain('Session Cleared');
    });

    it('Scenario 9: Completion summary preserves non-zero Sets Done and Total Volume after clearActiveSession() runs', async () => {
      const origMatchMedia = window.matchMedia;
      mockForceReducedMotion = true;
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      })) as any;

      try {
        const today = dk();
        localStorage.clear();
        const pushARoutine = initialRoutines.find(r => r.id === 'push-a')!;
        const firstAssignmentId = pushARoutine.exerciseAssignments[0].id;
        const programmedTotalSets = pushARoutine.exerciseAssignments.reduce((sum, ex) => sum + (ex.prescribedSets || 0), 0);

        // Seed active draft with 2 completed sets (100x8 = 800, 120x5 = 600 => total 1400 kg)
        localStorage.setItem('gl_active_session', JSON.stringify({
          draftSchemaVersion: ACTIVE_SESSION_DRAFT_VERSION,
          routineId: 'push-a',
          routineSnapshot: { name: pushARoutine.name, type: pushARoutine.type, badge: pushARoutine.badge },
          exerciseSnapshots: {},
          startTime: Date.now() - 120000,
          sessionSets: {
            [firstAssignmentId]: [
              { id: 's1', weight: '100', reps: '8', done: true },
              { id: 's2', weight: '120', reps: '5', done: true }
            ]
          }
        }));

        const contextValue = createMockFitnessContext({
          appState: makeTestAppState({ cycleStart: today }),
          addLog: vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false }),
        });

        const derivedIndex = buildFitnessIndex([], defsMap, today);

        await act(async () => {
          root.render(
            <FitnessContext.Provider value={contextValue}>
              <ActiveSessionProvider>
                <FitnessDerivedContext.Provider
                  value={
                    {
                      index: derivedIndex,
                      getLatestForExercise: () => null,
                      getLatestForAssignment: () => null,
                      getWeightPRForExercise: () => null,
                      getE1RMPRForExercise: () => null,
                      getHistoryForExercise: () => []
                    } as any
                  }
                >
                  <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                    <SessionView routineId="push-a" onExit={vi.fn()} />
                  </ConfirmContext.Provider>
                </FitnessDerivedContext.Provider>
              </ActiveSessionProvider>
            </FitnessContext.Provider>
          );
        });

        const finishBtn = Array.from(container.querySelectorAll('button')).find(
          b => b.textContent?.includes('Finish') || b.textContent?.includes('✓')
        );
        expect(finishBtn).toBeDefined();

        await act(async () => {
          finishBtn!.click();
        });

        const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
          (b) => b.textContent?.includes('Finish Anyway')
        );
        expect(confirmBtn).toBeDefined();
        await act(async () => {
          confirmBtn!.click();
        });

        expect(container.textContent).toContain('Session Cleared');
        expect(container.textContent).toContain(`2/${programmedTotalSets}`);
        expect(container.textContent).toContain('1.4k');
        expect(localStorage.getItem('gl_active_session')).toBeNull();
      } finally {
        mockForceReducedMotion = null;
        window.matchMedia = origMatchMedia;
      }
    });
  });

  describe('P1 — Provider-Level Fake-Timer & Visibility Rollover Suite', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      vi.useFakeTimers();
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
      vi.useRealTimers();
    });

    const TestCycleConsumer: React.FC = () => {
      const derived = React.useContext(FitnessDerivedContext);
      if (!derived) return <div>No Context</div>;
      return (
        <div>
          <span data-testid="todayStr">{derived.todayStr}</span>
          <span data-testid="nextCycleDay">
            {derived.todayDayState?.effectivePosition ?? derived.todayDayState?.schedulePosition ?? ''}
          </span>
        </div>
      );
    };

    it('Scenario 8: Midnight rollover and visibilitychange update cycle day reactively', async () => {
      const initialDate = new Date(2026, 9, 1, 23, 59, 58);
      vi.setSystemTime(initialDate);

      const cycleStart = '2026-10-01'; // Day 1 on 2026-10-01
      const logs: Record<string, SessionLog> = {
        'log-1': makeTestSessionLog({ id: 'log-1', routineId: 'push-a', date: '2026-10-01', complete: true, durationMinutes: 45, sets: {} }),
        'log-2': makeTestSessionLog({ id: 'log-2', routineId: 'pull-a', date: '2026-10-02', complete: true, durationMinutes: 45, sets: {} })
      };
      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart }),
        logs
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <TestCycleConsumer />
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const todayEl = container.querySelector('[data-testid="todayStr"]')!;
      const cycleEl = container.querySelector('[data-testid="nextCycleDay"]')!;

      expect(todayEl.textContent).toBe('2026-10-01');
      expect(cycleEl.textContent).toBe('1');

      // Advance system time past midnight: +5 seconds to 2026-10-02 00:00:03
      vi.setSystemTime(new Date(2026, 9, 2, 0, 0, 3));

      // 1. Midnight timer fires (Day 1 completed -> advances to Day 2)
      await act(async () => {
        vi.advanceTimersByTime(5000);
      });

      expect(todayEl.textContent).toBe('2026-10-02');
      expect(cycleEl.textContent).toBe('2');

      // 2. Advance another day and simulate visibilitychange event (Day 2 completed -> advances to Day 3)
      vi.setSystemTime(new Date(2026, 9, 3, 10, 0, 0));
      Object.defineProperty(document, 'visibilityState', {
        value: 'visible',
        configurable: true
      });

      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });

      expect(todayEl.textContent).toBe('2026-10-03');
      expect(cycleEl.textContent).toBe('3');
    });

    it('Scenario 8b: Midnight rollover carries forward incomplete workout when missed', async () => {
      vi.setSystemTime(new Date(2026, 9, 1, 23, 59, 58));
      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart: '2026-10-01' }),
        logs: {} // Day 1 not completed
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <TestCycleConsumer />
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const todayEl = container.querySelector('[data-testid="todayStr"]')!;
      const cycleEl = container.querySelector('[data-testid="nextCycleDay"]')!;

      expect(todayEl.textContent).toBe('2026-10-01');
      expect(cycleEl.textContent).toBe('1');

      vi.setSystemTime(new Date(2026, 9, 2, 0, 0, 3));
      await act(async () => {
        vi.advanceTimersByTime(5000);
      });

      expect(todayEl.textContent).toBe('2026-10-02');
      // Missed Day 1 carries forward rather than advancing
      expect(cycleEl.textContent).toBe('1');
    });
  });

  describe('P1 — Cross-Surface Integration: Dashboard & Calendar Routine Resolution', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      vi.useFakeTimers();
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
      vi.useRealTimers();
    });

    it('1. Day 3 -> Day 4: Expected routine becomes Recovery on both Dashboard and Calendar after Days 1–3 complete', async () => {
      const cycleStart = '2026-10-01'; // Day 1
      vi.setSystemTime(new Date(2026, 9, 4, 10, 0, 0));

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart }),
        logs: {
          'l1': makeTestSessionLog({ id: 'l1', routineId: 'push-a', date: '2026-10-01', complete: true, durationMinutes: 45, sets: {} }),
          'l2': makeTestSessionLog({ id: 'l2', routineId: 'pull-a', date: '2026-10-02', complete: true, durationMinutes: 45, sets: {} }),
          'l3': makeTestSessionLog({ id: 'l3', routineId: 'hybrid-a', date: '2026-10-03', complete: true, durationMinutes: 45, sets: {} })
        }
      });

      // 1. Render real Dashboard
      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      // Verify Dashboard reflects Day 4 Rest Protocol
      expect(container.textContent).toContain('DAY 4 / 8');
      expect(container.textContent).not.toContain('DAY 4 · REST');
      expect(container.textContent).toContain('Recovery Day');
      expect(container.textContent).toContain('Rest Day');

      // 2. Render Calendar surface and click Day 4 cell to verify identical protocol card
      act(() => {
        root.unmount();
      });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <Calendar onNavigateToHistory={vi.fn()} />
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('Schedule & Consistency');

      const day4Btn = container.querySelector('[data-testid="calendar-day-2026-10-04"]') as HTMLElement;
      expect(day4Btn).not.toBeNull();

      await act(async () => {
        day4Btn.click();
        vi.advanceTimersByTime(50);
      });

      expect(container.textContent).toContain('Recovery Day');
      expect(container.textContent).toContain('SCHEDULED REST');
    });

    it('2. Day 4 -> Day 5: Push B appears automatically without a recovery-day log on both Dashboard and Calendar', async () => {
      const cycleStart = '2026-10-01';
      vi.setSystemTime(new Date(2026, 9, 5, 10, 0, 0));

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart }),
        logs: {
          'l1': makeTestSessionLog({ id: 'l1', routineId: 'push-a', date: '2026-10-01', complete: true, durationMinutes: 45, sets: {} }),
          'l2': makeTestSessionLog({ id: 'l2', routineId: 'pull-a', date: '2026-10-02', complete: true, durationMinutes: 45, sets: {} }),
          'l3': makeTestSessionLog({ id: 'l3', routineId: 'hybrid-a', date: '2026-10-03', complete: true, durationMinutes: 45, sets: {} })
        }
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('DAY 5 / 8');
      expect(container.textContent).toContain('Push Day B');
      expect(container.textContent).toContain('Start Session');

      act(() => {
        root.unmount();
      });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <Calendar onNavigateToHistory={vi.fn()} />
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const day5Btn = container.querySelector('[data-testid="calendar-day-2026-10-05"]') as HTMLElement;
      expect(day5Btn).not.toBeNull();

      await act(async () => {
        day5Btn.click();
        vi.advanceTimersByTime(50);
      });

      expect(container.textContent).toContain('TODAY: Push Day B');
    });

    it('3. Day 8 -> Day 1: Push A appears automatically without a Day 8 log on both surfaces', async () => {
      const cycleStart = '2026-10-01';
      vi.setSystemTime(new Date(2026, 9, 9, 10, 0, 0));

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart }),
        logs: {
          'l1': makeTestSessionLog({ id: 'l1', routineId: 'push-a', date: '2026-10-01', complete: true, durationMinutes: 45, sets: {} }),
          'l2': makeTestSessionLog({ id: 'l2', routineId: 'pull-a', date: '2026-10-02', complete: true, durationMinutes: 45, sets: {} }),
          'l3': makeTestSessionLog({ id: 'l3', routineId: 'hybrid-a', date: '2026-10-03', complete: true, durationMinutes: 45, sets: {} }),
          'l5': makeTestSessionLog({ id: 'l5', routineId: 'push-b', date: '2026-10-05', complete: true, durationMinutes: 45, sets: {} }),
          'l6': makeTestSessionLog({ id: 'l6', routineId: 'pull-b', date: '2026-10-06', complete: true, durationMinutes: 45, sets: {} }),
          'l7': makeTestSessionLog({ id: 'l7', routineId: 'hybrid-b', date: '2026-10-07', complete: true, durationMinutes: 45, sets: {} })
        }
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('DAY 1 / 8');
      expect(container.textContent).toContain('Push Day A');

      act(() => {
        root.unmount();
      });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <Calendar onNavigateToHistory={vi.fn()} />
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const day9Btn = container.querySelector('[data-testid="calendar-day-2026-10-09"]') as HTMLElement;
      expect(day9Btn).not.toBeNull();

      await act(async () => {
        day9Btn.click();
        vi.advanceTimersByTime(50);
      });

      expect(container.textContent).toContain('TODAY: Push Day A');
    });

    it('4. Missed core training days carry forward incomplete core workout across Dashboard & Calendar without jumping ahead', async () => {
      const cycleStart = '2026-10-01';
      vi.setSystemTime(new Date(2026, 9, 3, 10, 0, 0));

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart }),
        logs: {}
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('DAY 1 / 8');
      expect(container.textContent).toContain('Push Day A');

      act(() => {
        root.unmount();
      });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <Calendar onNavigateToHistory={vi.fn()} />
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const todayBtn = container.querySelector('[data-testid="calendar-day-2026-10-03"]') as HTMLElement;
      expect(todayBtn).not.toBeNull();
      await act(async () => {
        todayBtn.click();
        vi.advanceTimersByTime(50);
      });
      expect(container.textContent).toContain('TODAY: Push Day A');

      const pastMissedBtn = container.querySelector('[data-testid="calendar-day-2026-10-01"]') as HTMLElement;
      await act(async () => {
        pastMissedBtn.click();
        vi.advanceTimersByTime(50);
      });
      expect(container.textContent).toContain('MISSED: Push Day A');
    });

    it('5. Custom program slot overrides resolve consistently on both Dashboard and Calendar', async () => {
      const cycleStart = '2026-10-01';
      vi.setSystemTime(new Date(2026, 9, 1, 10, 0, 0));

      const customPush = makeTestRoutine({
        id: 'custom-push-competing',
        name: 'Custom Strength Push',
        type: 'push',
        badge: 'DAY 1 · CUSTOM',
        exerciseAssignments: []
      });
      const baseProg = createInitialProgram(cycleStart);
      const customProg = makeTestProgram({
        ...baseProg,
        routineIds: ['custom-push-competing', ...baseProg.routineIds.slice(1)],
        schedule: {
          mode: 'rotation',
          anchorDate: cycleStart,
          cycleLength: 8,
          progressionMode: 'carry_forward',
          slots: (baseProg.schedule.mode === 'rotation' ? baseProg.schedule.slots : []).map((s) =>
            s.position === 1 ? { ...s, routineId: 'custom-push-competing' } : s
          ),
        },
      });

      const contextValue = createMockFitnessContext({
        programs: [customProg],
        routines: [customPush, ...initialRoutines],
        appState: makeTestAppState({ cycleStart, activeProgramId: customProg.id })
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('DAY 1 / 8');
      expect(container.textContent).toContain('Custom Strength Push');

      act(() => {
        root.unmount();
      });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <Calendar onNavigateToHistory={vi.fn()} />
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const day1Btn = container.querySelector('[data-testid="calendar-day-2026-10-01"]') as HTMLElement;
      expect(day1Btn).not.toBeNull();

      await act(async () => {
        day1Btn.click();
        vi.advanceTimersByTime(50);
      });

      expect(container.textContent).toContain('TODAY: Custom Strength Push');
    });

    it('6. Missing routine reference on Day 3 renders Schedule Out of Sync cleanly without crashing', async () => {
      const cycleStart = '2026-10-01';
      vi.setSystemTime(new Date(2026, 9, 3, 10, 0, 0));

      const withoutDay3 = initialRoutines.filter(r => r.id !== 'hybrid-a');
      const contextValue = createMockFitnessContext({
        routines: withoutDay3,
        appState: makeTestAppState({ cycleStart }),
        logs: {
          'l1': makeTestSessionLog({ id: 'l1', routineId: 'push-a', date: '2026-10-01', complete: true, durationMinutes: 45, sets: {} }),
          'l2': makeTestSessionLog({ id: 'l2', routineId: 'pull-a', date: '2026-10-02', complete: true, durationMinutes: 45, sets: {} })
        }
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('Schedule Out of Sync');
    });

    it('7. Completing carried-forward Push A via SessionView persists log WITHOUT shifting cycleStart', async () => {
      const cycleStart = '2026-10-01';
      vi.setSystemTime(new Date(2026, 9, 2, 10, 0, 0));

      const mockAddLog = vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false });
      const mockUpdateCycleStart = vi.fn().mockResolvedValue(undefined);
      const mockClearActiveSession = vi.fn();

      const contextValue = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart }),
        logs: {},
        addLog: mockAddLog,
        updateCycleStart: mockUpdateCycleStart,
        clearActiveSession: mockClearActiveSession
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={contextValue}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <SessionView routineId="push-a" onExit={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const finishBtn = Array.from(container.querySelectorAll('button')).find(
        b => b.textContent?.includes('Finish') || b.textContent?.includes('✓')
      );
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn!.click();
      });

      const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn).toBeDefined();
      await act(async () => {
        confirmBtn!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).not.toHaveBeenCalled();
      expect(mockClearActiveSession).toHaveBeenCalledTimes(1);
    });

    it('8. Completing out-of-order Push B via SessionView preserves valid cycleStart and advances tomorrow to Pull B across Dashboard & Calendar', async () => {
      const initialCycleStart = '2026-10-01';
      vi.setSystemTime(new Date(2026, 9, 2, 10, 0, 0));

      const recordedLogs: Record<string, SessionLog> = {};

      const mockAddLog = vi.fn().mockImplementation(async (id: string, log: SessionLog) => {
        recordedLogs[id] = log;
        return { success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false };
      });
      const mockUpdateCycleStart = vi.fn().mockResolvedValue(undefined);

      const sessionContext = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart: initialCycleStart }),
        logs: {},
        addLog: mockAddLog,
        updateCycleStart: mockUpdateCycleStart,
        clearActiveSession: vi.fn()
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={sessionContext}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <SessionView routineId="push-b" onExit={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const finishBtn = Array.from(container.querySelectorAll('button')).find(
        b => b.textContent?.includes('Finish') || b.textContent?.includes('✓')
      );
      expect(finishBtn).toBeDefined();

      await act(async () => {
        finishBtn!.click();
      });

      const confirmBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Finish Anyway')
      );
      expect(confirmBtn).toBeDefined();
      await act(async () => {
        confirmBtn!.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockUpdateCycleStart).not.toHaveBeenCalled();

      // Advance to next calendar day (2026-10-03): both Dashboard & Calendar resolve Day 6 (Pull B)
      vi.setSystemTime(new Date(2026, 9, 3, 10, 0, 0));
      const nextDayContext = createMockFitnessContext({
        appState: makeTestAppState({ cycleStart: initialCycleStart }),
        logs: { ...recordedLogs }
      });

      act(() => {
        root.unmount();
      });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={nextDayContext}>
            <FitnessDerivedProvider>
              <ConfirmContext.Provider value={{ confirm: vi.fn().mockResolvedValue(true) }}>
                <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
              </ConfirmContext.Provider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('DAY 6 / 8');
      expect(container.textContent).toContain('Pull Day B');

      act(() => {
        root.unmount();
      });
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={nextDayContext}>
            <FitnessDerivedProvider>
              <Calendar onNavigateToHistory={vi.fn()} />
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const day1Btn = container.querySelector('[data-testid="calendar-day-2026-10-01"]') as HTMLElement;
      expect(day1Btn).not.toBeNull();
      await act(async () => {
        day1Btn.click();
        vi.advanceTimersByTime(50);
      });
      expect(container.textContent).toContain('Push Day A');

      const day3Btn = container.querySelector('[data-testid="calendar-day-2026-10-03"]') as HTMLElement;
      expect(day3Btn).not.toBeNull();
      await act(async () => {
        day3Btn.click();
        vi.advanceTimersByTime(50);
      });

      expect(container.textContent).toContain('TODAY: Pull Day B');
    });
  });

  describe('Cycle Progression & Date Boundary Scenarios', () => {
    const { coreWorkoutByCycleDayMap } = buildValidatedCoreWorkoutMap(initialLegacyWorkouts);

    it('Scenario 4: Open app on Day 4 without a log after completing Days 1–3, then advance reference date to Day 5: Push B selected', () => {
      const cycleStart = '2026-10-01';
      const logs = [
        makeTestSessionLog({ id: 'l1', routineId: 'push-a', date: '2026-10-01', complete: true, durationMinutes: 45, sets: {} }),
        makeTestSessionLog({ id: 'l2', routineId: 'pull-a', date: '2026-10-02', complete: true, durationMinutes: 45, sets: {} }),
        makeTestSessionLog({ id: 'l3', routineId: 'hybrid-a', date: '2026-10-03', complete: true, durationMinutes: 45, sets: {} })
      ];
      const idx4 = buildFitnessIndex(logs, defsMap, '2026-10-04');
      const day4 = selectNextCycleDay(cycleStart, '2026-10-04', idx4, coreWorkoutByCycleDayMap);
      expect(day4).toBe(4);
      const day4Workout = selectCoreWorkoutForCycleDay(coreWorkoutByCycleDayMap, day4);
      expect(day4Workout?.badge).toBe('DAY 4 · REST');

      const idx5 = buildFitnessIndex(logs, defsMap, '2026-10-05');
      const day5 = selectNextCycleDay(cycleStart, '2026-10-05', idx5, coreWorkoutByCycleDayMap);
      expect(day5).toBe(5);
      const day5Workout = selectCoreWorkoutForCycleDay(coreWorkoutByCycleDayMap, day5);
      expect(day5Workout?.badge).toBe('DAY 5 · PUSH B');
      expect(day5Workout?.id).toBe('push-b');
    });

    it('Scenario 5: Open app on Day 8 without a log after completing Days 1–7, then advance to next date: Push A selected', () => {
      const cycleStart = '2026-10-01';
      const logs = [
        makeTestSessionLog({ id: 'l1', routineId: 'push-a', date: '2026-10-01', complete: true, durationMinutes: 45, sets: {} }),
        makeTestSessionLog({ id: 'l2', routineId: 'pull-a', date: '2026-10-02', complete: true, durationMinutes: 45, sets: {} }),
        makeTestSessionLog({ id: 'l3', routineId: 'hybrid-a', date: '2026-10-03', complete: true, durationMinutes: 45, sets: {} }),
        makeTestSessionLog({ id: 'l5', routineId: 'push-b', date: '2026-10-05', complete: true, durationMinutes: 45, sets: {} }),
        makeTestSessionLog({ id: 'l6', routineId: 'pull-b', date: '2026-10-06', complete: true, durationMinutes: 45, sets: {} }),
        makeTestSessionLog({ id: 'l7', routineId: 'hybrid-b', date: '2026-10-07', complete: true, durationMinutes: 45, sets: {} })
      ];
      const idx8 = buildFitnessIndex(logs, defsMap, '2026-10-08');
      const day8 = selectNextCycleDay(cycleStart, '2026-10-08', idx8, coreWorkoutByCycleDayMap);
      expect(day8).toBe(8);
      const day8Workout = selectCoreWorkoutForCycleDay(coreWorkoutByCycleDayMap, day8);
      expect(day8Workout?.badge).toBe('DAY 8 · REST');

      const idxNext = buildFitnessIndex(logs, defsMap, '2026-10-09');
      const nextCycleDay = selectNextCycleDay(cycleStart, '2026-10-09', idxNext, coreWorkoutByCycleDayMap);
      expect(nextCycleDay).toBe(1);
      const nextCycleWorkout = selectCoreWorkoutForCycleDay(coreWorkoutByCycleDayMap, nextCycleDay);
      expect(nextCycleWorkout?.badge).toBe('DAY 1 · PUSH A');
      expect(nextCycleWorkout?.id).toBe('push-a');
    });

    it('Scenario 6: Miss multiple training days: next incomplete core workout carries forward until completed', () => {
      const cycleStart = '2026-10-01';
      const emptyIdx = buildFitnessIndex([], defsMap, '2026-10-12');
      expect(selectNextCycleDay(cycleStart, '2026-10-12', emptyIdx, coreWorkoutByCycleDayMap)).toBe(1);

      const nextDayIdx = buildFitnessIndex([], defsMap, '2026-10-13');
      expect(selectNextCycleDay(cycleStart, '2026-10-13', nextDayIdx, coreWorkoutByCycleDayMap)).toBe(1);

      expect(getCycleDay(cycleStart, '2026-10-12')).toBe(4);
      expect(getCycleDay(cycleStart, '2026-10-13')).toBe(5);
    });

    describe('Scenario 9: Date boundary resilience (month-end, year-end, leap day, pre-anchor)', () => {
      it('handles month-end transitions smoothly', () => {
        const cycleStart = '2026-10-29';
        expect(getCycleDay(cycleStart, '2026-10-29')).toBe(1);
        expect(getCycleDay(cycleStart, '2026-10-30')).toBe(2);
        expect(getCycleDay(cycleStart, '2026-10-31')).toBe(3);
        expect(getCycleDay(cycleStart, '2026-11-01')).toBe(4);
        expect(getCycleDay(cycleStart, '2026-11-02')).toBe(5);
      });

      it('handles year-end transitions smoothly', () => {
        const cycleStart = '2026-12-30';
        expect(getCycleDay(cycleStart, '2026-12-30')).toBe(1);
        expect(getCycleDay(cycleStart, '2026-12-31')).toBe(2);
        expect(getCycleDay(cycleStart, '2027-01-01')).toBe(3);
        expect(getCycleDay(cycleStart, '2027-01-02')).toBe(4);
        expect(getCycleDay(cycleStart, '2027-01-03')).toBe(5);
      });

      it('handles leap day (Feb 29) in leap year (2028)', () => {
        const cycleStart = '2028-02-27';
        expect(getCycleDay(cycleStart, '2028-02-27')).toBe(1);
        expect(getCycleDay(cycleStart, '2028-02-28')).toBe(2);
        expect(getCycleDay(cycleStart, '2028-02-29')).toBe(3);
        expect(getCycleDay(cycleStart, '2028-03-01')).toBe(4);
        expect(getCycleDay(cycleStart, '2028-03-02')).toBe(5);
      });

      it('handles dates before the anchor date deterministically via modular arithmetic', () => {
        const cycleStart = '2026-10-09';
        expect(getCycleDay(cycleStart, '2026-10-08')).toBe(8);
        expect(getCycleDay(cycleStart, '2026-10-07')).toBe(7);
        expect(getCycleDay(cycleStart, '2026-10-01')).toBe(1);
      });
    });

    it('Scenario 10: Cross-surface identity: date and anchor produce identical cycle day across all selectors', () => {
      const cycleStart = '2026-10-01';
      const testDate = '2026-10-05';

      const direct = getCycleDay(cycleStart, testDate);
      expect(direct).toBe(5);

      const nextDay = selectNextCycleDay(cycleStart, testDate);
      expect(nextDay).toBe(direct);

      const forDate = selectCycleDayForDate(testDate, cycleStart);
      expect(forDate).toBe(direct);

      const coreWo = coreWorkoutByCycleDayMap.get(direct);
      const selectorWo = selectTodayCoreWorkout(coreWorkoutByCycleDayMap, cycleStart, testDate);
      expect(selectorWo?.id).toBe(coreWo?.id);
      expect(selectorWo?.badge).toBe('DAY 5 · PUSH B');
    });
  });
});
