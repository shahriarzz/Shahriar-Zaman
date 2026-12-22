// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DistanceUnit, SessionLog, UnitSystem } from '../types/fitness';
import {
  ResolvedExerciseMeta,
  resolveHistoricalTrackingMode,
} from '../utils/exerciseResolver';
import { AddLogResult } from '../hooks/useFitnessLogs';
import { haptics } from '../utils/haptics';
import {
  formatStoredDistanceMetersForInput,
  parseDistanceInputToCanonicalMeters,
} from '../utils/unitConversion';
import { HistorySessionEditForm } from '../components/history/HistorySessionEditForm';
import { HistorySessionDetail } from '../components/history/HistorySessionDetail';
import {
  getHistorySetExtremeFlags,
  useHistorySessionEditor,
} from '../components/history/useHistorySessionEditor';
import { makeTestSessionLog } from './testFixtures';

vi.mock('../utils/haptics', () => ({
  haptics: {
    success: vi.fn(),
    warning: vi.fn(),
    light: vi.fn(),
    medium: vi.fn(),
    selection: vi.fn(),
  },
}));

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeMeta(overrides: Partial<ResolvedExerciseMeta> & { id: string; name: string }): ResolvedExerciseMeta {
  return {
    target: 'Chest',
    category: 'Chest',
    primaryMuscles: ['chest'],
    secondaryMuscles: [],
    tags: [],
    equipment: 'Barbell',
    equipmentCategories: ['barbell'],
    aliases: [],
    instructions: '',
    loadMode: 'external',
    resolvedLoadMode: 'external',
    trackingMode: 'weight_reps',
    resolvedMovementPattern: 'horizontal_push',
    ...overrides,
  };
}

interface HarnessProps {
  initialSession: SessionLog;
  addLog: (logId: string, log: SessionLog) => Promise<AddLogResult>;
  confirm?: (opts: { title: string; message: string; isDanger?: boolean }) => Promise<boolean>;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  unitSystem?: UnitSystem;
  distanceUnit?: DistanceUnit;
  onCloudSyncWarning?: (msg: string) => void;
  onEditorRef?: (api: ReturnType<typeof useHistorySessionEditor>) => void;
}

const EditorHarness: React.FC<HarnessProps> = ({
  initialSession,
  addLog,
  confirm = vi.fn().mockResolvedValue(true),
  exerciseMetaById,
  unitSystem = 'metric',
  distanceUnit = 'km',
  onCloudSyncWarning,
  onEditorRef,
}) => {
  const editor = useHistorySessionEditor({
    addLog,
    confirm,
    exerciseMetaById,
    unitSystem: unitSystem as UnitSystem,
    distanceUnit: distanceUnit as DistanceUnit,
    onCloudSyncWarning,
  });

  React.useEffect(() => {
    onEditorRef?.(editor);
  });

  if (!editor.editSessionState) {
    return (
      <button
        type="button"
        data-testid="start-edit"
        onClick={() => editor.startEdit(initialSession)}
      >
        Start Edit
      </button>
    );
  }

  return (
    <HistorySessionEditForm
      editSessionState={editor.editSessionState}
      editWeightInputs={editor.editWeightInputs}
      editDurationInputs={editor.editDurationInputs}
      editDistanceInputs={editor.editDistanceInputs}
      editVerified={editor.editVerified}
      editVerifyCheckboxId={editor.editVerifyCheckboxId}
      saveError={editor.saveError}
      isSaving={editor.isSaving}
      exerciseMetaById={exerciseMetaById}
      unitSystem={unitSystem}
      distanceUnit={distanceUnit}
      unitLabel={unitSystem === 'imperial' ? 'lbs' : 'kg'}
      onDurationChange={editor.handleDurationChange}
      onFieldChange={editor.handleFieldChange}
      onAddSet={editor.handleAddSet}
      onRemoveSet={editor.handleRemoveSet}
      onVerificationChange={editor.handleVerificationChange}
      onSaveEdit={() => {
        void editor.handleSaveEdit();
      }}
      onDiscard={editor.handleDiscardEdit}
    />
  );
};

