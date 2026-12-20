// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WorkoutEditor } from '../components/manage/WorkoutEditor';
import {
  clampAssignmentSetCount,
  getSupersetLabels,
  normalizeAssignments,
  validateNewAssignmentSetCount,
  validateRoutineDraft,
} from '../components/manage/workoutEditorHelpers';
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
});
