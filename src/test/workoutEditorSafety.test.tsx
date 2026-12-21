// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WorkoutEditor } from '../components/manage/WorkoutEditor';
import { ExerciseEditor } from '../components/manage/ExerciseEditor';
import {
  clampAssignmentSetCount,
  getSupersetLabels,
  normalizeAssignments,
  validateNewAssignmentSetCount,
  validateRoutineDraft,
} from '../components/manage/workoutEditorHelpers';
import { stripOrphanSupersetGroupIds } from '../utils/supersetLabels';
import { ConfirmProvider } from '../context/ConfirmContext';
import { FitnessContext } from '../context/FitnessContext';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { ExerciseDefinition, Routine } from '../types/fitness';
import { makeTestAppState, makeTestRoutine, makeTestRoutineExercise } from './testFixtures';

const showToastMock = vi.fn();
vi.mock('../components/ui', async () => {
  const actual = await vi.importActual<typeof import('../components/ui')>('../components/ui');
  return {
    ...actual,
    showToast: (...args: any[]) => showToastMock(...args),
  };
});

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function findButton(container: HTMLElement, textIncludes: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    (b.textContent || '').includes(textIncludes)
  );
}

describe('workoutEditorHelpers', () => {
  it('clamps and validates assignment set counts to integer range 1–30', () => {
    expect(clampAssignmentSetCount(0)).toBe(1);
    expect(clampAssignmentSetCount(-5)).toBe(1);
    expect(clampAssignmentSetCount(31)).toBe(30);
    expect(clampAssignmentSetCount(4.9)).toBe(4);
    expect(clampAssignmentSetCount('abc', 3)).toBe(3);

    expect(validateNewAssignmentSetCount(1)).toEqual({ ok: true, sets: 1 });
    expect(validateNewAssignmentSetCount(30)).toEqual({ ok: true, sets: 30 });
    expect(validateNewAssignmentSetCount(0).ok).toBe(false);
    expect(validateNewAssignmentSetCount(31).ok).toBe(false);
    expect(validateNewAssignmentSetCount(3.5).ok).toBe(false);
    expect(validateNewAssignmentSetCount('').ok).toBe(false);
  });

  it('normalizes order and drops orphaned single-member superset group IDs', () => {
    const normalized = normalizeAssignments([
      makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'e1', order: 5, supersetGroupId: 'ss-1' }),
      makeTestRoutineExercise({ id: 'a2', exerciseDefinitionId: 'e2', order: 9, supersetGroupId: 'ss-1' }),
      makeTestRoutineExercise({ id: 'a3', exerciseDefinitionId: 'e3', order: 2, supersetGroupId: 'ss-orphan' }),
    ]);
    expect(normalized.map((a) => a.order)).toEqual([0, 1, 2]);
    expect(normalized[0].supersetGroupId).toBe('ss-1');
    expect(normalized[1].supersetGroupId).toBe('ss-1');
    expect(normalized[2].supersetGroupId).toBeUndefined();

    const labels = getSupersetLabels([
      makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'e1', supersetGroupId: 'ss-1' }),
      makeTestRoutineExercise({ id: 'a2', exerciseDefinitionId: 'e2', supersetGroupId: 'ss-1' }),
      makeTestRoutineExercise({ id: 'a3', exerciseDefinitionId: 'e3', supersetGroupId: 'ss-single' }),
    ]);
    expect(labels.get('ss-1')).toBe('Superset A');
    expect(labels.has('ss-single')).toBe(false);
  });

  it('validates routine draft using canonical rest parser and assignment bounds', () => {
    const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);
    const base = makeTestRoutine({
      id: 'r1',
      name: 'Push A',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: INITIAL_EXERCISE_DEFINITIONS[0].id, prescribedSets: 3 }),
      ],
    });
    expect(validateRoutineDraft(base, { a1: '90s' }, defsMap)).toBeNull();
    expect(validateRoutineDraft(base, { a1: '1:30' }, defsMap)).toBeNull();
    expect(validateRoutineDraft(base, { a1: 'invalid-rest' }, defsMap)).toContain('Invalid rest duration');
    expect(
      validateRoutineDraft(
        { ...base, exerciseAssignments: [{ ...base.exerciseAssignments[0], prescribedSets: 0 }] },
        {},
        defsMap
      )
    ).toContain('Invalid set count');
    expect(validateRoutineDraft({ ...base, name: '   ' }, {}, defsMap)).toBe('Routine name cannot be empty.');
  });

  it('normalizes legacy 31–50 set counts and truncates mismatched prescription arrays with sequential order', () => {
    const legacyPrescriptions = Array.from({ length: 45 }, (_, i) => ({
      id: `sp-${i}`,
      order: i * 3 + 2,
      type: 'working' as const,
      targetReps: '8',
    }));
    const normalized = normalizeAssignments([
      makeTestRoutineExercise({
        id: 'a-legacy-45',
        exerciseDefinitionId: 'e1',
        prescribedSets: 45,
        setPrescriptions: legacyPrescriptions,
      }),
      makeTestRoutineExercise({
        id: 'a-excess',
        exerciseDefinitionId: 'e2',
        prescribedSets: 2,
        setPrescriptions: legacyPrescriptions.slice(0, 5),
      }),
      makeTestRoutineExercise({
        id: 'a-empty-presc',
        exerciseDefinitionId: 'e3',
        prescribedSets: 3,
        setPrescriptions: [],
      }),
    ]);

    expect(normalized[0].prescribedSets).toBe(30);
    expect(normalized[0].setPrescriptions?.length).toBe(30);
    expect(normalized[0].setPrescriptions?.map((s) => s.order)).toEqual(Array.from({ length: 30 }, (_, i) => i));
    expect(normalized[0].setPrescriptions?.[0].id).toBe('sp-0');

    expect(normalized[1].prescribedSets).toBe(2);
    expect(normalized[1].setPrescriptions?.length).toBe(2);
    expect(normalized[1].setPrescriptions?.map((s) => s.order)).toEqual([0, 1]);

    expect(normalized[2].setPrescriptions).toBeUndefined();
  });

  it('rejects NaN, Infinity, negative, out-of-range, misordered, unsupported setType, and mismatched prescription lengths', () => {
    const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);
    const makeRoutineWithPrescription = (
      prescribedSets: number,
      setPrescriptions: any[]
    ): Routine =>
      makeTestRoutine({
        id: 'r-presc-val',
        name: 'Validation Routine',
        exerciseAssignments: [
          makeTestRoutineExercise({
            id: 'a1',
            exerciseDefinitionId: INITIAL_EXERCISE_DEFINITIONS[0].id,
            prescribedSets,
            setPrescriptions,
          }),
        ],
      });

    const validSp = (overrides: Record<string, unknown> = {}) => ({
      id: 'sp-0',
      order: 0,
      type: 'working',
      ...overrides,
    });

    // Valid baseline
    expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ targetRpe: 8, targetRir: 2, restSeconds: 90 })]), {}, defsMap)).toBeNull();

    // Mismatched length
    expect(validateRoutineDraft(makeRoutineWithPrescription(2, [validSp()]), {}, defsMap)).toContain('must match prescribed sets');

    // Non-sequential order
    expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ order: 3 })]), {}, defsMap)).toContain('invalid order');

    // Unsupported set type
    expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ type: 'cluster' })]), {}, defsMap)).toContain('unsupported set type');

    // NaN / Infinity / negative / out-of-range
    for (const badRpe of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, 10.5, -1]) {
      expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ targetRpe: badRpe })]), {}, defsMap)).toContain('RPE must be between 1 and 10');
    }
    for (const badRir of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 11]) {
      expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ targetRir: badRir })]), {}, defsMap)).toContain('RIR must be between 0 and 10');
    }
    for (const badRest of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -10, 3601]) {
      expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ restSeconds: badRest })]), {}, defsMap)).toContain('rest must be between 0 and 3600');
    }
    for (const badWeight of [Number.NaN, Number.POSITIVE_INFINITY, -5]) {
      expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ targetWeightKg: badWeight })]), {}, defsMap)).toContain('weight must be a finite number >= 0');
    }
    for (const badDur of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ targetDurationSeconds: badDur })]), {}, defsMap)).toContain('duration must be a finite number >= 0');
    }
    for (const badDist of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(validateRoutineDraft(makeRoutineWithPrescription(1, [validSp({ targetDistanceMeters: badDist })]), {}, defsMap)).toContain('distance must be a finite number >= 0');
    }
  });

  it('assigns deterministic unique superset labels for ordering, orphan exclusion, and >26 groups', () => {
    const assignments = [];
    // Orphan group before real groups must not consume label "Superset A"
    assignments.push(makeTestRoutineExercise({ id: 'orphan', exerciseDefinitionId: 'e-o', supersetGroupId: 'sg-orphan' }));
    for (let i = 0; i < 28; i++) {
      const gid = `sg-${i}`;
      assignments.push(makeTestRoutineExercise({ id: `a-${i}-1`, exerciseDefinitionId: `e-${i}`, supersetGroupId: gid }));
      assignments.push(makeTestRoutineExercise({ id: `a-${i}-2`, exerciseDefinitionId: `e-${i}`, supersetGroupId: gid }));
    }
    const labels = getSupersetLabels(assignments);
    expect(labels.size).toBe(28);
    expect(labels.has('sg-orphan')).toBe(false);
    expect(labels.get('sg-0')).toBe('Superset A');
    expect(labels.get('sg-25')).toBe('Superset Z');
    expect(labels.get('sg-26')).toBe('Superset AA');
    expect(labels.get('sg-27')).toBe('Superset AB');
  });
});

