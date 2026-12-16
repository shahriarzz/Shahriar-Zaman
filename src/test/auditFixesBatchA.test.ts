// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, beforeEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  INITIAL_EXERCISE_DEFINITIONS,
  INITIAL_ROUTINES,
  createInitialProgram,
} from '../types/initialData';
import { Routine, TrainingProgram } from '../types/fitness';
import { makeTestAppState, makeTestProgram, makeTestRoutine, makeTestRoutineExercise } from './testFixtures';

const mockBatchOps: Array<{ kind: 'set' | 'delete'; path: string; data?: any }>[] = [];
let activeBatchOps: Array<{ kind: 'set' | 'delete'; path: string; data?: any }> = [];

const {
  mockGetRedirectResult,
  mockOnAuthStateChanged,
  mockSignInWithGoogle,
  mockDeleteDoc,
  mockSetDoc,
} = vi.hoisted(() => ({
  mockGetRedirectResult: vi.fn().mockRejectedValue(new Error('OAuth redirect session expired')),
  mockOnAuthStateChanged: vi.fn((_auth: any, cb: (user: any) => void) => {
    cb(null);
    return () => {};
  }),
  mockSignInWithGoogle: vi.fn().mockRejectedValue(
    Object.assign(
      new Error('Google Sign-In inside the Android WebView requires a native OAuth plugin not bundled in this release.'),
      { code: 'auth/operation-not-supported-in-this-environment' }
    )
  ),
  mockDeleteDoc: vi.fn().mockResolvedValue(undefined),
  mockSetDoc: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
  },
}));

vi.mock('../lib/firebase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/firebase')>();
  return {
    ...actual,
    db: {},
    auth: { currentUser: null },
    doc: (first: any, ...segments: string[]) => ({
      path: typeof first?.path === 'string'
        ? [first.path, ...segments].join('/')
        : segments.join('/'),
    }),
    collection: (_db: any, ...segments: string[]) => ({ path: segments.join('/') }),
    setDoc: mockSetDoc,
    deleteDoc: mockDeleteDoc,
    getDoc: vi.fn(),
    getDocs: vi.fn(),
    onSnapshot: vi.fn(() => () => {}),
    getRedirectResult: mockGetRedirectResult,
    onAuthStateChanged: mockOnAuthStateChanged,
    signInWithGoogle: mockSignInWithGoogle,
    writeBatch: () => {
      const ops: Array<{ kind: 'set' | 'delete'; path: string; data?: any }> = [];
      return {
        set: (ref: any, data: any) => ops.push({ kind: 'set', path: ref.path, data }),
        delete: (ref: any) => ops.push({ kind: 'delete', path: ref.path }),
        commit: async () => {
          activeBatchOps = ops;
          mockBatchOps.push(ops);
        },
      };
    },
  };
});

import { saveRoutinesBatch, deleteRoutinesBatch } from '../services/fitnessFirestore';
import { useFitnessExercises } from '../hooks/useFitnessExercises';
import { useFitnessWorkouts } from '../hooks/useFitnessWorkouts';
import { useFitnessSync } from '../hooks/useFitnessSync';
import { AccountSection } from '../components/manage/AccountSection';
import { FitnessContext } from '../context/FitnessContext';
import { ConfirmProvider } from '../context/ConfirmContext';

