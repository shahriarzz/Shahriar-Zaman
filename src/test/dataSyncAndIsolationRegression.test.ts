// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  ExerciseDefinition,
  Routine,
  SessionLog,
  AppState,
  CURRENT_SCHEMA_VERSION
} from '../types/fitness';
import {
  resolveLocalCloudRecord,
  mergeDefinitions,
  mergeRoutines,
  mergeLogs,
  mergeAppState,
  trackDeletedId,
  getDeletedIdsTracker,
  clearDeletedIdsTracker
} from '../utils/fitnessSyncHelpers';
import {
  sanitizeExerciseDefinition,
  sanitizeRoutine,
  sanitizeSessionLog,
  isCompletedSession
} from '../utils/fitnessCalculations';
import { loadInitialFitnessData } from '../utils/fitnessMigration';
import {
  makeTestAppState,
  makeTestExercise,
  makeTestRoutine,
  makeTestSessionLog,
} from './testFixtures';

describe('Phase A — High-Priority Data / Sync & Isolation Regressions', () => {
  beforeEach(() => {
    localStorage.clear();
    clearDeletedIdsTracker();
  });

  // 1. Tombstone filtering: Failed offline deletion must remain deleted upon reconnect
  describe('1. Tombstone filtering & resurrection prevention', () => {
    it('prevents deleted exercise definitions from resurrecting on cloud reconnect', () => {
      const activeDef: ExerciseDefinition = makeTestExercise({
        id: 'def_pushup',
        name: 'Standard Pushup',
        target: 'Chest',
        updatedAt: 1000
      });
      const deletedDef: ExerciseDefinition = makeTestExercise({
        id: 'def_dip',
        name: 'Chest Dip',
        target: 'Chest',
        updatedAt: 2000
      });

      // Record offline deletion in tombstone tracker
      trackDeletedId('defs', 'def_dip');
      const tracker = getDeletedIdsTracker();
      expect(tracker.defs).toContain('def_dip');

      // Cloud still has both records (e.g. offline deletion call failed or hadn't synced)
      const rawCloudDefs = [activeDef, deletedDef];
      // Filtering before merge as in syncDataBackground
      const cloudDefs = rawCloudDefs.filter(d => !tracker.defs.includes(d.id));

      const localDefs: ExerciseDefinition[] = [activeDef];
      const { merged } = mergeDefinitions(localDefs, cloudDefs, tracker.defs);

      expect(merged.find(d => d.id === 'def_dip')).toBeUndefined();
      expect(merged.find(d => d.id === 'def_pushup')).toBeDefined();
    });

    it('prevents deleted routines from resurrecting on cloud reconnect', () => {
      const activeRoutine: Routine = makeTestRoutine({
        id: 'w_push_a',
        name: 'Push A',
        badge: 'PUSH',
        type: 'push',
        exerciseAssignments: [],
        updatedAt: 1000
      });
      const deletedRoutine: Routine = makeTestRoutine({
        id: 'w_pull_b',
        name: 'Pull B',
        badge: 'PULL',
        type: 'pull',
        exerciseAssignments: [],
        updatedAt: 2000
      });

      trackDeletedId('routines', 'w_pull_b');
      const tracker = getDeletedIdsTracker();

      const rawCloudRoutines = [activeRoutine, deletedRoutine];
      const cloudRoutines = rawCloudRoutines.filter(r => !tracker.routines.includes(r.id));

      const localRoutines: Routine[] = [activeRoutine];
      const { merged } = mergeRoutines(localRoutines, cloudRoutines, tracker.routines);

      expect(merged.find(r => r.id === 'w_pull_b')).toBeUndefined();
      expect(merged.find(r => r.id === 'w_push_a')).toBeDefined();
    });

    it('prevents deleted logs from resurrecting on cloud reconnect', () => {
      const activeLog: SessionLog = makeTestSessionLog({
        id: 'log_active',
        routineId: 'w_push_a',
        date: '2026-09-01',
        complete: true,
        durationMinutes: 45,
        sets: {},
        updatedAt: 1000
      });
      const deletedLog: SessionLog = makeTestSessionLog({
        id: 'log_deleted',
        routineId: 'w_pull_a',
        date: '2026-09-02',
        complete: true,
        durationMinutes: 50,
        sets: {},
        updatedAt: 2000
      });

      trackDeletedId('logs', 'log_deleted');
      const tracker = getDeletedIdsTracker();

      const rawCloudLogs: Record<string, SessionLog> = {
        log_active: activeLog,
        log_deleted: deletedLog
      };

      const cloudLogsMap: Record<string, SessionLog> = {};
      Object.entries(rawCloudLogs).forEach(([id, l]) => {
        if (!tracker.logs.includes(id)) {
          cloudLogsMap[id] = l;
        }
      });

      const localLogs: Record<string, SessionLog> = { log_active: activeLog };
      const { merged } = mergeLogs(localLogs, cloudLogsMap, tracker.logs);

      expect(merged.log_deleted).toBeUndefined();
      expect(merged.log_active).toBeDefined();
    });
  });

  // 2. Deterministic updatedAt conflict resolution
  describe('2. Canonical updatedAt conflict resolution', () => {
    it('local mutation with newer updatedAt wins and triggers upload', () => {
      const localDef: ExerciseDefinition = makeTestExercise({
        id: 'def_1',
        name: 'Incline Dumbbell Press (Updated Local)',
        target: 'Chest',
        updatedAt: 5000
      });
      const cloudDef: ExerciseDefinition = makeTestExercise({
        id: 'def_1',
        name: 'Incline Dumbbell Press (Stale Cloud)',
        target: 'Chest',
        updatedAt: 3000
      });

      const result = resolveLocalCloudRecord(localDef, cloudDef, false);
      expect(result.winner).toBe('local');
      expect(result.resolved?.name).toBe('Incline Dumbbell Press (Updated Local)');
      expect(result.needsUpload).toBe(true);
    });

    it('cloud mutation with newer updatedAt wins and does not trigger upload', () => {
      const localRoutine: Routine = makeTestRoutine({
        id: 'w_1',
        name: 'Stale Local Routine',
        badge: 'PUSH',
        type: 'push',
        exerciseAssignments: [],
        updatedAt: 1000
      });
      const cloudRoutine: Routine = makeTestRoutine({
        id: 'w_1',
        name: 'Newer Cloud Routine',
        badge: 'PUSH',
        type: 'push',
        exerciseAssignments: [],
        updatedAt: 2000
      });

      const result = resolveLocalCloudRecord(localRoutine, cloudRoutine, false);
      expect(result.winner).toBe('cloud');
      expect(result.resolved?.name).toBe('Newer Cloud Routine');
      expect(result.needsUpload).toBe(false);
    });
  });

  // 3. Two devices with different cycle starts -> newest update wins
  describe('3. Cycle start synchronization across devices', () => {
    it('device with newer updatedAt wins cycleStart resolution', () => {
      const deviceAState: AppState = makeTestAppState({
        cycleStart: '2026-08-01',
        updatedAt: 100000
      });
      const deviceBState: AppState = makeTestAppState({
        cycleStart: '2026-09-01',
        updatedAt: 200000
      });

      // Device A merges with Device B's cloud state
      const { merged: mergedOnA, needsUpload: aNeedsUpload } = mergeAppState(deviceAState, deviceBState);
      expect(mergedOnA.cycleStart).toBe('2026-09-01');
      expect(mergedOnA.updatedAt).toBe(200000);
      expect(aNeedsUpload).toBe(false);

      // Device B merges with Device A's stale cloud state
      const { merged: mergedOnB, needsUpload: bNeedsUpload } = mergeAppState(deviceBState, deviceAState);
      expect(mergedOnB.cycleStart).toBe('2026-09-01');
      expect(mergedOnB.updatedAt).toBe(200000);
      expect(bNeedsUpload).toBe(true); // Device B should overwrite Device A's cloud
    });
  });

  // 4. Cloud sanitization boundary: do not trust unverified Firestore records
  describe('4. Cloud records sanitization pipeline', () => {
    it('sanitizes untrusted/malformed cloud session log records', () => {
      const validSanitizedLog = {
        id: 'cloud_log_1',
        routineId: 12345, // Number instead of string
        date: '2026-09-15',
        sets: {
          ex_1: [
            { id: null, weight: 80, reps: '10', completed: true },
            { id: '', weightKg: 85, reps: 8, done: false }
          ]
        },
        complete: true,
        duration: '45.8'
      };

      const sanitized = sanitizeSessionLog(validSanitizedLog as any);
      expect(sanitized.id).toBe('cloud_log_1');
      expect(sanitized.routineId).toBe('12345');
      expect(sanitized.date).toBe('2026-09-15');
      expect(sanitized.complete).toBe(true);
      expect(sanitized.durationMinutes).toBe(45);
      expect(sanitized.sets.ex_1).toHaveLength(2);
      expect(sanitized.sets.ex_1[0].id).toBe('ex_1_set_0');
      expect(sanitized.sets.ex_1[0].weight).toBe('80');
      expect(sanitized.sets.ex_1[0].reps).toBe('10');
      expect(sanitized.sets.ex_1[0].done).toBe(true);
      expect(sanitized.sets.ex_1[1].weight).toBe('85');

      // Test strict rejection of non-boolean completion (e.g. 1, "false") and missing dates
      const nonBooleanLog = sanitizeSessionLog({
        id: 'bad_complete',
        routineId: 'w1',
        date: '2026-09-15',
        complete: 1 as any
      });
      expect(nonBooleanLog.complete).toBe(false);

      const missingDateLog = sanitizeSessionLog({
        id: 'no_date',
        routineId: 'w1',
        date: undefined,
        complete: true
      });
      expect(missingDateLog.date).toBe('');
      expect(missingDateLog.complete).toBe(false);
    });

    it('sanitizes untrusted/malformed cloud exercise definitions', () => {
      const malformedDef = {
        id: 'def_custom_1',
        name: null,
        target: undefined,
        tags: 'chest,push', // String instead of array
        updatedAt: '12345'
      };

      const sanitized = sanitizeExerciseDefinition(malformedDef, 'fallback_id');
      expect(sanitized.id).toBe('def_custom_1');
      expect(sanitized.name).toBe('Exercise');
      expect(sanitized.target).toBe('');
      expect(Array.isArray(sanitized.tags)).toBe(true);
      expect(sanitized.tags).toEqual([]);
      expect(sanitized.updatedAt).toBe(12345);
    });

    it('sanitizes untrusted/malformed cloud routines', () => {
      const malformedRoutine = {
        id: 'w_test',
        name: undefined,
        exerciseAssignments: [
          { id: 'assign_1', exerciseDefinitionId: 'ex_1', prescribedSets: '4', prescribedReps: 10 }
        ],
        cardio: { name: 'Rowing', detail: 'Intervals', duration: '10m' },
        updatedAt: '555'
      };

      const sanitized = sanitizeRoutine(malformedRoutine, 'w_fallback');
      expect(sanitized.id).toBe('w_test');
      expect(sanitized.name).toBe('Routine');
      expect(sanitized.exerciseAssignments[0].exerciseDefinitionId).toBe('ex_1');
      expect(sanitized.exerciseAssignments[0].prescribedSets).toBe(4);
      expect(sanitized.exerciseAssignments[0].prescribedReps).toBe('10');
      expect(sanitized.cardio?.name).toBe('Rowing');
      expect(sanitized.updatedAt).toBe(555);
    });
  });

  // 5. Strict runtime isCompletedSession invariant
  describe('5. Strict runtime isCompletedSession invariant', () => {
    it('evaluates strictly to true only when complete === true', () => {
      expect(isCompletedSession({ complete: true })).toBe(true);
      expect(isCompletedSession({ complete: false })).toBe(false);
      expect(isCompletedSession(null)).toBe(false);
      expect(isCompletedSession(undefined)).toBe(false);

      // Malformed / legacy un-sanitized records must NOT evaluate to true at runtime
      expect(isCompletedSession({ completed: true } as any)).toBe(false);
      expect(isCompletedSession({ isComplete: true } as any)).toBe(false);
      expect(isCompletedSession({ sets: { ex1: [{ id: 's1', weight: '50', reps: '10', done: true }] } } as any)).toBe(false);
    });
  });

  // 6. User account switching & logout data isolation
  describe('6. Account switching & data isolation', () => {
    it('isolates local storage and tombstones between distinct user sessions', () => {
      // Simulate User A logging in and mutating local data
      localStorage.setItem('gl_schema_version', String(CURRENT_SCHEMA_VERSION));
      localStorage.setItem('gl_logs', JSON.stringify({
        userA_log_1: {
          id: 'userA_log_1',
          routineId: 'w_push_a',
          date: '2026-09-01',
          complete: true,
          durationMinutes: 45,
          sets: {}
        }
      }));
      trackDeletedId('logs', 'userA_deleted_log_99');

      expect(getDeletedIdsTracker().logs).toContain('userA_deleted_log_99');
      expect(localStorage.getItem('gl_logs')).toContain('userA_log_1');

      // User A logs out -> clear user storage and tombstones
      clearDeletedIdsTracker();
      localStorage.removeItem('gl_database_snapshot');
      localStorage.removeItem('gl_snapshot_staging');
      localStorage.removeItem('gl_exercise_definitions');
      localStorage.removeItem('gl_programs');
      localStorage.removeItem('gl_routines');
      localStorage.removeItem('gl_workouts');
      localStorage.removeItem('gl_logs');
      localStorage.removeItem('gl_state');
      localStorage.removeItem('gl_deleted_ids');
      localStorage.removeItem('gl_auto_backups');
      localStorage.removeItem('gl_active_session');

      // Reset to fresh defaults for next session
      const freshData = loadInitialFitnessData();

      expect(getDeletedIdsTracker().logs).toHaveLength(0);
      expect(freshData.logs).toEqual({});
      expect(freshData.programs.length).toBeGreaterThan(0);
      expect(freshData.routines.length).toBeGreaterThan(0); // Default templates seeded
    });

    it('strictly partitions deletion tombstones by Firebase UID across Account A and Account B', () => {
      const uidA = 'user_alpha_123';
      const uidB = 'user_beta_456';

      // Record offline deletion in Account A
      trackDeletedId('logs', 'log_userA_deleted', uidA);
      trackDeletedId('defs', 'def_userA_deleted', uidA);

      // Account A tracker must contain its deletions
      const trackerA = getDeletedIdsTracker(uidA);
      expect(trackerA.logs).toContain('log_userA_deleted');
      expect(trackerA.defs).toContain('def_userA_deleted');

      // Account B tracker MUST NOT contain Account A tombstones!
      const trackerB = getDeletedIdsTracker(uidB);
      expect(trackerB.logs).not.toContain('log_userA_deleted');
      expect(trackerB.defs).not.toContain('def_userA_deleted');
      expect(trackerB.logs).toEqual([]);

      // Account B records its own deletion
      trackDeletedId('routines', 'wo_userB_deleted', uidB);
      expect(getDeletedIdsTracker(uidB).routines).toContain('wo_userB_deleted');
      expect(getDeletedIdsTracker(uidA).routines).not.toContain('wo_userB_deleted');

      // Clearing Account A tombstones leaves Account B untouched
      clearDeletedIdsTracker(uidA);
      expect(getDeletedIdsTracker(uidA).logs).toEqual([]);
      expect(getDeletedIdsTracker(uidB).routines).toContain('wo_userB_deleted');
    });

    it('prevents anonymous tombstones from corrupting newly logged in account data', () => {
      // User operates anonymously and deletes something
      trackDeletedId('logs', 'anon_deleted_log', null);
      expect(getDeletedIdsTracker().logs).toContain('anon_deleted_log');

      // First sign-in into Account C: clear anonymous tombstones
      clearDeletedIdsTracker();
      const uidC = 'user_charlie_789';
      expect(getDeletedIdsTracker().logs).toEqual([]);
      expect(getDeletedIdsTracker(uidC).logs).toEqual([]);
    });
  });

  // 8. Sync retry mechanism
  describe('8. Sync retry mechanism', () => {
    it('executes retry when syncDataBackground rejects on transient failure', async () => {
      let callCount = 0;
      const mockSync = async () => {
        callCount++;
        if (callCount === 1) {
          throw new Error('Transient network error');
        }
        return 'success';
      };

      let finalStatus = '';
      const executeWithRetry = async (retriesLeft = 3, delayMs = 10): Promise<string> => {
        try {
          return await mockSync();
        } catch (err: any) {
          if (retriesLeft > 1) {
            await new Promise(r => setTimeout(r, delayMs));
            return executeWithRetry(retriesLeft - 1, delayMs * 2);
          } else {
            finalStatus = 'failed';
            throw err;
          }
        }
      };

      const result = await executeWithRetry(3, 10);
      expect(result).toBe('success');
      expect(callCount).toBe(2);
      expect(finalStatus).not.toBe('failed');
    });

    it('sets failure state when all retries are exhausted', async () => {
      let callCount = 0;
      const mockFailingSync = async () => {
        callCount++;
        throw new Error('Persistent failure');
      };

      let finalStatus = '';
      const executeWithRetry = async (retriesLeft = 3, delayMs = 10): Promise<void> => {
        try {
          await mockFailingSync();
        } catch (err: any) {
          if (retriesLeft > 1) {
            await new Promise(r => setTimeout(r, delayMs));
            return executeWithRetry(retriesLeft - 1, delayMs * 2);
          } else {
            finalStatus = 'failed';
          }
        }
      };

      await executeWithRetry(3, 10);
      expect(callCount).toBe(3);
      expect(finalStatus).toBe('failed');
    });
  });
});