describe('WorkoutEditor submission safety & save error handling', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    showToastMock.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  function makeBaseRoutine(): Routine {
    return makeTestRoutine({
      id: 'r-safety',
      name: 'Upper Safety Test',
      badge: 'UPPER',
      type: 'push',
      exerciseAssignments: [
        makeTestRoutineExercise({
          id: 'assign-1',
          exerciseDefinitionId: INITIAL_EXERCISE_DEFINITIONS[0].id,
          order: 0,
          prescribedSets: 3,
          prescribedReps: '8–10',
          restSeconds: 90,
        }),
      ],
      updatedAt: 1000,
    });
  }

  function renderEditor(opts: {
    routine: Routine;
    addExerciseDefinition?: (def: any) => Promise<ExerciseDefinition>;
    onSaveRoutine?: (r: Routine) => Promise<void> | void;
    onBack?: () => void;
  }) {
    const contextValue: any = {
      exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS,
      addExerciseDefinition: opts.addExerciseDefinition ?? vi.fn(),
      appState: makeTestAppState({}),
    };
    return act(async () => {
      root.render(
        <FitnessContext.Provider value={contextValue}>
          <ConfirmProvider>
            <WorkoutEditor
              routine={opts.routine}
              onSaveRoutine={opts.onSaveRoutine ?? vi.fn()}
              onOpenExerciseEditor={vi.fn()}
              onBack={opts.onBack ?? vi.fn()}
            />
          </ConfirmProvider>
        </FitnessContext.Provider>
      );
    });
  }

  async function openCustomCreatePanel() {
    await act(async () => {
      findButton(container, 'Add Exercise')?.click();
    });
    await act(async () => {
      findButton(container, '+ Create New Custom')?.click();
    });
  }

  it('prevents duplicate custom exercise creation on rapid clicks, shows loading state, and appends only after resolve', async () => {
    const deferred = createDeferred<ExerciseDefinition>();
    const addDefMock = vi.fn(() => deferred.promise);
    await renderEditor({ routine: makeBaseRoutine(), addExerciseDefinition: addDefMock });

    await openCustomCreatePanel();

    const nameInput = container.querySelector('input[placeholder="e.g. Dumbbell Hammer Curl"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, 'Incline Cable Fly');
    });

    const createBtn = findButton(container, 'Create & Add Exercise')!;
    expect(createBtn.disabled).toBe(false);

    // Fire two rapid clicks synchronously before promise settles
    await act(async () => {
      createBtn.click();
      createBtn.click();
    });

    expect(addDefMock).toHaveBeenCalledTimes(1);
    const pendingBtn = findButton(container, 'Creating...');
    expect(pendingBtn).toBeDefined();
    expect(pendingBtn?.disabled).toBe(true);
    // Assignment should NOT be appended before resolve
    expect(container.textContent).not.toContain('Unsaved Changes');

    // Resolve creation
    await act(async () => {
      deferred.resolve({
        ...INITIAL_EXERCISE_DEFINITIONS[0],
        id: 'custom-ex-1',
        name: 'Incline Cable Fly',
      });
      await deferred.promise;
    });

    expect(container.textContent).toContain('Unsaved Changes');
    expect(findButton(container, 'Create & Add Exercise')).toBeUndefined();
  });

  it('preserves form values, displays actionable error, and does not append assignment on creation failure', async () => {
    const addDefMock = vi.fn().mockRejectedValue(new Error('Storage quota exceeded while saving exercise.'));
    await renderEditor({ routine: makeBaseRoutine(), addExerciseDefinition: addDefMock });
    await openCustomCreatePanel();

    const nameInput = container.querySelector('input[placeholder="e.g. Dumbbell Hammer Curl"]') as HTMLInputElement;
    const setsInput = container.querySelector('input[type="number"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, 'Seal Row');
      setNativeInputValue(setsInput, '4');
    });

    await act(async () => {
      findButton(container, 'Create & Add Exercise')?.click();
    });

    expect(container.textContent).toContain('Storage quota exceeded while saving exercise.');
    expect(nameInput.value).toBe('Seal Row');
    expect(setsInput.value).toBe('4');
    expect(container.textContent).not.toContain('Unsaved Changes');
  });

  it('clamps out-of-range initial set counts to 1–30 and produces zero library records when cancelled', async () => {
    const addDefMock = vi.fn();
    await renderEditor({ routine: makeBaseRoutine(), addExerciseDefinition: addDefMock });
    await openCustomCreatePanel();

    const setsInput = container.querySelector('input[type="number"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(setsInput, '99');
    });
    expect(setsInput.value).toBe('30');

    await act(async () => {
      setNativeInputValue(setsInput, '0');
    });
    expect(setsInput.value).toBe('1');

    // Cancel before submit -> no orphan created
    const cancelBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Cancel'
    );
    await act(async () => {
      cancelBtn?.click();
    });
    expect(addDefMock).not.toHaveBeenCalled();
  });

  it('preserves draft on save failure, blocks concurrent saves, retries cleanly, and shows toast only on success', async () => {
    const firstSave = createDeferred<void>();
    const onSaveMock = vi
      .fn()
      .mockImplementationOnce(() => firstSave.promise)
      .mockResolvedValueOnce(undefined);

    await renderEditor({ routine: makeBaseRoutine(), onSaveRoutine: onSaveMock });

    // Dirty the routine by adding a duplicate library exercise
    await act(async () => {
      findButton(container, 'Add Exercise')?.click();
    });
    const libAddBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Add'
    );
    await act(async () => {
      libAddBtn?.click();
    });
    expect(container.textContent).toContain('Unsaved Changes');

    // Concurrent save clicks -> only 1 call
    const saveBtn = findButton(container, 'Save Routine')!;
    await act(async () => {
      saveBtn.click();
      saveBtn.click();
    });
    expect(onSaveMock).toHaveBeenCalledTimes(1);
    expect(showToastMock).not.toHaveBeenCalled();

    // Fail first save -> draft stays dirty, actionable error shown, no success toast
    await act(async () => {
      firstSave.reject(new Error('Network unavailable while saving routine.'));
      await firstSave.promise.catch(() => {});
    });

    expect(container.textContent).toContain('Network unavailable while saving routine.');
    expect(container.textContent).toContain('Unsaved Changes');
    expect(showToastMock).not.toHaveBeenCalled();

    // Retry save -> succeeds, error cleared, success toast emitted
    await act(async () => {
      findButton(container, 'Save Routine')?.click();
    });
    expect(onSaveMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain('Network unavailable while saving routine.');
    expect(showToastMock).toHaveBeenCalledWith(
      expect.objectContaining({ tone: 'success' })
    );
  });

  it('discarding after failed save resets draft cleanly and notifies if custom exercise remains in library', async () => {
    const addDefMock = vi.fn().mockResolvedValue({
      ...INITIAL_EXERCISE_DEFINITIONS[0],
      id: 'custom-retain-1',
      name: 'Retained Custom Lift',
    });
    const onSaveMock = vi.fn().mockRejectedValue(new Error('Save rejected'));

    await renderEditor({
      routine: makeBaseRoutine(),
      addExerciseDefinition: addDefMock,
      onSaveRoutine: onSaveMock,
    });

    await openCustomCreatePanel();
    const nameInput = container.querySelector('input[placeholder="e.g. Dumbbell Hammer Curl"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, 'Retained Custom Lift');
    });
    await act(async () => {
      findButton(container, 'Create & Add Exercise')?.click();
    });
    await act(async () => {
      findButton(container, 'Save Routine')?.click();
    });
    expect(container.textContent).toContain('Save rejected');

    await act(async () => {
      findButton(container, 'Discard')?.click();
    });

    expect(container.textContent).not.toContain('Unsaved Changes');
    expect(container.textContent).not.toContain('Save rejected');
    expect(showToastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tone: 'info',
        message: expect.stringContaining('1 newly created exercise remains in your Exercise Library'),
      })
    );
  });

  it('ignores stale custom exercise creation after discard without deleting the created library item', async () => {
    const deferred = createDeferred<ExerciseDefinition>();
    const addDefMock = vi.fn(() => deferred.promise);
    const routine = makeBaseRoutine();
    await renderEditor({ routine, addExerciseDefinition: addDefMock });

    await openCustomCreatePanel();
    const nameInput = container.querySelector('input[placeholder="e.g. Dumbbell Hammer Curl"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, 'Async Discard Lift');
    });
    await act(async () => {
      findButton(container, 'Create & Add Exercise')?.click();
    });
    expect(addDefMock).toHaveBeenCalledTimes(1);

    // Dirty the draft so Discard button is visible, then discard while creation is still pending
    const editBtn = container.querySelector('button[aria-label="Edit routine title"]') as HTMLButtonElement;
    await act(async () => {
      editBtn.click();
    });
    const titleInput = container.querySelector('input[placeholder="Routine Name"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(titleInput, 'Renamed While Pending');
    });
    await act(async () => {
      findButton(container, 'Discard')?.click();
    });

    // Now resolve the earlier deferred creation -> must NOT append to the discarded routine draft
    await act(async () => {
      deferred.resolve({
        ...INITIAL_EXERCISE_DEFINITIONS[0],
        id: 'custom-after-discard',
        name: 'Async Discard Lift',
      });
      await deferred.promise;
    });

    expect(container.textContent).not.toContain('Unsaved Changes');
    expect(container.textContent).not.toContain('Async Discard Lift');
  });

  it('ignores stale custom exercise creation after switching routines (including A -> B -> A)', async () => {
    const deferred = createDeferred<ExerciseDefinition>();
    const addDefMock = vi.fn(() => deferred.promise);
    const routineA = makeBaseRoutine();
    const routineB = makeTestRoutine({
      id: 'r-other',
      name: 'Lower Routine B',
      type: 'lower',
      exerciseAssignments: [
        makeTestRoutineExercise({
          id: 'assign-b1',
          exerciseDefinitionId: INITIAL_EXERCISE_DEFINITIONS[1].id,
          order: 0,
          prescribedSets: 3,
        }),
      ],
      updatedAt: 2000,
    });

    await renderEditor({ routine: routineA, addExerciseDefinition: addDefMock });
    await openCustomCreatePanel();
    const nameInput = container.querySelector('input[placeholder="e.g. Dumbbell Hammer Curl"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, 'Routine A Only Lift');
    });
    await act(async () => {
      findButton(container, 'Create & Add Exercise')?.click();
    });

    // Switch to routine B while creation is pending
    await renderEditor({ routine: routineB, addExerciseDefinition: addDefMock });
    await act(async () => {
      deferred.resolve({
        ...INITIAL_EXERCISE_DEFINITIONS[0],
        id: 'custom-for-a',
        name: 'Routine A Only Lift',
      });
      await deferred.promise;
    });

    expect(container.textContent).toContain('Lower Routine B');
    expect(container.textContent).not.toContain('Unsaved Changes');
    expect(container.textContent).not.toContain('Routine A Only Lift');

    // Also test A -> B -> A invalidation with a second pending creation
    const deferred2 = createDeferred<ExerciseDefinition>();
    addDefMock.mockImplementationOnce(() => deferred2.promise);
    await renderEditor({ routine: routineA, addExerciseDefinition: addDefMock });
    await openCustomCreatePanel();
    const nameInput2 = container.querySelector('input[placeholder="e.g. Dumbbell Hammer Curl"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput2, 'Generation Token Lift');
    });
    await act(async () => {
      findButton(container, 'Create & Add Exercise')?.click();
    });
    await renderEditor({ routine: routineB, addExerciseDefinition: addDefMock });
    await renderEditor({ routine: routineA, addExerciseDefinition: addDefMock });
    await act(async () => {
      deferred2.resolve({
        ...INITIAL_EXERCISE_DEFINITIONS[0],
        id: 'custom-gen-stale',
        name: 'Generation Token Lift',
      });
      await deferred2.promise;
    });
    expect(container.textContent).not.toContain('Unsaved Changes');
    expect(container.textContent).not.toContain('Generation Token Lift');
  });

  it('ignores deferred custom exercise creation resolution after unmount without throwing', async () => {
    const deferred = createDeferred<ExerciseDefinition>();
    const addDefMock = vi.fn(() => deferred.promise);
    await renderEditor({ routine: makeBaseRoutine(), addExerciseDefinition: addDefMock });
    await openCustomCreatePanel();
    const nameInput = container.querySelector('input[placeholder="e.g. Dumbbell Hammer Curl"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, 'Unmounted Lift');
    });
    await act(async () => {
      findButton(container, 'Create & Add Exercise')?.click();
    });

    await act(async () => {
      root.unmount();
    });

    await expect(
      act(async () => {
        deferred.resolve({
          ...INITIAL_EXERCISE_DEFINITIONS[0],
          id: 'custom-unmounted',
          name: 'Unmounted Lift',
        });
        await deferred.promise;
      })
    ).resolves.not.toThrow();

    // Re-create root so afterEach unmount stays clean
    root = createRoot(container);
  });

  it('blocks Discard, Back, and repeated Save clicks while routine save is pending and preserves tracking on failure', async () => {
    const deferredSave = createDeferred<void>();
    const onSaveMock = vi
      .fn()
      .mockImplementationOnce(() => deferredSave.promise)
      .mockResolvedValueOnce(undefined);
    const onBackMock = vi.fn();
    const addDefMock = vi.fn().mockResolvedValue({
      ...INITIAL_EXERCISE_DEFINITIONS[0],
      id: 'custom-pending-save',
      name: 'Pending Save Lift',
    });

    await renderEditor({
      routine: makeBaseRoutine(),
      addExerciseDefinition: addDefMock,
      onSaveRoutine: onSaveMock,
      onBack: onBackMock,
    });

    await openCustomCreatePanel();
    const nameInput = container.querySelector('input[placeholder="e.g. Dumbbell Hammer Curl"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, 'Pending Save Lift');
    });
    await act(async () => {
      findButton(container, 'Create & Add Exercise')?.click();
    });
    expect(container.textContent).toContain('Unsaved Changes');

    // Start save -> Save, Discard, and Back must all be disabled/blocked
    const saveBtn = findButton(container, 'Save Routine')!;
    await act(async () => {
      saveBtn.click();
      saveBtn.click();
    });

    const backBtn = findButton(container, 'Back')!;
    const discardBtn = findButton(container, 'Discard')!;
    expect(backBtn.disabled).toBe(true);
    expect(discardBtn.disabled).toBe(true);
    expect(onSaveMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      backBtn.click();
      discardBtn.click();
    });
    expect(onBackMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Unsaved Changes');

    // Reject first save -> buttons re-enable, draft & created exercise tracking preserved
    await act(async () => {
      deferredSave.reject(new Error('Temporary save failure'));
      await deferredSave.promise.catch(() => {});
    });
    expect(container.textContent).toContain('Temporary save failure');
    expect(findButton(container, 'Back')?.disabled).toBe(false);
    expect(findButton(container, 'Discard')?.disabled).toBe(false);

    // Retry save -> confirmed success clears tracking so later discard does NOT report retained exercise
    await act(async () => {
      findButton(container, 'Save Routine')?.click();
    });
    expect(onSaveMock).toHaveBeenCalledTimes(2);
    expect(showToastMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'success' }));

    showToastMock.mockClear();
    await act(async () => {
      const editBtn = container.querySelector('button[aria-label="Edit routine title"]') as HTMLButtonElement | null;
      editBtn?.click();
    });
    const titleInput = container.querySelector('input[placeholder="Routine Name"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(titleInput, 'Post-Save Edit');
    });
    await act(async () => {
      findButton(container, 'Discard')?.click();
    });
    expect(showToastMock).not.toHaveBeenCalled();
  });
});

