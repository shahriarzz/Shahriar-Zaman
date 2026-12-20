import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_SCHEMA_VERSION, ExerciseDefinition } from '../types/fitness';
import { INITIAL_EXERCISE_DEFINITIONS, INITIAL_ROUTINES } from '../types/initialData';
import {
  loadInitialFitnessData,
  migrateActiveSessionDraft,
  migrateV2ToV3,
  PRE_V3_MIGRATION_BACKUP_KEY,
  validateAndSanitizeFitnessData,
  validateSnapshotStructure,
} from '../utils/fitnessMigration';
import { safeGetItem } from '../lib/safeStorage';

describe('Schema v3 Migration & Import Validation (WP1 / Phase 11 §36)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('deterministically migrates schema v2 workouts, 8-day cycle positions, duplicate placements, and missing defs', () => {
    const v2Defs: ExerciseDefinition[] = [
      INITIAL_EXERCISE_DEFINITIONS[0], // e1
      {
        id: 'custom-row',
        name: 'Custom Seal Row',
        target: 'Upper Back',
        primaryMuscles: [],
        secondaryMuscles: [],
        equipment: [],
        loadMode: 'external',
        trackingMode: 'weight_reps',
        tags: [],
      },
    ];

    const v2Workouts = [
      {
        id: 'w-dup',
        name: 'Upper Focus',
        type: 'upper',
        cycleDay: 1,
        isCore: true,
        exercises: [
          { exerciseDefinitionId: 'e1', sets: 3, reps: '8', rest: '90s' },
          { exerciseDefinitionId: 'e1', sets: 2, reps: '12', rest: '60s' }, // Duplicate definition in same routine!
        ],
      },
      {
        id: 'w-dupe-slot',
        name: 'Conflicting Day 1',
        type: 'push',
        cycleDay: 1, // Duplicate cycle position
        isCore: true,
        exercises: [{ exerciseDefinitionId: 'custom-row', sets: 3, reps: '10', rest: '120s' }],
      },
      {
        id: 'w-bad-slot',
        name: 'Bad Slot Routine',
        type: 'custom',
        cycleDay: 99, // Invalid cycle position
        isCore: true,
        exercises: [],
      },
    ];

    const v2Logs = {
      'log-dup': {
        id: 'log-dup',
        workoutId: 'w-dup',
        date: '2026-02-10',
        complete: true,
        durationMinutes: 50,
        sets: {
          e1: [{ id: 's1', weight: '30', reps: '10', done: true }],
          deleted_def: [{ id: 's2', weight: '20', reps: '12', done: true }],
        },
      },
    };

    const run1 = migrateV2ToV3({
      defs: v2Defs,
      workouts: v2Workouts,
      logs: v2Logs,
      appState: { cycleStart: '2026-02-01' },
    });

    // Idempotent re-run on already migrated v3 output
    const run2 = migrateV2ToV3({
      defs: run1.defs,
      programs: run1.programs,
      routines: run1.routines,
      logs: run1.logs,
      appState: run1.appState,
    });

    expect(run1.routines).toHaveLength(3);
    const upper = run1.routines[0];
    expect(upper.exerciseAssignments).toHaveLength(2);
    expect(upper.exerciseAssignments[0].id).toBe('w-dup__ex_0');
    expect(upper.exerciseAssignments[1].id).toBe('w-dup__ex_1');
    expect(upper.exerciseAssignments[0].id).not.toBe('e1');
    expect(upper.exerciseAssignments[0].id).not.toBe(upper.exerciseAssignments[1].id);
    expect(upper.exerciseAssignments[1].restSeconds).toBe(60);

    // Preserves duplicate/invalid cycle position routines + emits clear warnings
    expect(run1.programs).toHaveLength(1);
    const prog = run1.programs[0];
    expect(prog.schedule.mode).toBe('rotation');
    if (prog.schedule.mode === 'rotation') {
      expect(prog.schedule.anchorDate).toBe('2026-02-01');
      expect(prog.schedule.slots[0].routineId).toBe('w-dup');
    }
    expect(run1.migrationWarnings.some((w) => w.includes('Duplicate cycle position Day 1'))).toBe(true);
    expect(run1.migrationWarnings.some((w) => w.includes('Invalid cycle position (99)'))).toBe(true);

    // Sets on duplicate e1 mapped ONLY to first placement, NEVER duplicated to second placement
    const migratedLog = run1.logs['log-dup'];
    expect(migratedLog.sets['w-dup__ex_0']).toHaveLength(1);
    expect(migratedLog.sets['w-dup__ex_1']).toBeUndefined();
    expect(migratedLog.sets['unassigned_w-dup_deleted_def']).toHaveLength(1);
    expect(migratedLog.exerciseSnapshots['w-dup__ex_0'].name).toBe('Incline DB Press');

    // Unknown definition preserved safely with incomplete flag & zero fabricated muscles
    const missingSnap = migratedLog.exerciseSnapshots['unassigned_w-dup_deleted_def'];
    expect(missingSnap.name).toBe('Unknown Exercise');
    expect(missingSnap.primaryMuscles).toEqual([]);
    expect(missingSnap.metadataIncomplete).toBe(true);
    expect(migratedLog.routineSnapshot.name).toBe('Upper Focus');

    // Re-running migration produces identical IDs and sets
    expect(run2.routines[0].exerciseAssignments.map((a) => a.id)).toEqual(
      run1.routines[0].exerciseAssignments.map((a) => a.id)
    );
    expect(run2.logs['log-dup'].sets).toEqual(run1.logs['log-dup'].sets);
  });

  it('migrates legacy gl_active_session without discarding drafts when routine is missing', () => {
    const routine = {
      ...INITIAL_ROUTINES[0],
      id: 'r-test',
      exerciseAssignments: [
        { id: 'r-test__ex_0', exerciseDefinitionId: 'e1', order: 0, prescribedSets: 3, prescribedReps: '10', restSeconds: 90 },
        { id: 'r-test__ex_1', exerciseDefinitionId: 'e1', order: 1, prescribedSets: 2, prescribedReps: '12', restSeconds: 60 },
      ],
    };
    const defsMap = new Map(INITIAL_EXERCISE_DEFINITIONS.map((d) => [d.id, d]));

    const draftValid = migrateActiveSessionDraft(
      {
        workoutId: 'r-test',
        startTime: 1700000000000,
        sessionSets: {
          e1: [{ id: 's-1', weight: '40', reps: '10', done: true }],
        },
      },
      [routine],
      defsMap,
      'program-default'
    );
    expect(draftValid?.draftSchemaVersion).toBe(2);
    expect(draftValid?.sessionSets['r-test__ex_0']).toHaveLength(1);
    expect(draftValid?.sessionSets['r-test__ex_1']).toBeUndefined();
    expect(draftValid?.migrationWarning).toContain('Duplicate exercise');

    // Missing routine still preserves draft & emits recovery warning
    const draftOrphan = migrateActiveSessionDraft(
      {
        workoutId: 'deleted-routine',
        startTime: 1700000000000,
        sessionSets: {
          e1: [{ id: 's-1', weight: '40', reps: '10', done: true }],
        },
      },
      [routine],
      defsMap
    );
    expect(draftOrphan?.routineId).toBe('deleted-routine');
    expect(draftOrphan?.sessionSets['unassigned_deleted-routine_e1']).toHaveLength(1);
    expect(draftOrphan?.migrationWarning).toContain('no longer available');
  });

  it('persists pre-v3 backup and promotes staged v2 snapshot cleanly to v3 on startup', () => {
    const v2Snapshot = {
      schemaVersion: 2,
      timestamp: 1000,
      data: {
        exerciseDefinitions: [INITIAL_EXERCISE_DEFINITIONS[0]],
        workouts: [
          {
            id: 'push-a',
            name: 'Push Day A',
            type: 'push',
            cycleDay: 1,
            isCore: true,
            exercises: [{ exerciseDefinitionId: 'e1', sets: 4, reps: '8', rest: '90s' }],
          },
        ],
        logs: {},
        appState: { cycleStart: '2026-04-01' },
      },
    };

    const rawSerialized = JSON.stringify(v2Snapshot);
    localStorage.setItem('gl_database_snapshot', rawSerialized);

    const loaded = loadInitialFitnessData();
    expect(loaded.programs).toHaveLength(1);
    expect(loaded.routines).toHaveLength(1);
    expect(loaded.routines[0].exerciseAssignments[0].id).toBe('push-a__ex_0');
    expect(localStorage.getItem(PRE_V3_MIGRATION_BACKUP_KEY)).toBe(rawSerialized);

    const upgradedRaw = safeGetItem('gl_database_snapshot');
    expect(upgradedRaw.ok && upgradedRaw.value).toBeTruthy();
    const parsedUpgraded = JSON.parse(upgradedRaw.value!);
    expect(parsedUpgraded.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(validateSnapshotStructure(parsedUpgraded)?.programs?.length).toBe(1);
  });

  it('rejects failed staged commit during v2->v3 upgrade without losing pre-migration backup', () => {
    const v2Snapshot = {
      schemaVersion: 2,
      timestamp: 1000,
      data: {
        exerciseDefinitions: [INITIAL_EXERCISE_DEFINITIONS[0]],
        workouts: [],
        logs: {},
        appState: { cycleStart: '2026-04-01' },
      },
    };
    localStorage.setItem('gl_database_snapshot', JSON.stringify(v2Snapshot));

    const origSetItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === 'gl_snapshot_staging') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return origSetItem.call(this, k, v);
    });

    expect(() => loadInitialFitnessData()).toThrow();
    expect(localStorage.getItem(PRE_V3_MIGRATION_BACKUP_KEY)).not.toBeNull();
    spy.mockRestore();
  });

  it('validates v3 imports strictly, preserves canonical metric & programs=[], and converts imperial units only on pre-v3 imports', () => {
    expect(validateAndSanitizeFitnessData({ schemaVersion: CURRENT_SCHEMA_VERSION + 1 }).success).toBe(false);

    const dupIdsRes = validateAndSanitizeFitnessData({
      schemaVersion: 3,
      exerciseDefinitions: [
        { id: 'e1', name: 'Bench' },
        { id: 'e1', name: 'Duplicate' },
      ],
      programs: [],
      routines: [],
      logs: {},
      appState: { activeProgramId: null },
    });
    expect(dupIdsRes.success).toBe(false);
    expect(dupIdsRes.message).toContain('duplicate exercise definition ID');

    // Canonical v3 backups store kg canonically and MUST NOT double-convert even if importUnitSystem: 'imperial' is passed
    const v3CanonicalImport = validateAndSanitizeFitnessData(
      {
        schemaVersion: 3,
        exerciseDefinitions: [INITIAL_EXERCISE_DEFINITIONS[0]],
        programs: [],
        routines: [
          {
            id: 'r1',
            name: 'Bench Day',
            type: 'push',
            status: 'active',
            exerciseAssignments: [
              { id: 'r1__ex_0', exerciseDefinitionId: 'e1', order: 0, prescribedSets: 3, prescribedReps: '5' },
            ],
          },
        ],
        logs: {
          l1: {
            id: 'l1',
            routineId: 'r1',
            date: '2026-04-01',
            complete: true,
            durationMinutes: 30,
            sets: {
              r1__ex_0: [{ id: 's1', weight: '100', reps: '5', done: true }],
            },
          },
        },
        appState: {
          activeProgramId: null,
          preferences: { unitSystem: 'imperial', defaultRestSeconds: 90, weightIncrementKg: 2.5 },
          weightLog: { '2026-04-01': 80 },
        },
      },
      { importUnitSystem: 'imperial' }
    );

    expect(v3CanonicalImport.success).toBe(true);
    expect(v3CanonicalImport.data!.programs).toEqual([]);
    expect(Number(v3CanonicalImport.data!.logs['l1'].sets['r1__ex_0'][0].weight)).toBe(100);
    expect(v3CanonicalImport.data!.appState.weightLog!['2026-04-01']).toBe(80);

    // Pre-v3 legacy backup WITH importUnitSystem: 'imperial' converts lbs -> canonical kg
    const legacyImperialImport = validateAndSanitizeFitnessData(
      {
        schemaVersion: 2,
        exerciseDefinitions: [INITIAL_EXERCISE_DEFINITIONS[0]],
        workouts: [
          {
            id: 'w1',
            name: 'Bench Day',
            type: 'push',
            cycleDay: 1,
            isCore: true,
            exercises: [{ exerciseDefinitionId: 'e1', sets: 3, reps: '5', rest: '90s' }],
          },
        ],
        logs: {
          l1: {
            id: 'l1',
            workoutId: 'w1',
            date: '2026-04-01',
            complete: true,
            durationMinutes: 30,
            sets: {
              e1: [{ id: 's1', weight: '225', reps: '5', done: true }],
            },
          },
        },
        appState: {
          cycleStart: '2026-04-01',
          weightLog: { '2026-04-01': 180 },
        },
      },
      { importUnitSystem: 'imperial' }
    );

    expect(legacyImperialImport.success).toBe(true);
    const importedSetWeight = Number(legacyImperialImport.data!.logs['l1'].sets['w1__ex_0'][0].weight);
    expect(importedSetWeight).toBeCloseTo(102.0583, 2);
    expect(legacyImperialImport.data!.appState.weightLog!['2026-04-01']).toBeCloseTo(81.65, 1);
  });

  it('migrates schema v1 legacy payloads (missing version, bodyWeightLogs, inline workout exercises) cleanly to v3', () => {
    const v1Import = validateAndSanitizeFitnessData(
      {
        workouts: [
          {
            id: 'v1_push',
            name: 'V1 Push',
            type: 'push',
            cycleDay: 1,
            isCore: true,
            exercises: [
              { id: 'v1_ex', name: 'Incline Smith Press', target: 'Upper Chest', equipment: 'Smith Machine', sets: 4, reps: '8-10', rest: '2m' },
            ],
          },
        ],
        logs: {
          'v1_log_1': {
            workoutId: 'v1_push',
            date: '2026-03-10',
            completed: true,
            duration: 42,
            sets: {
              v1_ex: [
                { weight: 320, reps: 8, done: true },
                { weight: -50, reps: 10.5, durationSeconds: -10, distanceMeters: -5, done: true },
              ],
            },
          },
        },
        appState: {
          cycleStart: '2026-03-01',
          bodyWeightLogs: [{ date: '2026-03-10', weightKg: 310, timestamp: 1710000000000 }],
        },
      },
      { importUnitSystem: 'imperial' }
    );

    expect(v1Import.success).toBe(true);
    expect(v1Import.summary?.sourceSchemaVersion).toBe(1);
    const data = v1Import.data!;
    expect(data.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(data.programs).toHaveLength(1);
    expect(data.routines[0].exerciseAssignments[0].restSeconds).toBe(120);
    // 310 lbs (~140.62 kg) must convert BEFORE kg [20..300] bounds validation so heavyweight lifters aren't dropped
    const bwEntry = data.appState.weightLog!['2026-03-10'] as { weight: number; updatedAt: number };
    expect(bwEntry.weight).toBeCloseTo(140.61, 1);

    const convertedSets = data.logs['v1_log_1'].sets['v1_push__ex_0'];
    expect(Number(convertedSets[0].weight)).toBeCloseTo(145.1496, 2);
    // Negative weight / fractional reps / negative duration & distance are safely rejected
    expect(convertedSets[1].weight).toBe('');
    expect(convertedSets[1].reps).toBe('');
    expect(convertedSets[1].durationSeconds).toBeUndefined();
    expect(convertedSets[1].distanceMeters).toBeUndefined();
  });

  it('recovers valid gl_snapshot_staging and quarantines corrupt gl_database_snapshot on startup', () => {
    const validStaged = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      timestamp: 2000,
      data: {
        exerciseDefinitions: [INITIAL_EXERCISE_DEFINITIONS[0]],
        programs: [
          {
            id: 'prog_recovered',
            name: 'Recovered Program',
            routineIds: ['r_rec'],
            status: 'active',
            schedule: {
              mode: 'rotation',
              anchorDate: '2026-05-01',
              cycleLength: 1,
              slots: [{ position: 1, kind: 'routine', routineId: 'r_rec' }],
              progressionMode: 'carry_forward',
            },
          },
        ],
        routines: [
          {
            id: 'r_rec',
            name: 'Recovered Routine',
            type: 'push',
            status: 'active',
            exerciseAssignments: [
              { id: 'r_rec__ex_0', exerciseDefinitionId: 'e1', order: 0, prescribedSets: 3, prescribedReps: '8' },
            ],
          },
        ],
        logs: {},
        appState: { activeProgramId: 'prog_recovered', cycleStart: '2026-05-01' },
      },
    };

    const corruptPrimary = '{corrupt_json_snapshot';
    localStorage.setItem('gl_database_snapshot', corruptPrimary);
    localStorage.setItem('gl_snapshot_staging', JSON.stringify(validStaged));

    const loaded = loadInitialFitnessData();
    expect(loaded.programs[0].id).toBe('prog_recovered');
    expect(localStorage.getItem('gl_corrupt_snapshot_backup')).toBe(corruptPrimary);
    expect(localStorage.getItem('gl_snapshot_staging')).toBeNull();
    expect(validateSnapshotStructure(JSON.parse(localStorage.getItem('gl_database_snapshot')!))?.programs?.[0].id).toBe(
      'prog_recovered'
    );
  });

  it('rejects fractional schemaVersion and out-of-bounds schedule slots/weekdays on import & snapshot validation', () => {
    expect(validateAndSanitizeFitnessData({ schemaVersion: 2.5, workouts: [] }).success).toBe(false);
    expect(validateAndSanitizeFitnessData({ schemaVersion: -1, workouts: [] }).success).toBe(false);
    expect(
      validateSnapshotStructure({
        schemaVersion: 2.5,
        data: { exerciseDefinitions: [], workouts: [], logs: {}, appState: {} },
      })
    ).toBeNull();

    const badSlotImport = validateAndSanitizeFitnessData({
      schemaVersion: 3,
      exerciseDefinitions: [{ id: 'e1', name: 'Bench' }],
      programs: [
        {
          id: 'p1',
          name: 'Bad Slot Prog',
          routineIds: ['r1'],
          schedule: {
            mode: 'rotation',
            anchorDate: '2026-05-01',
            cycleLength: 2,
            slots: [{ position: 99, kind: 'routine', routineId: 'r1' }],
          },
        },
      ],
      routines: [{ id: 'r1', name: 'R1', exerciseAssignments: [] }],
      logs: {},
      appState: { activeProgramId: 'p1' },
    });
    expect(badSlotImport.success).toBe(false);
    expect(badSlotImport.message).toContain('invalid schedule position');

    const badWeekdayImport = validateAndSanitizeFitnessData({
      schemaVersion: 3,
      exerciseDefinitions: [{ id: 'e1', name: 'Bench' }],
      programs: [
        {
          id: 'p1',
          name: 'Bad Weekly Prog',
          routineIds: ['r1'],
          schedule: {
            mode: 'weekly',
            days: [{ weekday: 7, kind: 'routine', routineId: 'r1' }],
          },
        },
      ],
      routines: [{ id: 'r1', name: 'R1', exerciseAssignments: [] }],
      logs: {},
      appState: { activeProgramId: 'p1' },
    });
    expect(badWeekdayImport.success).toBe(false);
    expect(badWeekdayImport.message).toContain('invalid weekday index');
  });
});