describe('Audit Batch A & Native Auth Boundary Tests', () => {
  beforeEach(() => {
    localStorage.clear();
    mockBatchOps.length = 0;
    activeBatchOps = [];
    vi.clearAllMocks();
  });

  it('saveRoutinesBatch and deleteRoutinesBatch chunk cleanly across > 400 Firestore batch ops (AUD-P1-001)', async () => {
    const routines: Routine[] = Array.from({ length: 405 }, (_, i) =>
      makeTestRoutine({
        id: `rt-${i}`,
        name: `Routine ${i}`,
        badge: 'PUSH',
        type: 'push',
        exerciseAssignments: [],
      })
    );

    await saveRoutinesBatch('uid-123', routines);

    expect(mockBatchOps.length).toBe(2);
    expect(mockBatchOps[0].length).toBe(400);
    expect(mockBatchOps[0].every(op => op.kind === 'set')).toBe(true);
    expect(mockBatchOps[1].length).toBe(5);
    expect(mockBatchOps[1].every(op => op.kind === 'set')).toBe(true);
    expect(mockBatchOps[1][4].path).toBe('users/uid-123/routines/rt-404');
    expect(activeBatchOps.length).toBe(5);

    mockBatchOps.length = 0;
    await deleteRoutinesBatch('uid-123', routines.map(r => r.id));
    expect(mockBatchOps.length).toBe(2);
    expect(mockBatchOps[0].length).toBe(400);
    expect(mockBatchOps[0].every(op => op.kind === 'delete')).toBe(true);
    expect(mockBatchOps[1].length).toBe(5);
    expect(mockBatchOps[1][4]).toEqual({ kind: 'delete', path: 'users/uid-123/routines/rt-404' });
  });

  it('useFitnessExercises.archiveExerciseDefinition preserves routine references non-destructively while permanentlyDeleteUnusedExerciseDefinition guards referenced defs', async () => {
    const initialRoutines: Routine[] = [
      makeTestRoutine({
        id: 'rt-used',
        name: 'Used Routine',
        badge: 'PUSH',
        type: 'push',
        exerciseAssignments: [makeTestRoutineExercise({ id: 're-1', exerciseDefinitionId: 'e1' })],
      }),
    ];
    const initialPrograms: TrainingProgram[] = [makeTestProgram(createInitialProgram('2026-10-01'))];

    const exerciseDefsRef = { current: [...INITIAL_EXERCISE_DEFINITIONS] };
    const programsRef = { current: [...initialPrograms] };
    const routinesRef = { current: [...initialRoutines] };
    const logsRef = { current: {} };
    const appStateRef = { current: makeTestAppState({ cycleStart: '2026-10-01' }) };
    const commitFitnessSnapshot = vi.fn((partial: any) => {
      if (partial.exerciseDefinitions) exerciseDefsRef.current = partial.exerciseDefinitions;
      return {
        success: true,
        snapshot: {
          exerciseDefinitions: partial.exerciseDefinitions ?? exerciseDefsRef.current,
          programs: partial.programs ?? programsRef.current,
          routines: partial.routines ?? routinesRef.current,
          logs: logsRef.current,
          appState: appStateRef.current,
        },
      };
    });

    let hookApi: ReturnType<typeof useFitnessExercises> | null = null;
    const container = document.createElement('div');
    const root = createRoot(container);

    const Harness = () => {
      hookApi = useFitnessExercises({
        user: { uid: 'uid-abc' } as any,
        exerciseDefsRef,
        programsRef,
        routinesRef,
        logsRef,
        appStateRef,
        commitFitnessSnapshot,
        pushAutoBackup: vi.fn().mockResolvedValue({ success: true }),
        setSyncStatus: vi.fn(),
        setSyncError: vi.fn(),
      });
      return null;
    };

    try {
      await act(async () => {
        root.render(React.createElement(Harness));
      });

      // Archiving an in-use exercise marks archivedAt without mutating routinesRef
      await act(async () => {
        await hookApi!.archiveExerciseDefinition('e1');
      });
      const archivedDef = exerciseDefsRef.current.find(d => d.id === 'e1')!;
      expect(typeof archivedDef.archivedAt).toBe('number');
      expect(routinesRef.current[0].exerciseAssignments).toHaveLength(1);
      expect(mockSetDoc).toHaveBeenCalledTimes(1);

      // Permanent purge refuses while referenced in routine
      const blockedPurge = await hookApi!.permanentlyDeleteUnusedExerciseDefinition('e1');
      expect(blockedPurge.success).toBe(false);
      expect(mockDeleteDoc).not.toHaveBeenCalled();

      // Unreferenced exercise definition can be purged permanently
      const cleanPurge = await hookApi!.permanentlyDeleteUnusedExerciseDefinition('e2');
      expect(cleanPurge.success).toBe(true);
      expect(mockDeleteDoc).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('useFitnessWorkouts.updateRoutine updates only the single target routine (AUD-P2-004)', async () => {
    const initialRoutines = INITIAL_ROUTINES.slice(0, 2);
    const exerciseDefsRef = { current: [...INITIAL_EXERCISE_DEFINITIONS] };
    const programsRef = { current: [createInitialProgram('2026-10-01')] };
    const routinesRef = { current: [...initialRoutines] };
    const logsRef = { current: {} };
    const appStateRef = { current: makeTestAppState({ cycleStart: '2026-10-01' }) };
    const commitFitnessSnapshot = vi.fn((partial: any) => ({
      success: true,
      snapshot: {
        exerciseDefinitions: exerciseDefsRef.current,
        programs: programsRef.current,
        routines: partial.routines ?? routinesRef.current,
        logs: logsRef.current,
        appState: appStateRef.current,
      },
    }));
    const pushAutoBackup = vi.fn().mockResolvedValue({ success: true });

    let hookApi: ReturnType<typeof useFitnessWorkouts> | null = null;
    const container = document.createElement('div');
    const root = createRoot(container);

    const Harness = () => {
      hookApi = useFitnessWorkouts({
        user: null,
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

    try {
      await act(async () => {
        root.render(React.createElement(Harness));
      });

      const modifiedTarget: Routine = { ...initialRoutines[0], name: 'Renamed Push A' };
      await act(async () => {
        await hookApi!.updateRoutine(modifiedTarget, { syncCloud: false, recordBackup: false });
      });

      expect(commitFitnessSnapshot).toHaveBeenCalledTimes(1);
      const passedRoutines = commitFitnessSnapshot.mock.calls[0][0].routines as Routine[];
      expect(passedRoutines[0].name).toBe('Renamed Push A');
      expect(passedRoutines[1]).toBe(initialRoutines[1]);
      expect(pushAutoBackup).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('useFitnessSync preserves getRedirectResult error across AUTH_RESOLVED(null) and renders Android notice in AccountSection (AUD-P0-003)', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let syncState: ReturnType<typeof useFitnessSync> | null = null;
    const initialPrograms = [createInitialProgram('2026-10-01')];

    const Probe: React.FC = () => {
      syncState = useFitnessSync({
        exerciseDefsRef: { current: INITIAL_EXERCISE_DEFINITIONS },
        programsRef: { current: initialPrograms },
        routinesRef: { current: INITIAL_ROUTINES },
        logsRef: { current: {} },
        appStateRef: { current: makeTestAppState({ cycleStart: '2026-10-01' }) },
        commitFitnessSnapshot: vi.fn(() => ({
          success: true,
          snapshot: {
            exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS,
            programs: initialPrograms,
            routines: INITIAL_ROUTINES,
            logs: {},
            appState: makeTestAppState({ cycleStart: '2026-10-01' }),
          },
        })),
      });

      return React.createElement(
        FitnessContext.Provider,
        {
          value: {
            user: null,
            syncStatus: 'idle',
            syncError: null,
            authError: syncState.authError,
            login: syncState.login,
            logout: syncState.logout,
            accountResetStatus: 'idle',
            retryAccountReset: vi.fn(),
            retrySync: vi.fn(),
          } as any,
        },
        React.createElement(
          ConfirmProvider,
          null,
          React.createElement(AccountSection, { onSyncData: vi.fn() })
        )
      );
    };

    try {
      await act(async () => {
        root.render(React.createElement(Probe));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(syncState!.authError).toContain('OAuth redirect session expired');
      expect(container.textContent).toContain('Android Sign-In Notice');
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('OAuth redirect session expired');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