describe('History Session Editor — Phases 1, 2 & 3', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
  });

  describe('Phase 1 — Safe Persistence Lifecycle', () => {
    const baseSession = makeTestSessionLog({
      id: 'log_p1',
      routineId: 'rt_1',
      date: '2026-12-20',
      complete: true,
      sets: {
        ex_bench: [{ id: 's1', weight: '80', reps: '8', done: true }],
      },
      exerciseSnapshots: {
        ex_bench: {
          routineExerciseId: 'ex_bench',
          exerciseDefinitionId: 'bench',
          name: 'Bench Press',
          primaryMuscles: ['chest'],
          secondaryMuscles: [],
          equipment: ['barbell'],
          loadMode: 'external',
          trackingMode: 'weight_reps',
        },
      },
    });
    const metaMap = new Map([['bench', makeMeta({ id: 'bench', name: 'Bench Press' })]]);

    it('keeps editor open, preserves draft & verification, suppresses success haptics, shows error, and allows retry when localPersisted is false', async () => {
      const addLog = vi
        .fn()
        .mockResolvedValueOnce({
          success: false,
          localPersisted: false,
          cloudPersisted: false,
          cloudAttempted: true,
          error: 'QuotaExceededError: local snapshot full',
        })
        .mockResolvedValueOnce({
          success: true,
          localPersisted: true,
          cloudPersisted: true,
          cloudAttempted: true,
        });

      root = createRoot(container);
      act(() => {
        root!.render(<EditorHarness initialSession={baseSession} addLog={addLog} exerciseMetaById={metaMap} />);
      });

      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());

      const weightInput = container.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
      act(() => setNativeInputValue(weightInput, '87.5'));

      const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
      act(() => checkbox.click());

      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;

      await act(async () => {
        confirmBtn.click();
      });

      // Failed local save: editor stays open, draft & verification retained, no success haptics, error shown
      expect(haptics.success).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="history-edit-save-error"]')?.textContent).toContain(
        'QuotaExceededError: local snapshot full'
      );
      expect((container.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement).value).toBe('87.5');
      expect((container.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);

      // Retry succeeds
      await act(async () => {
        confirmBtn.click();
      });
      expect(addLog).toHaveBeenCalledTimes(2);
      expect(haptics.success).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[data-testid="start-edit"]')).toBeTruthy();
    });

    it('keeps editor open and shows error when addLog throws', async () => {
      const addLog = vi.fn().mockRejectedValue(new Error('Disk write failure'));

      root = createRoot(container);
      act(() => {
        root!.render(<EditorHarness initialSession={baseSession} addLog={addLog} exerciseMetaById={metaMap} />);
      });

      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());
      act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());

      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;

      await act(async () => {
        confirmBtn.click();
      });

      expect(haptics.success).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="history-edit-save-error"]')?.textContent).toContain(
        'Disk write failure'
      );
      expect((container.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
    });

    it('closes editor and surfaces independent cloud warning when localPersisted is true but cloudPersisted is false', async () => {
      const onCloudSyncWarning = vi.fn();
      const addLog = vi.fn().mockResolvedValue({
        success: true,
        localPersisted: true,
        cloudPersisted: false,
        cloudAttempted: true,
      });

      root = createRoot(container);
      act(() => {
        root!.render(
          <EditorHarness
            initialSession={baseSession}
            addLog={addLog}
            exerciseMetaById={metaMap}
            onCloudSyncWarning={onCloudSyncWarning}
          />
        );
      });

      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());
      act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());

      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;

      await act(async () => {
        confirmBtn.click();
      });

      expect(haptics.success).toHaveBeenCalledTimes(1);
      expect(onCloudSyncWarning).toHaveBeenCalledWith('Saved locally, but cloud sync failed.');
      expect(container.querySelector('[data-testid="start-edit"]')).toBeTruthy();
    });

    it('fires haptics.success strictly after addLog resolves with success and localPersisted', async () => {
      const order: string[] = [];
      vi.mocked(haptics.success).mockImplementation(async () => {
        order.push('haptics.success');
      });

      let resolveAddLog!: (v: AddLogResult) => void;
      const addLog = vi.fn().mockImplementation(
        () =>
          new Promise<AddLogResult>((resolve) => {
            order.push('addLog.start');
            resolveAddLog = resolve;
          })
      );

      root = createRoot(container);
      act(() => {
        root!.render(<EditorHarness initialSession={baseSession} addLog={addLog} exerciseMetaById={metaMap} />);
      });

      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());
      act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());

      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;

      act(() => {
        confirmBtn.click();
      });

      expect(order).toEqual(['addLog.start']);
      expect(haptics.success).not.toHaveBeenCalled();

      await act(async () => {
        order.push('addLog.resolve');
        resolveAddLog({
          success: true,
          localPersisted: true,
          cloudPersisted: true,
          cloudAttempted: true,
        });
      });

      expect(order).toEqual(['addLog.start', 'addLog.resolve', 'haptics.success']);
      expect(container.querySelector('[data-testid="start-edit"]')).toBeTruthy();
    });
  });

  describe('Phase 2 — Tracking-Mode Awareness & Historical Precedence', () => {
    it('resolves trackingMode strictly from snapshot -> legacy meta fallback -> unknown', () => {
      // Snapshot takes precedence over changed live definition
      expect(
        resolveHistoricalTrackingMode(
          { trackingMode: 'duration' },
          { trackingMode: 'weight_reps', isUnknown: false }
        )
      ).toBe('duration');

      // Legacy snapshot lacking trackingMode falls back to canonical meta
      expect(
        resolveHistoricalTrackingMode(
          {},
          { trackingMode: 'reps_only', isUnknown: false }
        )
      ).toBe('reps_only');

      // Incomplete snapshot stays unknown even when live meta exists
      expect(
        resolveHistoricalTrackingMode(
          { metadataIncomplete: true, trackingMode: 'weight_reps' },
          { trackingMode: 'weight_reps', isUnknown: false }
        )
      ).toBe('unknown');

      // Explicitly invalid snapshot trackingMode stays unknown
      expect(
        resolveHistoricalTrackingMode(
          { trackingMode: 'invalid_mode' as unknown as 'weight_reps' },
          { trackingMode: 'weight_reps', isUnknown: false }
        )
      ).toBe('unknown');

      // No snapshot and unknown meta stays unknown
      expect(
        resolveHistoricalTrackingMode(undefined, { trackingMode: 'weight_reps', isUnknown: true })
      ).toBe('unknown');
    });

    it('renders weight_reps in imperial while saving canonical kg and preserving unrelated set metadata', async () => {
      const addLog = vi.fn().mockResolvedValue({
        success: true,
        localPersisted: true,
        cloudPersisted: false,
        cloudAttempted: false,
      });
      const session = makeTestSessionLog({
        id: 'log_wr',
        routineId: 'rt_1',
        date: '2026-12-20',
        complete: true,
        sets: {
          ex_1: [
            {
              id: 's_wr',
              weight: '100',
              reps: '5',
              done: true,
              setType: 'drop',
              rpe: 8.5,
              rir: 1.5,
              tempo: '3-1-1-0',
              note: 'clean rep',
            },
          ],
        },
        exerciseSnapshots: {
          ex_1: {
            routineExerciseId: 'ex_1',
            exerciseDefinitionId: 'squat',
            name: 'Back Squat',
            primaryMuscles: ['quads'],
            secondaryMuscles: [],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
        },
      });
      const metaMap = new Map([['squat', makeMeta({ id: 'squat', name: 'Back Squat' })]]);

      root = createRoot(container);
      act(() => {
        root!.render(
          <EditorHarness
            initialSession={session}
            addLog={addLog}
            exerciseMetaById={metaMap}
            unitSystem="imperial"
          />
        );
      });

      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());

      const weightInput = container.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
      expect(weightInput.value).toBe('220.5'); // 100 kg displayed in lbs

      act(() => setNativeInputValue(weightInput, '225'));
      act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());

      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;
      await act(async () => {
        confirmBtn.click();
      });

      const savedLog = addLog.mock.calls[0][1] as SessionLog;
      const savedSet = savedLog.sets.ex_1[0];
      expect(Number(savedSet.weight)).toBeCloseTo(102.0583, 3); // canonical kg
      expect(savedSet.id).toBe('s_wr');
      expect(savedSet.done).toBe(true);
      expect(savedSet.setType).toBe('drop');
      expect(savedSet.rpe).toBe(8.5);
      expect(savedSet.rir).toBe(1.5);
      expect(savedSet.tempo).toBe('3-1-1-0');
      expect(savedSet.note).toBe('clean rep');
    });

    it('renders reps_only without weight input and ignores legacy weight during extreme checks', async () => {
      const addLog = vi.fn().mockResolvedValue({
        success: true,
        localPersisted: true,
        cloudPersisted: false,
        cloudAttempted: false,
      });
      const session = makeTestSessionLog({
        id: 'log_ro',
        routineId: 'rt_1',
        date: '2026-12-20',
        complete: true,
        sets: {
          ex_pu: [{ id: 's_ro', weight: '600', reps: '12', done: true, rpe: 9 }],
        },
        exerciseSnapshots: {
          ex_pu: {
            routineExerciseId: 'ex_pu',
            exerciseDefinitionId: 'pullup',
            name: 'Pull-up',
            primaryMuscles: ['lats'],
            secondaryMuscles: [],
            equipment: ['bodyweight'],
            loadMode: 'bodyweight',
            trackingMode: 'reps_only',
          },
        },
      });
      const metaMap = new Map([
        ['pullup', makeMeta({ id: 'pullup', name: 'Pull-up', trackingMode: 'reps_only', loadMode: 'bodyweight' })],
      ]);

      expect(getHistorySetExtremeFlags(session.sets.ex_pu[0], 'reps_only').isAnyExtreme).toBe(false);

      root = createRoot(container);
      act(() => {
        root!.render(<EditorHarness initialSession={session} addLog={addLog} exerciseMetaById={metaMap} />);
      });

      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());

      expect(container.querySelector('input[aria-label="Set 1 weight"]')).toBeNull();
      const repsInput = container.querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
      expect(repsInput.value).toBe('12');

      act(() => setNativeInputValue(repsInput, '15'));
      act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());

      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;
      await act(async () => {
        confirmBtn.click();
      });

      const savedSet = (addLog.mock.calls[0][1] as SessionLog).sets.ex_pu[0];
      expect(savedSet.reps).toBe('15');
      expect(savedSet.rpe).toBe(9);
      expect(savedSet.weight).toBe('600'); // unrelated existing field preserved
    });

    it('renders duration mode, preserves snapshot over changed live definition, and saves durationSeconds', async () => {
      const addLog = vi.fn().mockResolvedValue({
        success: true,
        localPersisted: true,
        cloudPersisted: false,
        cloudAttempted: false,
      });
      const session = makeTestSessionLog({
        id: 'log_dur',
        routineId: 'rt_1',
        date: '2026-12-20',
        complete: true,
        sets: {
          ex_plank: [
            { id: 's_d1', weight: '', reps: '', durationSeconds: 90, done: true, setType: 'working', rir: 2 },
          ],
        },
        exerciseSnapshots: {
          ex_plank: {
            routineExerciseId: 'ex_plank',
            exerciseDefinitionId: 'plank',
            name: 'Plank Hold',
            primaryMuscles: ['core'],
            secondaryMuscles: [],
            equipment: ['bodyweight'],
            loadMode: 'bodyweight',
            trackingMode: 'duration',
          },
        },
      });
      // Live definition was later changed to weight_reps — snapshot MUST win
      const metaMap = new Map([
        ['plank', makeMeta({ id: 'plank', name: 'Plank Hold', trackingMode: 'weight_reps' })],
      ]);

      root = createRoot(container);
      act(() => {
        root!.render(<EditorHarness initialSession={session} addLog={addLog} exerciseMetaById={metaMap} />);
      });

      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());

      expect(container.querySelector('input[aria-label="Set 1 weight"]')).toBeNull();
      const durInput = container.querySelector('input[aria-label="Set 1 duration"]') as HTMLInputElement;
      expect(durInput.value).toBe('90');

      act(() => setNativeInputValue(durInput, '125'));
      act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());

      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;
      await act(async () => {
        confirmBtn.click();
      });

      const savedSet = (addLog.mock.calls[0][1] as SessionLog).sets.ex_plank[0];
      expect(savedSet.durationSeconds).toBe(125);
      expect(savedSet.id).toBe('s_d1');
      expect(savedSet.done).toBe(true);
      expect(savedSet.rir).toBe(2);
    });

    it('renders distance mode in preferred distanceUnit (mi) and saves canonical meters without mutating display-only value', async () => {
      const addLog = vi.fn().mockResolvedValue({
        success: true,
        localPersisted: true,
        cloudPersisted: false,
        cloudAttempted: false,
      });
      const initialMeters = 5000;
      const session = makeTestSessionLog({
        id: 'log_dist',
        routineId: 'rt_1',
        date: '2026-12-20',
        complete: true,
        sets: {
          ex_run: [
            { id: 's_dist1', weight: '', reps: '', distanceMeters: initialMeters, done: true },
          ],
        },
        exerciseSnapshots: {
          ex_run: {
            routineExerciseId: 'ex_run',
            exerciseDefinitionId: 'run',
            name: 'Treadmill Run',
            primaryMuscles: ['quads'],
            secondaryMuscles: [],
            equipment: ['cardio_machine'],
            loadMode: 'external',
            trackingMode: 'distance',
          },
        },
      });
      const metaMap = new Map([
        ['run', makeMeta({ id: 'run', name: 'Treadmill Run', trackingMode: 'distance' })],
      ]);

      expect(formatStoredDistanceMetersForInput(1609.344, 'mi')).toBe('1');
      expect(parseDistanceInputToCanonicalMeters('1', 'mi')).toBeCloseTo(1609.34, 2);

      root = createRoot(container);
      act(() => {
        root!.render(
          <EditorHarness
            initialSession={session}
            addLog={addLog}
            exerciseMetaById={metaMap}
            distanceUnit="mi"
          />
        );
      });

      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());

      const distInput = container.querySelector('input[aria-label="Set 1 distance"]') as HTMLInputElement;
      expect(distInput.value).toBe('3.107'); // 5000m in mi
      // Confirming without editing must keep original canonical 5000 meters intact
      expect(session.sets.ex_run[0].distanceMeters).toBe(5000);

      act(() => setNativeInputValue(distInput, '2'));
      act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());

      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;
      await act(async () => {
        confirmBtn.click();
      });

      const savedSet = (addLog.mock.calls[0][1] as SessionLog).sets.ex_run[0];
      expect(savedSet.distanceMeters).toBeCloseTo(3218.69, 2);
      expect(session.sets.ex_run[0].distanceMeters).toBe(5000); // source session untouched
    });

    it('falls back to canonical metadata for legacy snapshot without trackingMode and keeps incomplete snapshot unknown', () => {
      const addLog = vi.fn().mockResolvedValue({
        success: true,
        localPersisted: true,
        cloudPersisted: false,
        cloudAttempted: false,
      });
      const legacySession = makeTestSessionLog({
        id: 'log_legacy',
        routineId: 'rt_1',
        date: '2026-12-20',
        complete: true,
        sets: {
          ex_legacy: [{ id: 's_l1', weight: '', reps: '15', done: true }],
          ex_inc: [{ id: 's_i1', weight: '20', reps: '10', durationSeconds: 45, done: true }],
        },
        exerciseSnapshots: {
          ex_legacy: {
            routineExerciseId: 'ex_legacy',
            exerciseDefinitionId: 'pushup',
            name: 'Push-up',
            primaryMuscles: ['chest'],
            secondaryMuscles: [],
            equipment: ['bodyweight'],
          },
          ex_inc: {
            routineExerciseId: 'ex_inc',
            exerciseDefinitionId: 'mystery',
            name: 'Legacy Mystery',
            primaryMuscles: [],
            secondaryMuscles: [],
            equipment: [],
            metadataIncomplete: true,
          },
        },
      });
      const metaMap = new Map([
        ['pushup', makeMeta({ id: 'pushup', name: 'Push-up', trackingMode: 'reps_only' })],
        ['mystery', makeMeta({ id: 'mystery', name: 'Legacy Mystery', trackingMode: 'weight_reps' })],
      ]);

      root = createRoot(container);
      act(() => {
        root!.render(<EditorHarness initialSession={legacySession} addLog={addLog} exerciseMetaById={metaMap} />);
      });
      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());

      expect(container.textContent).toContain('Unknown tracking mode');
      // Incomplete snapshot preserves duration field for editing
      expect((container.querySelector('input[aria-label="Set 1 duration"]') as HTMLInputElement).value).toBe('45');
    });

    it('preserves substitution label, assignment ID mapping, and handles add/remove set re-indexing cleanly', async () => {
      const addLog = vi.fn().mockResolvedValue({
        success: true,
        localPersisted: true,
        cloudPersisted: false,
        cloudAttempted: false,
      });
      const session = makeTestSessionLog({
        id: 'log_sub',
        routineId: 'rt_1',
        date: '2026-12-20',
        complete: true,
        sets: {
          assign_slot_1: [
            { id: 's_a', weight: '60', reps: '10', done: true },
            { id: 's_b', weight: '70', reps: '8', done: true },
          ],
        },
        exerciseSnapshots: {
          assign_slot_1: {
            routineExerciseId: 'assign_slot_1',
            exerciseDefinitionId: 'db_press',
            plannedExerciseDefinitionId: 'bb_bench',
            isSubstitution: true,
            name: 'DB Bench Press',
            primaryMuscles: ['chest'],
            secondaryMuscles: [],
            equipment: ['dumbbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
        },
      });
      const metaMap = new Map([
        ['bb_bench', makeMeta({ id: 'bb_bench', name: 'Barbell Bench Press' })],
        ['db_press', makeMeta({ id: 'db_press', name: 'DB Bench Press' })],
      ]);

      root = createRoot(container);
      act(() => {
        root!.render(<EditorHarness initialSession={session} addLog={addLog} exerciseMetaById={metaMap} />);
      });
      act(() => (container.querySelector('[data-testid="start-edit"]') as HTMLButtonElement).click());

      expect(container.textContent).toContain('Swapped from Barbell Bench Press');

      // Remove first set and verify second set's weight input shifts cleanly to index 0
      const removeButtons = container.querySelectorAll('button[aria-label="Remove set"]');
      act(() => (removeButtons[0] as HTMLButtonElement).click());
      expect((container.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement).value).toBe('70');

      // Add a new set and save
      const addSetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Add Set')
      ) as HTMLButtonElement;
      act(() => addSetBtn.click());
      expect(container.querySelectorAll('input[aria-label^="Set "][aria-label$="weight"]').length).toBe(2);

      act(() => (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
      const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;
      await act(async () => {
        confirmBtn.click();
      });

      const saved = addLog.mock.calls[0][1] as SessionLog;
      expect(saved.sets.assign_slot_1).toHaveLength(2);
      expect(saved.sets.assign_slot_1[0].id).toBe('s_b');
      expect(saved.exerciseSnapshots.assign_slot_1.plannedExerciseDefinitionId).toBe('bb_bench');
      expect(saved.exerciseSnapshots.assign_slot_1.isSubstitution).toBe(true);
    });

    it('HistorySessionDetail renders resolved substitution name and duration/distance best set badge', () => {
      const session = makeTestSessionLog({
        id: 'log_det',
        routineId: 'rt_1',
        date: '2026-12-20',
        complete: true,
        sets: {
          slot_dur: [{ id: 'sd', weight: '', reps: '', durationSeconds: 95, done: true }],
        },
        exerciseSnapshots: {
          slot_dur: {
            routineExerciseId: 'slot_dur',
            exerciseDefinitionId: 'dead_hang',
            plannedExerciseDefinitionId: 'plank',
            isSubstitution: true,
            name: 'Dead Hang',
            primaryMuscles: ['forearms'],
            secondaryMuscles: [],
            equipment: ['bodyweight'],
            loadMode: 'bodyweight',
            trackingMode: 'duration',
          },
        },
      });
      const metaMap = new Map([
        ['plank', makeMeta({ id: 'plank', name: 'Plank', trackingMode: 'duration' })],
        ['dead_hang', makeMeta({ id: 'dead_hang', name: 'Dead Hang', trackingMode: 'duration' })],
      ]);

      root = createRoot(container);
      act(() => {
        root!.render(
          <HistorySessionDetail
            session={session}
            sessionIndex={0}
            sessionComplete={true}
            routineType="core"
            sessionPRs={[]}
            selectedExKey={null}
            exerciseMetaById={metaMap}
            exerciseIndex={new Map()}
            unitSystem="metric"
            distanceUnit="km"
            shouldReduceMotion={true}
            onSelectExKey={vi.fn()}
            onOpenExerciseFromSession={vi.fn()}
          />
        );
      });

      expect(container.textContent).toContain('Swapped from Plank');
      expect(container.textContent).toContain('1m 35s');
    });
  });
});
