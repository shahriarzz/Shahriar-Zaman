// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ProgramEditor } from '../components/manage/ProgramEditor';
import { WorkoutEditor } from '../components/manage/WorkoutEditor';
import { CycleEditor } from '../components/manage/CycleEditor';
import { ExerciseLibrary } from '../components/manage/ExerciseLibrary';
import { ProgramIdentityCard } from '../components/manage/ProgramIdentityCard';
import { AccountSection } from '../components/manage/AccountSection';
import { DataMaintenanceSection } from '../components/manage/DataMaintenanceSection';
import { ConfirmProvider } from '../context/ConfirmContext';
import { FitnessContext } from '../context/FitnessContext';
import {
  INITIAL_ROUTINES,
  INITIAL_EXERCISE_DEFINITIONS,
  createInitialProgram,
} from '../types/initialData';
import { Routine, TrainingProgram } from '../types/fitness';
import { createMockFitnessContext, makeTestProgram, makeTestRoutine, makeTestRoutineExercise } from './testFixtures';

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

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = input instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Manage Subsystem Regression & Defect Verification Suite', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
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
  });

  describe('1. WorkoutEditor Index-Safe Mutation & Exercise Management', () => {
    const defA = INITIAL_EXERCISE_DEFINITIONS[0];
    const defB = INITIAL_EXERCISE_DEFINITIONS[1];
    const baseRoutine: Routine = makeTestRoutine({
      id: 'wo-push-test',
      name: 'Push Protocol Test',
      badge: 'PUSH TEST',
      type: 'push',
      exerciseAssignments: [
        makeTestRoutineExercise({
          id: 'assign-a',
          exerciseDefinitionId: defA.id,
          order: 0,
          prescribedSets: 3,
          prescribedReps: '8-10',
          restSeconds: 90,
          tags: [],
          note: '',
        }),
        makeTestRoutineExercise({
          id: 'assign-b',
          exerciseDefinitionId: defB.id,
          order: 1,
          prescribedSets: 4,
          prescribedReps: '12',
          restSeconds: 60,
          tags: [],
          note: '',
        }),
      ],
    });

    it('updates sets, reps, rest, note, and priority/daily tags strictly on the targeted exercise row and commits on Save Routine', async () => {
      const onSaveRoutine = vi.fn().mockResolvedValue(undefined);
      const mockFitness = createMockFitnessContext();

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <WorkoutEditor
                routine={baseRoutine}
                allRoutines={[baseRoutine]}
                onSaveRoutine={onSaveRoutine}
                onOpenExerciseEditor={vi.fn()}
                onBack={vi.fn()}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const expandButtons = Array.from(
        container.querySelectorAll('button[aria-controls^="workout-ex-panel-"]')
      ).filter((b) => b.getAttribute('aria-label') !== 'Expand exercise details') as HTMLButtonElement[];
      expect(expandButtons).toHaveLength(2);

      act(() => {
        expandButtons[1].click();
      });

      expect(container.querySelector('#workout-ex-panel-assign-a')).toBeNull();
      const secondPanel = container.querySelector('#workout-ex-panel-assign-b');
      expect(secondPanel).toBeTruthy();

      // Increase sets on row 1 (4 -> 5)
      const incBtn = secondPanel!.querySelector('button[aria-label="Increase sets"]') as HTMLButtonElement;
      act(() => {
        incBtn.click();
      });

      // Update rep range on row 1
      const repInput = Array.from(secondPanel!.querySelectorAll('input')).find(
        (i) => i.value === '12'
      ) as HTMLInputElement;
      act(() => {
        setInputValue(repInput, '15');
      });

      // Toggle Priority chip on row 1
      const priorityBtn = Array.from(secondPanel!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Mark Priority')
      ) as HTMLButtonElement;
      act(() => {
        priorityBtn.click();
      });

      // Draft edits do not fire onSaveRoutine until Save Routine is clicked
      expect(onSaveRoutine).not.toHaveBeenCalled();

      const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Save Routine'
      ) as HTMLButtonElement;
      await act(async () => {
        saveBtn.click();
      });

      expect(onSaveRoutine).toHaveBeenCalledTimes(1);
      const saved = onSaveRoutine.mock.calls[0][0] as Routine;
      expect(saved.exerciseAssignments[0].prescribedSets).toBe(3);
      expect(saved.exerciseAssignments[0].prescribedReps).toBe('8-10');
      expect(saved.exerciseAssignments[0].tags).toEqual([]);
      expect(saved.exerciseAssignments[1].prescribedSets).toBe(5);
      expect(saved.exerciseAssignments[1].prescribedReps).toBe('15');
      expect(saved.exerciseAssignments[1].tags).toEqual(['priority']);
    });

    it('removes only the targeted exercise row after confirmation and persists via Save Routine', async () => {
      const onSaveRoutine = vi.fn().mockResolvedValue(undefined);
      const mockFitness = createMockFitnessContext();

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <WorkoutEditor
                routine={baseRoutine}
                allRoutines={[baseRoutine]}
                onSaveRoutine={onSaveRoutine}
                onOpenExerciseEditor={vi.fn()}
                onBack={vi.fn()}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const expandButtons = Array.from(
        container.querySelectorAll('button[aria-controls^="workout-ex-panel-"]')
      ).filter((b) => b.getAttribute('aria-label') !== 'Expand exercise details') as HTMLButtonElement[];
      act(() => {
        expandButtons[1].click();
      });

      const secondPanel = container.querySelector('#workout-ex-panel-assign-b')!;
      const removeBtn = Array.from(secondPanel.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Remove'
      ) as HTMLButtonElement;

      await act(async () => {
        removeBtn.click();
      });

      const modalBtns = Array.from(document.body.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')) as HTMLButtonElement[];
      const confirmDeleteBtn = modalBtns[modalBtns.length - 1];
      expect(confirmDeleteBtn).toBeTruthy();

      await act(async () => {
        confirmDeleteBtn.click();
      });

      const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Save Routine'
      ) as HTMLButtonElement;
      await act(async () => {
        saveBtn.click();
      });

      expect(onSaveRoutine).toHaveBeenCalledTimes(1);
      const saved = onSaveRoutine.mock.calls[0][0] as Routine;
      expect(saved.exerciseAssignments).toHaveLength(1);
      expect(saved.exerciseAssignments[0].exerciseDefinitionId).toBe(defA.id);
    });

    it('reorders exercises cleanly and supports recovery rest notes & empty library search', async () => {
      const onSaveRoutine = vi.fn().mockResolvedValue(undefined);
      const mockFitness = createMockFitnessContext();

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <WorkoutEditor
                routine={baseRoutine}
                allRoutines={[baseRoutine]}
                onSaveRoutine={onSaveRoutine}
                onOpenExerciseEditor={vi.fn()}
                onBack={vi.fn()}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const moveDownBtns = container.querySelectorAll('button[aria-label="Move exercise down"]');
      act(() => {
        (moveDownBtns[0] as HTMLButtonElement).click();
      });
      const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Save Routine'
      ) as HTMLButtonElement;
      await act(async () => {
        saveBtn.click();
      });

      const reordered = onSaveRoutine.mock.calls[0][0] as Routine;
      expect(reordered.exerciseAssignments.map((e) => e.exerciseDefinitionId)).toEqual([defB.id, defA.id]);

      // Add Exercise search empty state
      const addExBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Add Exercise')
      ) as HTMLButtonElement;
      act(() => {
        addExBtn.click();
      });
      const searchLib = container.querySelector('input[placeholder*="Search active exercises"]') as HTMLInputElement;
      act(() => {
        setInputValue(searchLib, 'zzzz-unknown-movement');
      });
      expect(container.textContent).toContain('No matching active exercises found in library.');

      // Rest day recovery checkpoints
      const restRoutine: Routine = makeTestRoutine({
        id: 'wo-rest',
        name: 'Recovery Day',
        badge: 'REST',
        type: 'rest',
        exerciseAssignments: [],
        restNotes: ['Walk 8,000 steps'],
      });
      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <WorkoutEditor
                routine={restRoutine}
                allRoutines={[restRoutine]}
                onSaveRoutine={onSaveRoutine}
                onOpenExerciseEditor={vi.fn()}
                onBack={vi.fn()}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('Recovery Protocol Checkpoints');
      expect(container.textContent).toContain('Walk 8,000 steps');
    });
  });

  describe('2. CycleEditor, ExerciseLibrary & ProgramIdentityCard', () => {
    it('renders 8 sequential rotation slots, schedule validation warnings, and empty state in CycleEditor', () => {
      const onSelectRoutine = vi.fn();
      const baseProgram = createInitialProgram('2026-10-01');
      const mockFitness = createMockFitnessContext({ activeProgram: null, programs: [] });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <CycleEditor program={null} routines={INITIAL_ROUTINES} onSelectRoutine={onSelectRoutine} />
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('No Program Selected');

      const programWithWarning: TrainingProgram = makeTestProgram({
        ...baseProgram,
        schedule: {
          mode: 'rotation',
          anchorDate: '2026-10-01',
          cycleLength: 8,
          progressionMode: 'carry_forward',
          slots: [
            ...(baseProgram.schedule.mode === 'rotation' ? baseProgram.schedule.slots.slice(0, 7) : []),
            { position: 8, kind: 'routine', routineId: 'missing-routine-id' },
          ],
        },
      });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <CycleEditor
              program={programWithWarning}
              routines={INITIAL_ROUTINES}
              onSelectRoutine={onSelectRoutine}
            />
          </FitnessContext.Provider>
        );
      });

      const slots = container.querySelectorAll('[data-testid^="cycle-slot-"]');
      expect(slots).toHaveLength(8);
      expect(container.textContent).toContain('Schedule validation warnings');
      expect(container.textContent).toContain('Unassigned Training Day');
    });

    it('filters ExerciseLibrary by search query and muscle group and renders empty state fallback', () => {
      const mockFitness = createMockFitnessContext();
      const onOpenExerciseEditor = vi.fn();
      const onCreateNewExercise = vi.fn();

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <ExerciseLibrary
                routines={INITIAL_ROUTINES}
                onOpenExerciseEditor={onOpenExerciseEditor}
                onCreateNewExercise={onCreateNewExercise}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const searchInput = container.querySelector('input[aria-label="Search Exercise Library"]') as HTMLInputElement;
      act(() => {
        setInputValue(searchInput, 'zzznomatch');
      });
      expect(container.textContent).toContain('No exercises match your filters');

      // Reset filters then clear library to hit '+ New Exercise' empty action
      const resetFiltersBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Reset Filters'
      ) as HTMLButtonElement;
      expect(resetFiltersBtn).toBeTruthy();
      act(() => {
        resetFiltersBtn.click();
      });

      act(() => {
        root.render(
          <FitnessContext.Provider value={createMockFitnessContext({ exerciseDefinitions: [] })}>
            <ConfirmProvider>
              <ExerciseLibrary
                routines={INITIAL_ROUTINES}
                onOpenExerciseEditor={onOpenExerciseEditor}
                onCreateNewExercise={onCreateNewExercise}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const newExEmptyBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === '+ New Exercise'
      ) as HTMLButtonElement;
      act(() => {
        newExEmptyBtn.click();
      });
      expect(onCreateNewExercise).toHaveBeenCalledTimes(1);
    });

    it('renders ProgramIdentityCard empty state vs populated rotation breakdown', () => {
      const onEditProgram = vi.fn();
      act(() => {
        root.render(<ProgramIdentityCard activeProgram={null} routines={[]} onEditProgram={onEditProgram} />);
      });
      expect(container.textContent).toContain('No Active Program');

      const initialProgram = createInitialProgram('2026-10-01');
      act(() => {
        root.render(
          <ProgramIdentityCard
            activeProgram={initialProgram}
            routines={INITIAL_ROUTINES}
            onEditProgram={onEditProgram}
          />
        );
      });
      expect(container.textContent).toContain(initialProgram.name);
      expect(container.textContent).toContain('8-Day Rotation');
      expect(container.textContent).toContain('6 training days · 2 rest');
    });
  });

  describe('3. AccountSection & DataMaintenanceSection Hardening', () => {
    it('prevents duplicate concurrent logins and surfaces authError via role="alert"', async () => {
      let rejectLogin: (e: Error) => void = () => {};
      const slowLogin = vi.fn(
        () =>
          new Promise<void>((_, reject) => {
            rejectLogin = reject;
          })
      );
      const mockFitness = createMockFitnessContext({ login: slowLogin });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <AccountSection />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const loginBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Sync with Google')
      ) as HTMLButtonElement;

      // Double click while first login request is in flight
      act(() => {
        loginBtn.click();
        loginBtn.click();
      });
      expect(slowLogin).toHaveBeenCalledTimes(1);

      await act(async () => {
        rejectLogin(new Error('Network blocked by privacy filter'));
      });

      const alertEl = container.querySelector('[role="alert"]');
      expect(alertEl?.textContent).toContain('Network blocked by privacy filter');
    });

    it('renders DataMaintenanceSection readable empty restore points, paste validation error, and pending cloud sync retry', async () => {
      const validateBackupImport = vi.fn().mockReturnValue({
        success: false,
        message: 'Invalid JSON string: Failed to parse backup.',
      });
      const mockFitness = createMockFitnessContext({
        hasPendingCloudSync: true,
        pendingCloudSyncError: 'Offline quota paused',
        validateBackupImport,
      });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <DataMaintenanceSection />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      // Readable empty restore points message (leaf div uses bodySecondary text-xs, not micro text-[9px])
      const emptyRestore = Array.from(container.querySelectorAll('div')).find(
        (d) => d.children.length === 0 && d.textContent?.trim() === 'No restore points available.'
      );
      expect(emptyRestore).toBeTruthy();
      expect(emptyRestore?.className).toContain('text-xs');
      expect(emptyRestore?.className).not.toContain('text-[9px]');

      // Pending cloud sync banner & retry trigger
      expect(container.textContent).toContain('Cloud restore reconciliation pending');
      const retryBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Retry Cloud Sync'
      ) as HTMLButtonElement;
      await act(async () => {
        retryBtn.click();
      });
      expect(mockFitness.retryPendingCloudSync).toHaveBeenCalledTimes(1);

      // Paste JSON error surfacing via 2-step Preview Import
      const pasteToggle = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Paste JSON')
      ) as HTMLButtonElement;
      act(() => {
        pasteToggle.click();
      });
      const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
      act(() => {
        setInputValue(textarea, '{bad json');
      });
      const previewBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Preview Import')
      ) as HTMLButtonElement;
      await act(async () => {
        previewBtn.click();
      });
      expect(validateBackupImport).toHaveBeenCalledWith('{bad json', { importUnitSystem: 'metric' });
      expect(container.textContent).toContain('Invalid JSON string');
    });
  });

  describe('4. ProgramEditor Navigation, Mode Switch & Drill-Down State Preservation', () => {
    it('supports Back to Manage exit, Setup/Exercises mode toggle, multi-level drill-down, and preserves activeArea across drill-downs', async () => {
      const onBackToManage = vi.fn();
      const updateRoutineExercise = vi.fn().mockResolvedValue(undefined);
      const addExerciseDefinition = vi.fn().mockResolvedValue({
        id: 'ex-created',
        name: 'Cable Fly',
        target: 'Chest',
        primaryMuscles: ['chest'],
        secondaryMuscles: [],
        equipment: ['cable'],
        loadMode: 'external',
        trackingMode: 'weight_reps',
        laterality: 'bilateral',
        instructions: '',
        tags: [],
      });
      const mockFitness = createMockFitnessContext({
        updateRoutineExercise,
        addExerciseDefinition,
      });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <ProgramEditor onBackToManage={onBackToManage} />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('Training Management');
      expect(container.querySelector('[data-testid="cycle-list"]')).toBeTruthy();

      // Switch to Exercises mode -> drill into ExerciseEditor -> Cancel -> preserves Exercises mode
      const exercisesTab = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Exercises'
      ) as HTMLButtonElement;
      expect(exercisesTab).toBeTruthy();
      act(() => {
        exercisesTab.click();
      });
      expect(container.textContent).toContain('Exercise Library');

      const editDefBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Edit Definition')
      ) as HTMLButtonElement;
      act(() => {
        editDefBtn.click();
      });
      expect(container.textContent).toContain('Global Exercise Definition');

      const cancelExBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Cancel'
      ) as HTMLButtonElement;
      act(() => {
        cancelExBtn.click();
      });
      expect(container.textContent).toContain('Exercise Library');

      // Switch back to Setup mode -> open Day 1 routine -> Edit Prescription -> Save Changes -> back to Setup mode
      const setupTab = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Setup'
      ) as HTMLButtonElement;
      act(() => {
        setupTab.click();
      });
      expect(container.querySelector('[data-testid="cycle-list"]')).toBeTruthy();

      const slot1 = container.querySelector('[data-testid="cycle-slot-1"]') as HTMLElement;
      const openRoutineBtn = Array.from(slot1.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Open Routine')
      ) as HTMLButtonElement;
      expect(openRoutineBtn).toBeTruthy();
      act(() => {
        openRoutineBtn.click();
      });
      expect(container.textContent).toContain('Save Routine');

      const firstExHeader = container.querySelector('button[aria-controls^="workout-ex-panel-"]') as HTMLButtonElement;
      act(() => {
        firstExHeader.click();
      });
      const editRxBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Edit Prescription')
      ) as HTMLButtonElement;
      act(() => {
        editRxBtn.click();
      });
      expect(container.textContent).toContain('Routine-Specific Prescription');

      const saveBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Save Changes'
      ) as HTMLButtonElement;
      await act(async () => {
        saveBtn.click();
      });
      expect(updateRoutineExercise).toHaveBeenCalledTimes(1);

      // Return from WorkoutEditor back to Setup (still in Setup mode)
      const backBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Back'
      ) as HTMLButtonElement;
      act(() => {
        backBtn.click();
      });
      expect(container.querySelector('[data-testid="cycle-list"]')).toBeTruthy();

      // Exit ProgramEditor via Back to Manage
      const backManageBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Back to Manage')
      ) as HTMLButtonElement;
      act(() => {
        backManageBtn.click();
      });
      expect(onBackToManage).toHaveBeenCalledTimes(1);
    });
  });

  describe('5. CycleEditor Validation Warnings, Rest Day & Routine Selection Handling', () => {
    it('flags missing/archived routine references, keeps rest days distinct, and opens routine via Open Routine button', () => {
      const onSelectRoutine = vi.fn();
      const baseProgram = createInitialProgram('2026-10-01');
      const archivedRoutine: Routine = makeTestRoutine({
        id: 'archived-push',
        name: 'Archived Push',
        badge: 'OLD',
        type: 'push',
        status: 'archived',
        exerciseAssignments: [],
      });
      const programWithIssues: TrainingProgram = makeTestProgram({
        ...baseProgram,
        schedule: {
          mode: 'rotation',
          anchorDate: '2026-10-01',
          cycleLength: 8,
          progressionMode: 'carry_forward',
          slots: [
            ...(baseProgram.schedule.mode === 'rotation' ? baseProgram.schedule.slots.slice(0, 6) : []),
            { position: 7, kind: 'routine', routineId: 'archived-push' },
            { position: 8, kind: 'recovery', routineId: 'rest-2', label: 'Rest Day' },
          ],
        },
      });
      const mockFitness = createMockFitnessContext({
        activeProgram: programWithIssues,
        programs: [programWithIssues],
      });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <CycleEditor
              program={programWithIssues}
              routines={[...INITIAL_ROUTINES, archivedRoutine]}
              onSelectRoutine={onSelectRoutine}
            />
          </FitnessContext.Provider>
        );
      });

      const slots = container.querySelectorAll('[data-testid^="cycle-slot-"]');
      expect(slots).toHaveLength(8);
      expect(container.querySelector('[data-testid="cycle-slot-4"]')?.textContent).toContain('Recovery');
      expect(container.querySelector('[data-testid="cycle-slot-8"]')?.textContent).toContain('Rest Day');
      expect(container.textContent).toContain('Schedule validation warnings');

      const slot1 = container.querySelector('[data-testid="cycle-slot-1"]')!;
      const openRoutineBtn = Array.from(slot1.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Open Routine')
      ) as HTMLButtonElement;
      act(() => {
        openRoutineBtn.click();
      });
      expect(onSelectRoutine).toHaveBeenCalledWith('push-a');
    });
  });

  describe('6. ExerciseLibrary Search, Muscle Filters, Priority/Daily Tags & Empty States', () => {
    it('filters by muscle group & search, renders Priority and Daily badges, triggers edit/create, and handles completely empty libraries', () => {
      const onOpenExerciseEditor = vi.fn();
      const onCreateNewExercise = vi.fn();
      const mockFitness = createMockFitnessContext();

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <ExerciseLibrary
                routines={INITIAL_ROUTINES}
                onOpenExerciseEditor={onOpenExerciseEditor}
                onCreateNewExercise={onCreateNewExercise}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const activeCount = INITIAL_EXERCISE_DEFINITIONS.filter((d) => !d.archivedAt).length;
      expect(container.textContent).toContain(`Exercise Library (${activeCount})`);
      expect(container.textContent).toContain('PRIORITY');
      expect(container.textContent).toContain('DAILY');

      // Muscle filter: open DropdownSelect and select 'Chest'
      const muscleDropdownBtn = container.querySelector('button[aria-label="Filter by muscle group"]') as HTMLButtonElement;
      expect(muscleDropdownBtn).toBeTruthy();
      act(() => {
        muscleDropdownBtn.click();
      });
      const chestOption = Array.from(container.querySelectorAll('[role="option"], button')).find(
        (el) => el.textContent?.trim() === 'Chest'
      ) as HTMLElement;
      expect(chestOption).toBeTruthy();
      act(() => {
        chestOption.click();
      });
      expect(container.textContent).toContain('Incline DB Press');
      expect(container.textContent).not.toContain('Barbell Back Squat');

      // Click edit definition on visible exercise
      const editBtns = Array.from(container.querySelectorAll('button')).filter((b) =>
        b.textContent?.includes('Edit Definition')
      ) as HTMLButtonElement[];
      expect(editBtns.length).toBeGreaterThan(0);
      act(() => {
        editBtns[0].click();
      });
      expect(onOpenExerciseEditor).toHaveBeenCalledTimes(1);

      // Completely empty library shows 0 count and empty state
      act(() => {
        root.render(
          <FitnessContext.Provider value={createMockFitnessContext({ exerciseDefinitions: [] })}>
            <ConfirmProvider>
              <ExerciseLibrary
                routines={INITIAL_ROUTINES}
                onOpenExerciseEditor={onOpenExerciseEditor}
                onCreateNewExercise={onCreateNewExercise}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('Exercise Library (0)');
      expect(container.textContent).toContain('No exercises match your filters');
    });
  });

  describe('7. DataMaintenanceSection Full Export, Import, Savepoints & Danger Zone Flows', () => {
    it('supports Download/Copy JSON export, File & valid Paste JSON import, Savepoint create/restore, and destructive Reset/Delete with confirmation & failure recovery', async () => {
      const resetDefaultProgramsAndRoutines = vi.fn().mockResolvedValue(undefined);
      const resetLogs = vi.fn().mockResolvedValue(undefined);
      const createManualBackup = vi.fn().mockResolvedValue({ success: true, message: 'Manual savepoint stored' });
      const restoreAutoBackup = vi.fn().mockResolvedValue({ success: true, message: 'Savepoint restored successfully', restoreStatus: 'restored_locally' });
      const validateBackupImport = vi.fn().mockImplementation((raw: string) => ({
        success: true,
        summary: {
          sourceSchemaVersion: raw.includes('"schemaVersion":3') ? 3 : 2,
          programsCount: 1,
          routinesCount: 2,
          exerciseDefinitionsCount: 5,
          archivedDefinitionsCount: 0,
          logsCount: 0,
          warnings: [],
        },
      }));
      const importBackup = vi.fn().mockResolvedValue({ success: true, message: 'Imported 2 routines', restoreStatus: 'restored_locally' });
      const exportBackup = vi.fn().mockReturnValue('{"schemaVersion":3,"routines":[]}');
      const getAutoBackups = vi.fn().mockReturnValue([
        { timestamp: '2026-10-15T10:00:00Z', changeType: 'manual', desc: 'Pre-block backup' },
      ]);

      const originalCreateObjUrl = URL.createObjectURL;
      const originalRevokeObjUrl = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-backup');
      URL.revokeObjectURL = vi.fn();
      const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });

      const mockFitness = createMockFitnessContext({
        resetDefaultProgramsAndRoutines,
        resetLogs,
        createManualBackup,
        restoreAutoBackup,
        validateBackupImport,
        importBackup,
        exportBackup,
        getAutoBackups,
      });

      try {
        act(() => {
          root.render(
            <FitnessContext.Provider value={mockFitness}>
              <ConfirmProvider>
                <DataMaintenanceSection />
              </ConfirmProvider>
            </FitnessContext.Provider>
          );
        });

        // 1. Export Download JSON
        const downloadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Download JSON')
        ) as HTMLButtonElement;
        await act(async () => {
          downloadBtn.click();
        });
        expect(exportBackup).toHaveBeenCalledTimes(1);
        expect(anchorClickSpy).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain('Backup File downloaded successfully.');

        // 2. Copy JSON
        const copyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Copy JSON')
        ) as HTMLButtonElement;
        await act(async () => {
          copyBtn.click();
        });
        expect(writeText).toHaveBeenCalledWith('{"schemaVersion":3,"routines":[]}');
        expect(container.textContent).toContain('Copied!');

        // 3. Valid Paste JSON 2-step preview & confirm import
        const pasteToggle = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Paste JSON')
        ) as HTMLButtonElement;
        act(() => {
          pasteToggle.click();
        });
        const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
        act(() => {
          setInputValue(textarea, '{"schemaVersion":3,"routines":[],"logs":{}}');
        });
        const previewBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Preview Import')
        ) as HTMLButtonElement;
        await act(async () => {
          previewBtn.click();
        });
        expect(container.querySelector('[data-testid="import-preview-card"]')).toBeTruthy();
        const confirmImportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Confirm Import'
        ) as HTMLButtonElement;
        await act(async () => {
          confirmImportBtn.click();
        });
        expect(importBackup).toHaveBeenCalledWith('{"schemaVersion":3,"routines":[],"logs":{}}', { importUnitSystem: 'metric' });
        expect(container.textContent).toContain('Imported 2 routines');

        // 4. File Upload 2-step preview & confirm import
        const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
        const mockFile = new File(['{"version":2,"logs":{}}'], 'gainlog.json', { type: 'application/json' });
        const origReadAsText = FileReader.prototype.readAsText;
        let resolveRead!: () => void;
        const readDone = new Promise<void>((resolve) => {
          resolveRead = resolve;
        });
        const readSpy = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader, blob: Blob) {
          this.addEventListener('loadend', () => resolveRead(), { once: true });
          return origReadAsText.call(this, blob);
        });
        try {
          await act(async () => {
            Object.defineProperty(fileInput, 'files', { value: [mockFile], configurable: true });
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
            await readDone;
          });
        } finally {
          readSpy.mockRestore();
        }
        await vi.waitFor(
          () => {
            const alertText = container.querySelector('[role="alert"]')?.textContent?.trim();
            const bannerText = alertText || container.textContent?.match(/(Invalid|Error|Failed|empty)[^.]*\.?/i)?.[0] || 'none';
            expect(
              validateBackupImport,
              `Expected validateBackupImport to be called. Validation/error state: ${bannerText}`
            ).toHaveBeenCalledWith('{"version":2,"logs":{}}', { importUnitSystem: 'metric' });
            const previewCard = container.querySelector('[data-testid="import-preview-card"]');
            expect(
              previewCard,
              `Expected import-preview-card to appear. Validation/error state: ${bannerText}`
            ).toBeTruthy();
          },
          { timeout: 3000, interval: 20 }
        );
        const confirmFileImportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Confirm Import'
        ) as HTMLButtonElement;
        await act(async () => {
          confirmFileImportBtn.click();
        });
        expect(importBackup).toHaveBeenCalledWith('{"version":2,"logs":{}}', { importUnitSystem: 'metric' });

        // 5. Create manual savepoint & Restore savepoint after confirm
        const createSpBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Create Savepoint')
        ) as HTMLButtonElement;
        await act(async () => {
          createSpBtn.click();
        });
        expect(createManualBackup).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain('Manual savepoint stored');

        const restoreSpBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Restore'
        ) as HTMLButtonElement;
        await act(async () => {
          restoreSpBtn.click();
        });
        const dialogBtns1 = Array.from(document.body.querySelectorAll('[role="dialog"] button')) as HTMLButtonElement[];
        await act(async () => {
          dialogBtns1[dialogBtns1.length - 1].click();
        });
        expect(restoreAutoBackup).toHaveBeenCalledWith('2026-10-15T10:00:00Z');
        expect(container.textContent).toContain('Savepoint restored successfully');

        // 6. Reset Default Programs & Routines -> confirm -> executes resetDefaultProgramsAndRoutines()
        const resetProgramsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Reset Default Programs & Routines')
        ) as HTMLButtonElement;
        await act(async () => {
          resetProgramsBtn.click();
        });
        const dialogBtns2 = Array.from(document.body.querySelectorAll('[role="dialog"] button')) as HTMLButtonElement[];
        await act(async () => {
          dialogBtns2[dialogBtns2.length - 1].click();
        });
        expect(resetDefaultProgramsAndRoutines).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain('Default programs and routines restored (session logs and exercise library preserved).');

        // 7. Delete Training History failure recovery: rejection shows error banner cleanly
        resetLogs.mockRejectedValueOnce(new Error('Storage locked'));
        const purgeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Delete Training History')
        ) as HTMLButtonElement;
        await act(async () => {
          purgeBtn.click();
        });
        const dialogBtns3 = Array.from(document.body.querySelectorAll('[role="dialog"] button')) as HTMLButtonElement[];
        await act(async () => {
          dialogBtns3[dialogBtns3.length - 1].click();
        });
        expect(resetLogs).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain('Failed to delete training history.');
      } finally {
        URL.createObjectURL = originalCreateObjUrl;
        URL.revokeObjectURL = originalRevokeObjUrl;
        anchorClickSpy.mockRestore();
      }
    });

    it('surfaces explicit errors for empty backup files and FileReader read failures instead of failing silently', async () => {
      const validateBackupImport = vi.fn();
      const mockFitness = createMockFitnessContext({ validateBackupImport });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <DataMaintenanceSection />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const emptyFile = new File([''], 'empty.json', { type: 'application/json' });
      const origReadAsText = FileReader.prototype.readAsText;
      let resolveEmptyRead!: () => void;
      const emptyReadDone = new Promise<void>((resolve) => {
        resolveEmptyRead = resolve;
      });
      const emptyReadSpy = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader, blob: Blob) {
        this.addEventListener('loadend', () => resolveEmptyRead(), { once: true });
        return origReadAsText.call(this, blob);
      });
      try {
        await act(async () => {
          Object.defineProperty(fileInput, 'files', { value: [emptyFile], configurable: true });
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          await emptyReadDone;
        });
      } finally {
        emptyReadSpy.mockRestore();
      }
      await vi.waitFor(
        () => {
          expect(container.textContent).toContain('Selected backup file is empty.');
        },
        { timeout: 3000, interval: 20 }
      );
      expect(validateBackupImport).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="import-preview-card"]')).toBeNull();

      const originalFileReader = globalThis.FileReader;
      let resolveFailRead!: () => void;
      const failReadDone = new Promise<void>((resolve) => {
        resolveFailRead = resolve;
      });
      class FailingFileReader {
        onload: ((this: FileReader, ev: ProgressEvent<FileReader>) => unknown) | null = null;
        onerror: ((this: FileReader, ev: ProgressEvent<FileReader>) => unknown) | null = null;
        readAsText() {
          queueMicrotask(() => {
            this.onerror?.call(this as unknown as FileReader, new ProgressEvent('error') as ProgressEvent<FileReader>);
            resolveFailRead();
          });
        }
      }
      globalThis.FileReader = FailingFileReader as unknown as typeof FileReader;

      try {
        const unreadableFile = new File(['{"version":2,"logs":{}}'], 'unreadable.json', { type: 'application/json' });
        await act(async () => {
          Object.defineProperty(fileInput, 'files', { value: [unreadableFile], configurable: true });
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          await failReadDone;
        });
        await vi.waitFor(
          () => {
            expect(container.textContent).toContain('Error reading backup file.');
          },
          { timeout: 3000, interval: 20 }
        );
        expect(validateBackupImport).not.toHaveBeenCalled();
        expect(container.querySelector('[data-testid="import-preview-card"]')).toBeNull();
      } finally {
        globalThis.FileReader = originalFileReader;
      }
    });
  });
});