describe('stripOrphanSupersetGroupIds & ExerciseEditor canonical set bounds', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    showToastMock.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('strips only single-member supersetGroupIds without altering multi-member groups or element order', () => {
    const cleaned = stripOrphanSupersetGroupIds([
      { id: '1', supersetGroupId: 'solo' },
      { id: '2', supersetGroupId: 'pair' },
      { id: '3', supersetGroupId: 'pair' },
      { id: '4' },
    ]);
    expect(cleaned.map((x) => x.id)).toEqual(['1', '2', '3', '4']);
    expect('supersetGroupId' in cleaned[0]).toBe(false);
    expect(cleaned[1].supersetGroupId).toBe('pair');
    expect(cleaned[2].supersetGroupId).toBe('pair');
    expect('supersetGroupId' in cleaned[3]).toBe(false);
  });

  it('clamps ExerciseEditor sets to 1–30, resizes custom setPrescriptions on save, and displays save failure errors', async () => {
    const def = INITIAL_EXERCISE_DEFINITIONS[0];
    const assignment = makeTestRoutineExercise({
      id: 'assign-ex-editor',
      exerciseDefinitionId: def.id,
      prescribedSets: 35,
      prescribedReps: '8',
      restSeconds: 90,
      setPrescriptions: Array.from({ length: 35 }, (_, i) => ({
        id: `sp-${i}`,
        order: i * 2,
        type: 'working' as const,
        targetReps: '8',
      })),
    });
    const routine = makeTestRoutine({
      id: 'r-ex-editor',
      name: 'Strength A',
      exerciseAssignments: [assignment],
    });
    const onSaveAssignment = vi
      .fn()
      .mockRejectedValueOnce(new Error('Disk quota full'))
      .mockResolvedValueOnce(undefined);

    act(() => {
      root.render(
        <ConfirmProvider>
          <ExerciseEditor
            definition={def}
            assignment={assignment}
            routine={routine}
            allDefinitions={INITIAL_EXERCISE_DEFINITIONS}
            routines={[routine]}
            onSaveAssignment={onSaveAssignment}
            onCancel={vi.fn()}
          />
        </ConfirmProvider>
      );
    });

    const incBtn = container.querySelector('button[aria-label="Increase sets"]') as HTMLButtonElement;
    const decBtn = container.querySelector('button[aria-label="Decrease sets"]') as HTMLButtonElement;
    expect(incBtn.disabled).toBe(true);
    expect(decBtn.disabled).toBe(false);

    // Decrease 30 -> 29 and attempt save (first save fails)
    act(() => {
      decBtn.click();
    });
    expect(incBtn.disabled).toBe(false);

    await act(async () => {
      findButton(container, 'Save Changes')?.click();
    });
    expect(onSaveAssignment).toHaveBeenCalledTimes(1);
    const firstPayload = onSaveAssignment.mock.calls[0][0];
    expect(firstPayload.prescribedSets).toBe(29);
    expect(firstPayload.setPrescriptions).toHaveLength(29);
    expect(firstPayload.setPrescriptions.map((p: { order: number }) => p.order)).toEqual(
      Array.from({ length: 29 }, (_, i) => i)
    );
    expect(container.textContent).toContain('Disk quota full');
    expect(showToastMock).not.toHaveBeenCalled();

    // Retry save -> succeeds and shows success toast
    await act(async () => {
      findButton(container, 'Save Changes')?.click();
    });
    expect(onSaveAssignment).toHaveBeenCalledTimes(2);
    expect(showToastMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'success' }));
  });
});

