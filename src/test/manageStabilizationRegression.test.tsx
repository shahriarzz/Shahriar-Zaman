// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SessionView } from '../components/SessionView';
import { Dashboard } from '../components/Dashboard';
import { WorkoutEditor } from '../components/manage/WorkoutEditor';
import { RoutineList } from '../components/manage/RoutineList';
import { PreferencesSection } from '../components/manage/PreferencesSection';
import { BackupImportSection } from '../components/manage/BackupImportSection';
import { ExerciseLibrary } from '../components/manage/ExerciseLibrary';
import { FitnessContext } from '../context/FitnessContext';
import { FitnessDerivedContext, WeightSummaryContext } from '../context/FitnessDerivedContext';
import { ActiveSessionProvider } from '../context/ActiveSessionContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { useFitnessWorkouts } from '../hooks/useFitnessWorkouts';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../types/fitness';
import { loadInitialFitnessData, PRE_V3_MIGRATION_BACKUP_KEY } from '../utils/fitnessMigration';
import { getDeletedIdsTracker } from '../utils/fitnessSyncHelpers';
import { dk } from '../utils/fitnessHelpers';
import {
  buildDerivedDefaultsForTest,
  createMockFitnessContext,
  makeTestAppState,
  makeTestExercise,
  makeTestProgram,
  makeTestRoutine,
  makeTestRoutineExercise,
} from './testFixtures';

vi.mock('../utils/haptics', () => ({
  haptics: {
    light: vi.fn(),
    medium: vi.fn(),
    selection: vi.fn(),
    selectionChanged: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    destructive: vi.fn(),
    vibrate: vi.fn(),
  },
}));

vi.mock('../services/fitnessFirestore', () => ({
  deleteProgramsBatch: vi.fn().mockResolvedValue(undefined),
  deleteRoutinesBatch: vi.fn().mockResolvedValue(undefined),
  saveAppState: vi.fn().mockResolvedValue(undefined),
  saveProgram: vi.fn().mockResolvedValue(undefined),
  saveProgramsBatch: vi.fn().mockResolvedValue(undefined),
  saveRoutine: vi.fn().mockResolvedValue(undefined),
  saveRoutinesBatch: vi.fn().mockResolvedValue(undefined),
}));

import * as firestoreSvc from '../services/fitnessFirestore';

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    input instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Manage Refactor Stabilization & Hardening Regressions', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('1. isolates active SessionView and Dashboard unfinishedSession from concurrent Manage edits/archival via routineSnapshotAtStart, supports permanent swap, and saves schedule snapshots', async () => {
    const today = dk();
    const exBench = INITIAL_EXERCISE_DEFINITIONS[0];
    const exAlt = INITIAL_EXERCISE_DEFINITIONS[1];

    const initialRoutine = makeTestRoutine({
      id: 'routine-push-iso',
      name: 'Original Push Protocol',
      badge: 'PUSH',
      type: 'push',
      exerciseAssignments: [
        makeTestRoutineExercise({
          id: 'assign-1',
          exerciseDefinitionId: exBench.id,
          order: 0,
          prescribedSets: 2,
          prescribedReps: '8-10',
          restSeconds: 90,
        }),
      ],
    });

    const program = makeTestProgram({
      id: 'prog-iso',
      name: 'Hypertrophy Split',
      routineIds: [initialRoutine.id],
      schedule: {
        mode: 'rotation',
        anchorDate: today,
        cycleLength: 1,
        slots: [{ position: 1, kind: 'routine', routineId: initialRoutine.id }],
      },
    });

    const appState = makeTestAppState({
      activeProgramId: program.id,
      cycleStart: today,
    });

    const mockAddLog = vi.fn().mockResolvedValue({
      success: true,
      localPersisted: true,
      cloudPersisted: false,
      cloudAttempted: false,
    });
    const mockUpdateRoutineExercise = vi.fn().mockResolvedValue(undefined);

    const fitnessInitial = createMockFitnessContext({
      programs: [program],
      activeProgram: program,
      routines: [initialRoutine],
      appState,
      addLog: mockAddLog,
      updateRoutineExercise: mockUpdateRoutineExercise,
    });

    const derivedInitial = buildDerivedDefaultsForTest(
      INITIAL_EXERCISE_DEFINITIONS,
      [initialRoutine],
      [program],
      {},
      new Date(`${today}T12:00:00`),
      appState
    );

    await act(async () => {
      root.render(
        <FitnessContext.Provider value={fitnessInitial}>
          <FitnessDerivedContext.Provider value={derivedInitial}>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView routineId={initialRoutine.id} onExit={vi.fn()} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedContext.Provider>
        </FitnessContext.Provider>
      );
    });

    const rawDraft = JSON.parse(localStorage.getItem('gl_active_session') || '{}');
    expect(rawDraft.routineSnapshotAtStart?.name).toBe('Original Push Protocol');
    expect(rawDraft.scheduleOccurrenceId).toContain('prog-iso');
    expect(rawDraft.scheduleSnapshot?.wasScheduledRoutineMatch).toBe(true);
    expect(container.textContent).toContain('Original Push Protocol');
    expect(container.textContent).toContain(exBench.name);

    // Simulate concurrent Manage edits: rename routine, swap/remove exercises, and archive live routine
    const mutatedRoutine = makeTestRoutine({
      ...initialRoutine,
      name: 'Mutated & Archived Routine',
      status: 'archived',
      exerciseAssignments: [],
    });

    const fitnessMutated = createMockFitnessContext({
      programs: [program],
      activeProgram: program,
      routines: [mutatedRoutine],
      appState,
      addLog: mockAddLog,
      updateRoutineExercise: mockUpdateRoutineExercise,
    });

    const derivedMutated = buildDerivedDefaultsForTest(
      INITIAL_EXERCISE_DEFINITIONS,
      [mutatedRoutine],
      [program],
      {},
      new Date(`${today}T12:00:00`),
      appState
    );

    await act(async () => {
      root.render(
        <FitnessContext.Provider value={fitnessMutated}>
          <FitnessDerivedContext.Provider value={derivedMutated}>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView routineId={initialRoutine.id} onExit={vi.fn()} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedContext.Provider>
        </FitnessContext.Provider>
      );
    });

    // Running SessionView remains bound to frozen snapshot at start
    expect(container.textContent).toContain('Original Push Protocol');
    expect(container.textContent).toContain(exBench.name);
    expect(container.textContent).not.toContain('Mutated & Archived Routine');

    // Dashboard unfinished session banner also reflects frozen snapshot instead of mutated/archived live record
    await act(async () => {
      root.render(
        <FitnessContext.Provider value={fitnessMutated}>
          <FitnessDerivedContext.Provider value={derivedMutated}>
            <WeightSummaryContext.Provider value={derivedMutated.weightSummary!}>
              <ActiveSessionProvider>
                <ConfirmProvider>
                  <Dashboard onStartWorkout={vi.fn()} />
                </ConfirmProvider>
              </ActiveSessionProvider>
            </WeightSummaryContext.Provider>
          </FitnessDerivedContext.Provider>
        </FitnessContext.Provider>
      );
    });

    const banner = container.querySelector('[data-testid="unfinished-session-banner"]');
    expect(banner).toBeTruthy();
    expect(banner?.textContent).toContain('Original Push Protocol');
    expect(banner?.textContent).not.toContain('Mutated & Archived Routine');

    // Permanent exercise swap ("Update Routine") while routine is active updates both live routine and frozen snapshot
    await act(async () => {
      root.render(
        <FitnessContext.Provider value={fitnessInitial}>
          <FitnessDerivedContext.Provider value={derivedInitial}>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView routineId={initialRoutine.id} onExit={vi.fn()} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedContext.Provider>
        </FitnessContext.Provider>
      );
    });

    const swapBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Swap'
    ) as HTMLButtonElement | undefined;
    expect(swapBtn).toBeTruthy();
    await act(async () => {
      swapBtn!.click();
    });

    const searchSwap = document.body.querySelector('input[aria-label="Search exercises to swap"]') as HTMLInputElement;
    expect(searchSwap).toBeTruthy();
    await act(async () => {
      setInputValue(searchSwap, exAlt.name);
    });

    const updateRoutineSwapBtn = Array.from(document.body.querySelectorAll('[role="dialog"] button')).find(
      (b) => b.textContent?.trim() === 'Update Routine'
    ) as HTMLButtonElement | undefined;
    expect(updateRoutineSwapBtn).toBeTruthy();
    await act(async () => {
      updateRoutineSwapBtn!.click();
    });

    expect(mockUpdateRoutineExercise).toHaveBeenCalledWith(initialRoutine.id, 'assign-1', {
      exerciseDefinitionId: exAlt.id,
    });
    const draftAfterPermSwap = JSON.parse(localStorage.getItem('gl_active_session') || '{}');
    expect(draftAfterPermSwap.routineSnapshotAtStart.exerciseAssignments[0].exerciseDefinitionId).toBe(exAlt.id);

    // Return to SessionView after live archival -> ARCHIVED ROUTINE banner appears and finishes cleanly with schedule snapshots
    await act(async () => {
      root.render(
        <FitnessContext.Provider value={fitnessMutated}>
          <FitnessDerivedContext.Provider value={derivedMutated}>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView routineId={initialRoutine.id} onExit={vi.fn()} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedContext.Provider>
        </FitnessContext.Provider>
      );
    });
    expect(container.textContent).toContain('ARCHIVED ROUTINE');

    // Finish session and verify persisted SessionLog carries scheduleOccurrenceId and scheduleSnapshot
    const finishBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Finish Workout') || b.textContent?.trim() === 'Finish'
    ) as HTMLButtonElement | undefined;
    expect(finishBtn).toBeTruthy();
    await act(async () => {
      finishBtn!.click();
    });

    const finishAnywayBtn = Array.from(document.body.querySelectorAll('[role="dialog"] button')).find(
      (b) => b.textContent?.trim() === 'Finish Anyway'
    ) as HTMLButtonElement | undefined;
    expect(finishAnywayBtn).toBeTruthy();
    await act(async () => {
      finishAnywayBtn!.click();
    });

    expect(mockAddLog).toHaveBeenCalledTimes(1);
    const savedLog = mockAddLog.mock.calls[0][1] as SessionLog;
    expect(savedLog.scheduleOccurrenceId).toBe(rawDraft.scheduleOccurrenceId);
    expect(savedLog.scheduleSnapshot?.programId).toBe('prog-iso');
    expect(savedLog.scheduleSnapshot?.wasScheduledRoutineMatch).toBe(true);
  });

  it('2. renders SetPrescription hints in SessionView without pre-populating performed RPE/RIR and supports duration/distance/bodyweight editing in WorkoutEditor and SessionView', async () => {
    const weightedEx = INITIAL_EXERCISE_DEFINITIONS[0];
    const plankEx = makeTestExercise({
      id: 'ex-plank-custom',
      name: 'Weighted Plank',
      target: 'Core',
      primaryMuscles: ['core'],
      secondaryMuscles: [],
      equipment: ['bodyweight'],
      loadMode: 'bodyweight',
      trackingMode: 'duration',
    });
    const runEx = makeTestExercise({
      id: 'ex-sled-run',
      name: 'Sled Sprint',
      target: 'Legs',
      primaryMuscles: ['quads'],
      secondaryMuscles: ['calves'],
      equipment: ['cardio_machine'],
      loadMode: 'external',
      trackingMode: 'distance',
    });
    const customDefs: ExerciseDefinition[] = [...INITIAL_EXERCISE_DEFINITIONS, plankEx, runEx];

    const prescribedRoutine = makeTestRoutine({
      id: 'routine-presc',
      name: 'Prescribed Complex',
      type: 'hybrid',
      exerciseAssignments: [
        makeTestRoutineExercise({
          id: 'assign-weight',
          exerciseDefinitionId: weightedEx.id,
          order: 0,
          prescribedSets: 2,
          prescribedReps: '8-10',
          setPrescriptions: [
            {
              id: 'sp-1',
              order: 0,
              type: 'warmup',
              targetWeightKg: 60,
              targetReps: '8-10',
              targetRpe: 7,
              targetRir: 3,
              tempo: '3-1-1-0',
            },
            {
              id: 'sp-2',
              order: 1,
              type: 'working',
              targetWeightKg: 100,
              targetReps: '6',
              targetRpe: 8.5,
              targetRir: 1,
            },
          ],
        }),
        makeTestRoutineExercise({
          id: 'assign-plank',
          exerciseDefinitionId: plankEx.id,
          order: 1,
          prescribedSets: 1,
          prescribedReps: '45s',
          setPrescriptions: [
            {
              id: 'sp-plank-1',
              order: 0,
              type: 'working',
              targetDurationSeconds: 45,
            },
          ],
        }),
        makeTestRoutineExercise({
          id: 'assign-run',
          exerciseDefinitionId: runEx.id,
          order: 2,
          prescribedSets: 1,
          prescribedReps: '1km',
          setPrescriptions: [
            {
              id: 'sp-run-1',
              order: 0,
              type: 'working',
              targetDistanceMeters: 1000,
            },
          ],
        }),
      ],
    });

    const fitnessCtx = createMockFitnessContext({
      exerciseDefinitions: customDefs,
      routines: [prescribedRoutine],
    });
    const derivedCtx = buildDerivedDefaultsForTest(customDefs, [prescribedRoutine]);

    await act(async () => {
      root.render(
        <FitnessContext.Provider value={fitnessCtx}>
          <FitnessDerivedContext.Provider value={derivedCtx}>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView routineId={prescribedRoutine.id} onExit={vi.fn()} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedContext.Provider>
        </FitnessContext.Provider>
      );
    });

    // Check prescription hint rendered on set 0 of weighted exercise
    const hint0 = container.querySelector('[data-testid="set-prescription-hint-assign-weight-0"]');
    expect(hint0).toBeTruthy();
    expect(hint0?.textContent).toContain('Target');
    expect(hint0?.textContent).toContain('WU');
    expect(hint0?.textContent).toContain('60 kg');
    expect(hint0?.textContent).toContain('8-10 reps');
    expect(hint0?.textContent).toContain('RPE 7');
    expect(hint0?.textContent).toContain('RIR 3');
    expect(hint0?.textContent).toContain('3-1-1-0');

    // Open Set 1 options and verify performed RPE/RIR are NOT pre-populated from targets
    const set1OptsBtn = container.querySelector('button[aria-label="Set 1 options"]') as HTMLButtonElement;
    await act(async () => {
      set1OptsBtn.click();
    });
    const rpeInput = container.querySelector('input[aria-label="Set 1 RPE"]') as HTMLInputElement;
    const rirInput = container.querySelector('input[aria-label="Set 1 RIR"]') as HTMLInputElement;
    expect(rpeInput.value).toBe('');
    expect(rpeInput.placeholder).toBe('7');
    expect(rirInput.value).toBe('');
    expect(rirInput.placeholder).toBe('3');

    // Range '8-10' must NOT prefill numeric reps input; integer '6' SHOULD prefill set 2
    const repsInputs = Array.from(container.querySelectorAll('input[aria-label*="reps"]')) as HTMLInputElement[];
    expect(repsInputs[0].value).toBe('');
    expect(repsInputs[0].placeholder).toBe('8-10');
    expect(repsInputs[1].value).toBe('6');

    // Verify stored draft also leaves performed rpe/rir undefined
    const savedDraft = JSON.parse(localStorage.getItem('gl_active_session') || '{}');
    expect(savedDraft.sessionSets['assign-weight'][0].rpe).toBeUndefined();
    expect(savedDraft.sessionSets['assign-weight'][0].rir).toBeUndefined();
    expect(savedDraft.sessionSets['assign-weight'][0].setType).toBe('warmup');

    // Expand duration bodyweight exercise and verify seconds + optional load fields
    const plankHeader = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Weighted Plank')
    ) as HTMLButtonElement;
    await act(async () => {
      plankHeader.click();
    });
    expect(container.textContent).toContain('Timed exercise — record duration in seconds per set.');
    const secInput = container.querySelector('input[aria-label="Set 1 duration seconds"]') as HTMLInputElement;
    expect(secInput).toBeTruthy();
    expect(secInput.value).toBe('45');
    expect(container.querySelector('input[aria-label="Set 1 optional load"]')).toBeTruthy();

    // Now test WorkoutEditor per-set duration & distance target editing
    const onSaveRoutine = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      root.render(
        <FitnessContext.Provider value={fitnessCtx}>
          <ConfirmProvider>
            <WorkoutEditor
              routine={prescribedRoutine}
              allRoutines={[prescribedRoutine]}
              onSaveRoutine={onSaveRoutine}
              onOpenExerciseEditor={vi.fn()}
              onBack={vi.fn()}
            />
          </ConfirmProvider>
        </FitnessContext.Provider>
      );
    });

    const expandBtns = Array.from(
      container.querySelectorAll('button[aria-controls^="workout-ex-panel-"]')
    ).filter((b) => b.getAttribute('aria-label') !== 'Expand exercise details') as HTMLButtonElement[];
    await act(async () => {
      expandBtns[1].click(); // Plank (duration)
      expandBtns[2].click(); // Sled Sprint (distance)
    });

    const plankPanel = container.querySelector('#workout-ex-panel-assign-plank')!;
    const runPanel = container.querySelector('#workout-ex-panel-assign-run')!;
    const customizePlank = Array.from(plankPanel.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Show Set Table')
    ) as HTMLButtonElement;
    const customizeRun = Array.from(runPanel.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Show Set Table')
    ) as HTMLButtonElement;
    await act(async () => {
      customizePlank.click();
      customizeRun.click();
    });

    const plankSecTarget = plankPanel.querySelector('input[placeholder="sec"]') as HTMLInputElement;
    const runDistTarget = runPanel.querySelector('input[placeholder="km"]') as HTMLInputElement;
    expect(plankSecTarget).toBeTruthy();
    expect(runDistTarget).toBeTruthy();
    await act(async () => {
      setInputValue(plankSecTarget, '75');
      setInputValue(runDistTarget, '2.5');
    });

    const saveRoutineBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Save Routine'
    ) as HTMLButtonElement;
    await act(async () => {
      saveRoutineBtn.click();
    });

    expect(onSaveRoutine).toHaveBeenCalledTimes(1);
    const savedRoutine = onSaveRoutine.mock.calls[0][0] as Routine;
    expect(savedRoutine.exerciseAssignments[1].setPrescriptions?.[0].targetDurationSeconds).toBe(75);
    expect(savedRoutine.exerciseAssignments[2].setPrescriptions?.[0].targetDistanceMeters).toBe(2500);
  });

  it('3. aborts pre-v3 migration cleanly on backup write failure or read-back mismatch without overwriting v2 localStorage', () => {
    const v2Snapshot = JSON.stringify({
      schemaVersion: 2,
      exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS.slice(0, 2),
      workouts: [
        {
          id: 'legacy-push',
          name: 'Legacy Push',
          badge: 'PUSH',
          type: 'push',
          exercises: [
            {
              id: 'le-1',
              exerciseDefinitionId: INITIAL_EXERCISE_DEFINITIONS[0].id,
              sets: 3,
              reps: '8',
              rest: 90,
            },
          ],
        },
      ],
      logs: {},
      appState: { cycleStart: '2026-01-01', units: 'metric' },
    });

    localStorage.setItem('gl_database_snapshot', v2Snapshot);
    const origSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === PRE_V3_MIGRATION_BACKUP_KEY) {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return origSetItem.call(this, key, value);
    });

    expect(() => loadInitialFitnessData()).toThrow(/Pre-v3|QuotaExceededError|save|storage/i);
    expect(localStorage.getItem('gl_database_snapshot')).toBe(v2Snapshot);
    setItemSpy.mockRestore();

    // Case 2: Read-back verification mismatch after write
    const origGetItem = Storage.prototype.getItem;
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string
    ) {
      if (key === PRE_V3_MIGRATION_BACKUP_KEY) {
        return '{"corrupted":true}';
      }
      return origGetItem.call(this, key);
    });

    expect(() => loadInitialFitnessData()).toThrow(/read-back verification failed/i);
    expect(localStorage.getItem('gl_database_snapshot')).toBe(v2Snapshot);
    getItemSpy.mockRestore();
  });

  it('4. opens RoutineList archival resolution dialog for referencing slots and atomically updates schedule & routineIds via archiveRoutine', async () => {
    const rPush = makeTestRoutine({ id: 'r-push', name: 'Push Alpha', type: 'push' });
    const rPull = makeTestRoutine({ id: 'r-pull', name: 'Pull Alpha', type: 'pull' });
    const prog = makeTestProgram({
      id: 'prog-arch',
      name: 'Main Rotation',
      routineIds: ['r-push', 'r-pull'],
      schedule: {
        mode: 'rotation',
        anchorDate: '2026-01-01',
        cycleLength: 2,
        slots: [
          { position: 1, kind: 'routine', routineId: 'r-push' },
          { position: 2, kind: 'routine', routineId: 'r-pull' },
        ],
      },
    });

    const onArchiveRoutine = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      root.render(
        <RoutineList
          routines={[rPush, rPull]}
          programs={[prog]}
          activeProgram={prog}
          onSelectRoutine={vi.fn()}
          onCreateRoutine={vi.fn()}
          onDuplicateRoutine={vi.fn()}
          onArchiveRoutine={onArchiveRoutine}
          onRestoreRoutine={vi.fn()}
          onReorderRoutines={vi.fn()}
        />
      );
    });

    const archiveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Archive'
    ) as HTMLButtonElement;
    await act(async () => {
      archiveBtn.click();
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('Archive "Push Alpha"?');
    expect(dialog.textContent).toContain('Main Rotation');
    expect(dialog.textContent).toContain('Day 1');

    const replaceOpt = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Replace'
    ) as HTMLButtonElement;
    await act(async () => {
      replaceOpt.click();
    });

    const confirmArchiveBtn = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Archive Routine'
    ) as HTMLButtonElement;
    await act(async () => {
      confirmArchiveBtn.click();
    });

    expect(onArchiveRoutine).toHaveBeenCalledWith('r-push', [
      {
        programId: 'prog-arch',
        slotKey: 'slot-1',
        action: 'replace',
        replacementRoutineId: 'r-pull',
      },
    ]);

    // Verify hook-level atomic archiveRoutine updates both routines and TrainingProgram schedule + routineIds
    const programsRef = { current: [prog] };
    const routinesRef = { current: [rPush, rPull] };
    const exerciseDefsRef = { current: INITIAL_EXERCISE_DEFINITIONS };
    const logsRef = { current: {} };
    const appStateRef = { current: makeTestAppState({ activeProgramId: prog.id }) };
    const commitFitnessSnapshot = vi.fn().mockReturnValue({ success: true, snapshot: {} });
    let hookApi!: ReturnType<typeof useFitnessWorkouts>;

    const HookHarness: React.FC = () => {
      hookApi = useFitnessWorkouts({
        user: null,
        programsRef,
        routinesRef,
        exerciseDefsRef,
        logsRef,
        appStateRef,
        commitFitnessSnapshot,
        pushAutoBackup: vi.fn().mockResolvedValue({ success: true }),
        setSyncStatus: vi.fn(),
        setSyncError: vi.fn(),
      });
      return null;
    };

    await act(async () => {
      root.render(<HookHarness />);
    });

    await act(async () => {
      await hookApi.archiveRoutine('r-push', [
        {
          programId: 'prog-arch',
          slotKey: 'slot-1',
          action: 'replace',
          replacementRoutineId: 'r-pull',
        },
      ]);
    });

    expect(commitFitnessSnapshot).toHaveBeenCalledTimes(1);
    const committed = commitFitnessSnapshot.mock.calls[0][0];
    expect(committed.routines.find((r: Routine) => r.id === 'r-push')?.status).toBe('archived');
    const updatedProg = committed.programs.find((p: TrainingProgram) => p.id === 'prog-arch')!;
    expect(updatedProg.routineIds).toEqual(['r-pull']);
    expect(updatedProg.schedule.mode).toBe('rotation');
    if (updatedProg.schedule.mode === 'rotation') {
      expect(updatedProg.schedule.slots[0].routineId).toBe('r-pull');
    }
  });

  it('5. awaits pre-reset savepoint before committing resetDefaultProgramsAndRoutines and retains tombstones when cloud delete fails', async () => {
    const customProg = makeTestProgram({ id: 'prog-custom-1', name: 'Custom Split' });
    const customRoutine = makeTestRoutine({ id: 'routine-custom-1', name: 'Custom Legs' });
    const events: string[] = [];

    const pushAutoBackup = vi.fn().mockImplementation(async () => {
      events.push('pushAutoBackup');
      return { success: true };
    });
    const commitFitnessSnapshot = vi.fn().mockImplementation(() => {
      events.push('commitFitnessSnapshot');
      return { success: true, snapshot: {} };
    });
    vi.mocked(firestoreSvc.deleteProgramsBatch).mockRejectedValueOnce(new Error('network down'));

    const programsRef = { current: [customProg] };
    const routinesRef = { current: [customRoutine] };
    const exerciseDefsRef = { current: INITIAL_EXERCISE_DEFINITIONS };
    const logsRef = { current: {} };
    const appStateRef = { current: makeTestAppState({ activeProgramId: customProg.id }) };
    let hookApi!: ReturnType<typeof useFitnessWorkouts>;

    const HookHarness: React.FC = () => {
      hookApi = useFitnessWorkouts({
        user: { uid: 'uid-reset-1' } as any,
        programsRef,
        routinesRef,
        exerciseDefsRef,
        logsRef,
        appStateRef,
        commitFitnessSnapshot,
        pushAutoBackup,
        setSyncStatus: vi.fn(),
        setSyncError: vi.fn(),
      });
      return null;
    };

    await act(async () => {
      root.render(<HookHarness />);
    });

    await act(async () => {
      await hookApi.resetDefaultProgramsAndRoutines();
    });

    expect(events[0]).toBe('pushAutoBackup');
    expect(events[1]).toBe('commitFitnessSnapshot');
    const trackerAfterFailure = getDeletedIdsTracker('uid-reset-1');
    expect(trackerAfterFailure.programs).toContain('prog-custom-1');
    expect(trackerAfterFailure.routines).toContain('routine-custom-1');

    // Succeed on second run -> tombstones clear cleanly after batch deletes resolve
    vi.mocked(firestoreSvc.deleteProgramsBatch).mockResolvedValueOnce(undefined);
    vi.mocked(firestoreSvc.deleteRoutinesBatch).mockResolvedValueOnce(undefined);
    await act(async () => {
      await hookApi.resetDefaultProgramsAndRoutines();
    });
    const trackerAfterSuccess = getDeletedIdsTracker('uid-reset-1');
    expect(trackerAfterSuccess.programs).not.toContain('prog-custom-1');
    expect(trackerAfterSuccess.routines).not.toContain('routine-custom-1');
  });

  it('6. preserves canonical weightIncrementKg across PreferencesSection unit toggles and hides legacy unit selector in BackupImportSection for Schema v3 imports', async () => {
    const updateUserPreferences = vi.fn().mockResolvedValue({ success: true });
    const prefsCtx = createMockFitnessContext({
      appState: makeTestAppState({
        preferences: {
          unitSystem: 'metric',
          distanceUnit: 'km',
          defaultRestSeconds: 90,
          weightIncrementKg: 2.5,
        },
      }),
      updateUserPreferences,
    });

    await act(async () => {
      root.render(
        <FitnessContext.Provider value={prefsCtx}>
          <PreferencesSection />
        </FitnessContext.Provider>
      );
    });

    const imperialBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Imperial (lbs)')
    ) as HTMLButtonElement;
    await act(async () => {
      imperialBtn.click();
    });

    const savePrefsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save Preferences')
    ) as HTMLButtonElement;
    await act(async () => {
      savePrefsBtn.click();
    });

    expect(updateUserPreferences).toHaveBeenCalledWith({
      unitSystem: 'imperial',
      distanceUnit: 'mi',
      defaultRestSeconds: 90,
      weightIncrementKg: 2.5,
    });

    // Schema v3 staged import hides Legacy Backup Weight Units selector
    await act(async () => {
      root.render(
        <BackupImportSection
          fileInputRef={{ current: null }}
          loadingAction={null}
          showPasteBox={false}
          importUnitSystem="imperial"
          pendingImport={{
            sourceLabel: 'backup.json',
            rawJson: '{}',
            importUnitSystem: 'imperial',
            preview: {
              valid: true,
              warnings: [],
              requiresUnitConfirmation: false,
              summary: {
                exerciseCount: 10,
                programCount: 1,
                routineCount: 4,
                sessionCount: 5,
                sourceSchemaVersion: 3,
                isLegacyMigration: false,
              },
            },
          }}
          onChangeImportUnitSystem={vi.fn()}
          onFileUpload={vi.fn()}
          onTogglePasteBox={vi.fn()}
        />
      );
    });

    expect(container.textContent).toContain('Schema v3 canonical metric storage detected');
    expect(container.textContent).not.toContain('Legacy Backup Weight Units (v1/v2 only)');

    // Legacy Schema v2 import displays the legacy weight units selector
    await act(async () => {
      root.render(
        <BackupImportSection
          fileInputRef={{ current: null }}
          loadingAction={null}
          showPasteBox={false}
          importUnitSystem="imperial"
          pendingImport={{
            sourceLabel: 'legacy.json',
            rawJson: '{}',
            importUnitSystem: 'imperial',
            preview: {
              valid: true,
              warnings: [],
              requiresUnitConfirmation: true,
              summary: {
                exerciseCount: 10,
                programCount: 1,
                routineCount: 4,
                sessionCount: 5,
                sourceSchemaVersion: 2,
                isLegacyMigration: true,
              },
            },
          }}
          onChangeImportUnitSystem={vi.fn()}
          onFileUpload={vi.fn()}
          onTogglePasteBox={vi.fn()}
        />
      );
    });

    expect(container.textContent).toContain('Legacy Backup Weight Units (v1/v2 only)');
  });

  it('7. syncs cycleStart and cycleStartUpdatedAt to Firestore when createProgram activates a rotation schedule', async () => {
    const saveAppStateSpy = vi.mocked(firestoreSvc.saveAppState);
    saveAppStateSpy.mockClear();

    const programsRef = { current: [] as TrainingProgram[] };
    const routinesRef = { current: [] as Routine[] };
    const exerciseDefsRef = { current: [] as ExerciseDefinition[] };
    const logsRef = { current: {} as Record<string, SessionLog> };
    const appStateRef = { current: makeTestAppState({ activeProgramId: null, cycleStart: '2026-01-01' }) };

    const commitFitnessSnapshot = vi.fn((partial: any) => {
      if (partial.programs) programsRef.current = partial.programs;
      if (partial.appState) appStateRef.current = partial.appState;
      return {
        success: true,
        snapshot: {
          programs: programsRef.current,
          routines: routinesRef.current,
          exerciseDefinitions: exerciseDefsRef.current,
          logs: logsRef.current,
          appState: appStateRef.current,
        },
      };
    });

    let capturedCreateProgram: ReturnType<typeof useFitnessWorkouts>['createProgram'] | null = null;
    const Harness: React.FC = () => {
      const api = useFitnessWorkouts({
        user: { uid: 'u-rot-sync' } as any,
        programsRef,
        routinesRef,
        exerciseDefsRef,
        logsRef,
        appStateRef,
        commitFitnessSnapshot,
        pushAutoBackup: vi.fn().mockResolvedValue({ success: true }),
        setSyncStatus: vi.fn(),
        setSyncError: vi.fn(),
      });
      capturedCreateProgram = api.createProgram;
      return null;
    };

    await act(async () => {
      root.render(<Harness />);
    });

    await act(async () => {
      await capturedCreateProgram!({
        name: '8-Day Rotation',
        activate: true,
        schedule: {
          mode: 'rotation',
          anchorDate: '2026-10-15',
          cycleLength: 2,
          slots: [
            { position: 1, kind: 'rest' },
            { position: 2, kind: 'rest' },
          ],
          progressionMode: 'carry_forward',
        },
      });
    });

    expect(saveAppStateSpy).toHaveBeenCalledTimes(1);
    const [uid, payload, merge] = saveAppStateSpy.mock.calls[0];
    expect(uid).toBe('u-rot-sync');
    expect(merge).toBe(true);
    expect(payload.cycleStart).toBe('2026-10-15');
    expect(typeof payload.cycleStartUpdatedAt).toBe('number');
    expect(payload.activeProgramId).toBe(appStateRef.current.activeProgramId);
  });

  it('8. prompts before discarding unsaved edits in WorkoutEditor when clicking Back', async () => {
    const def = makeTestExercise({ id: 'ex-guard', name: 'Bench Guard' });
    const routine = makeTestRoutine({
      id: 'rt-guard',
      name: 'Push Guard',
      type: 'push',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 're-guard', exerciseDefinitionId: def.id, prescribedSets: 3, prescribedReps: '8-10' }),
      ],
    });
    const onBack = vi.fn();
    const mockCtx = createMockFitnessContext({ exerciseDefinitions: [def], routines: [routine] });

    await act(async () => {
      root.render(
        <FitnessContext.Provider value={mockCtx}>
          <ConfirmProvider>
            <WorkoutEditor
              routine={routine}
              onSaveRoutine={vi.fn()}
              onOpenExerciseEditor={vi.fn()}
              onBack={onBack}
            />
          </ConfirmProvider>
        </FitnessContext.Provider>
      );
    });

    // Trigger a dirty edit via the metadata editor
    const editDetailsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Edit Details') || b.getAttribute('aria-label')?.toLowerCase().includes('edit')
    );
    expect(editDetailsBtn).toBeTruthy();
    await act(async () => {
      editDetailsBtn!.click();
    });

    const nameInput = container.querySelector('input[value="Push Guard"]') as HTMLInputElement;
    expect(nameInput).toBeTruthy();
    await act(async () => {
      setInputValue(nameInput, 'Push Guard Modified');
    });

    const backBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Back');
    expect(backBtn).toBeTruthy();
    await act(async () => {
      backBtn!.click();
    });

    expect(onBack).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Discard Unsaved Changes');

    const abortBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'ABORT');
    expect(abortBtn).toBeTruthy();
    await act(async () => {
      abortBtn!.click();
    });
    expect(onBack).not.toHaveBeenCalled();

    // Clicking Back again and confirming EXECUTE proceeds to onBack
    await act(async () => {
      backBtn!.click();
    });
    const executeBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'EXECUTE');
    expect(executeBtn).toBeTruthy();
    await act(async () => {
      executeBtn!.click();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('9. displays active and archived routine usage counts accurately in ExerciseLibrary', async () => {
    const def = makeTestExercise({ id: 'ex-usage', name: 'Incline Press Usage' });
    const activeRoutine = makeTestRoutine({
      id: 'rt-active',
      name: 'Active Push',
      status: 'active',
      exerciseAssignments: [makeTestRoutineExercise({ id: 're-a', exerciseDefinitionId: def.id })],
    });
    const archivedRoutine = makeTestRoutine({
      id: 'rt-arch',
      name: 'Archived Push',
      status: 'archived',
      exerciseAssignments: [makeTestRoutineExercise({ id: 're-b', exerciseDefinitionId: def.id })],
    });
    const mockCtx = createMockFitnessContext({
      exerciseDefinitions: [def],
      routines: [activeRoutine, archivedRoutine],
    });

    await act(async () => {
      root.render(
        <FitnessContext.Provider value={mockCtx}>
          <ConfirmProvider>
            <ExerciseLibrary
              routines={[activeRoutine, archivedRoutine]}
              onOpenExerciseEditor={vi.fn()}
              onCreateNewExercise={vi.fn()}
            />
          </ConfirmProvider>
        </FitnessContext.Provider>
      );
    });

    expect(container.textContent).toContain('Used in 1 routine (+1 archived)');
  });
});
