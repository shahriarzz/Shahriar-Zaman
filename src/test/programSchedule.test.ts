import { describe, expect, it } from 'vitest';
import { Routine, SessionLog, TrainingProgram } from '../types/fitness';
import {
  buildProgramScheduleResolver,
  getRotationPositionForDate,
  getScheduleOccurrenceId,
  resolveActiveProgram,
  validateProgramSchedule,
} from '../utils/programSchedule';

function makeRoutine(id: string, name: string, type: Routine['type'] = 'push', status: 'active' | 'archived' = 'active'): Routine {
  return {
    id,
    name,
    type,
    status,
    exerciseAssignments: [],
    createdAt: 0,
    updatedAt: 0,
  };
}

function makeLog(id: string, routineId: string, date: string, complete = true): SessionLog {
  return {
    id,
    routineId,
    date,
    sets: {},
    routineSnapshot: { name: routineId, type: 'push' },
    exerciseSnapshots: {},
    complete,
    durationMinutes: 45,
  };
}

describe('ProgramSchedule Pure Resolver (WP3)', () => {
  const push = makeRoutine('r-push', 'Push');
  const pull = makeRoutine('r-pull', 'Pull', 'pull');
  const legs = makeRoutine('r-legs', 'Legs', 'lower');
  const rest = makeRoutine('r-rest', 'Rest', 'rest');
  const archivedRoutine = makeRoutine('r-arch', 'Old Split', 'upper', 'archived');
  const routines = [push, pull, legs, rest, archivedRoutine];

  it('never resolves an archived or missing program as active', () => {
    const active: TrainingProgram = {
      id: 'p1',
      name: 'P1',
      routineIds: ['r-push'],
      schedule: { mode: 'weekly', days: [] },
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
    };
    const archived: TrainingProgram = { ...active, id: 'p2', status: 'archived' };

    expect(resolveActiveProgram([active, archived], 'p1')?.id).toBe('p1');
    expect(resolveActiveProgram([active, archived], 'p2')).toBeNull();
    expect(resolveActiveProgram([active, archived], 'missing')).toBeNull();
    expect(resolveActiveProgram([active, archived], null)).toBeNull();
  });

  it('resolves every position in an arbitrary-length rotation cycle across month/year boundaries', () => {
    const anchor = '2025-12-30';
    expect(getRotationPositionForDate(anchor, 4, '2025-12-30')).toBe(1);
    expect(getRotationPositionForDate(anchor, 4, '2025-12-31')).toBe(2);
    expect(getRotationPositionForDate(anchor, 4, '2026-01-01')).toBe(3);
    expect(getRotationPositionForDate(anchor, 4, '2026-01-02')).toBe(4);
    expect(getRotationPositionForDate(anchor, 4, '2026-01-03')).toBe(1);
    expect(getRotationPositionForDate(anchor, 4, 'not-a-date')).toBe(0);
  });

  it('handles non-8 rotation cycles cleanly in strict_calendar and carry_forward modes', () => {
    const program4Day: TrainingProgram = {
      id: 'prog-4',
      name: '4-Day Rotation',
      routineIds: ['r-push', 'r-pull', 'r-legs', 'r-rest'],
      schedule: {
        mode: 'rotation',
        anchorDate: '2026-03-01',
        cycleLength: 4,
        progressionMode: 'strict_calendar',
        slots: [
          { position: 1, kind: 'routine', routineId: 'r-push' },
          { position: 2, kind: 'routine', routineId: 'r-pull' },
          { position: 3, kind: 'routine', routineId: 'r-legs' },
          { position: 4, kind: 'rest', routineId: 'r-rest', label: 'Rest' },
        ],
      },
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
    };

    const strictResolver = buildProgramScheduleResolver({
      program: program4Day,
      routines,
      logsByDate: [makeLog('l1', 'r-push', '2026-03-01')],
      referenceToday: '2026-03-05',
    });

    // Strict calendar: missing Pull on 03-02 & Legs on 03-03 still makes 03-05 Day 1 (Push)
    expect(strictResolver.getDayState('2026-03-02')?.expectedRoutine?.id).toBe('r-pull');
    expect(strictResolver.getDayState('2026-03-04')?.isScheduledRest).toBe(true);
    expect(strictResolver.getDayState('2026-03-05')?.expectedRoutine?.id).toBe('r-push');

    // Carry-forward: missing Pull on 03-02 carries Pull forward to 03-05 without resetting anchor
    const carryProg: TrainingProgram = {
      ...program4Day,
      schedule: {
        ...(program4Day.schedule as Extract<TrainingProgram['schedule'], { mode: 'rotation' }>),
        progressionMode: 'carry_forward',
      },
    };
    const carryResolver = buildProgramScheduleResolver({
      program: carryProg,
      routines,
      logsByDate: [makeLog('l1', 'r-push', '2026-03-01')],
      referenceToday: '2026-03-05',
    });
    expect(carryResolver.getDayState('2026-03-05')?.expectedRoutine?.id).toBe('r-pull');
    expect(carryResolver.effectiveAnchorDate).toBe('2026-03-01');
  });

  it('handles out-of-order rotation sessions without conflicting schedule states', () => {
    const prog: TrainingProgram = {
      id: 'prog-3',
      name: 'PPL',
      routineIds: ['r-push', 'r-pull', 'r-legs'],
      schedule: {
        mode: 'rotation',
        anchorDate: '2026-04-01',
        cycleLength: 3,
        progressionMode: 'carry_forward',
        slots: [
          { position: 1, kind: 'routine', routineId: 'r-push' },
          { position: 2, kind: 'routine', routineId: 'r-pull' },
          { position: 3, kind: 'routine', routineId: 'r-legs' },
        ],
      },
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
    };

    const resolver = buildProgramScheduleResolver({
      program: prog,
      routines,
      // User logged Legs (pos 3) on day 1 instead of Push
      logsByDate: [makeLog('l1', 'r-legs', '2026-04-01')],
      referenceToday: '2026-04-02',
    });

    expect(resolver.getDayState('2026-04-01')?.schedulePosition).toBe(1);
    // Advances deterministically after pos 3 -> pos 1
    expect(resolver.getDayState('2026-04-02')?.expectedRoutine?.id).toBe('r-push');
  });

  it('resolves weekly schedules, unassigned days, repeated routines, and independent occurrences', () => {
    // 2026-03-02 is Monday (weekday 1), 2026-03-08 is Sunday (weekday 0)
    const weeklyProg: TrainingProgram = {
      id: 'prog-wk',
      name: 'Upper/Lower Weekly',
      routineIds: ['r-push', 'r-pull', 'r-legs'],
      schedule: {
        mode: 'weekly',
        days: [
          { weekday: 0, kind: 'rest', label: 'Sunday Rest' },
          { weekday: 1, kind: 'routine', routineId: 'r-push' }, // Mon
          { weekday: 2, kind: 'unassigned' }, // Tue intentionally unassigned
          { weekday: 3, kind: 'routine', routineId: 'r-pull' }, // Wed
          { weekday: 4, kind: 'recovery', label: 'Active Recovery' }, // Thu
          { weekday: 5, kind: 'routine', routineId: 'r-push' }, // Fri (same routine repeated)
          { weekday: 6, kind: 'routine', routineId: 'r-legs' }, // Sat
        ],
      },
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
    };

    const resolver = buildProgramScheduleResolver({
      program: weeklyProg,
      routines,
      // Missed Monday Push; completed Friday Push & Wednesday Pull
      logsByDate: [
        makeLog('l-wed', 'r-pull', '2026-03-04'),
        makeLog('l-fri', 'r-push', '2026-03-06'),
      ],
      referenceToday: '2026-03-08',
    });

    // Tuesday unassigned does NOT infer Monday's missed Push
    const tue = resolver.getDayState('2026-03-03');
    expect(tue?.kind).toBe('unassigned');
    expect(tue?.expectedRoutine).toBeUndefined();
    expect(tue?.isExpectedTrainingDay).toBe(false);

    // Thursday recovery is scheduled rest
    expect(resolver.getDayState('2026-03-05')?.isScheduledRest).toBe(true);

    // Adherence treats Monday Push and Friday Push as independent occurrences
    const occurrences = resolver.getAdherenceOccurrences('2026-03-02', '2026-03-08');
    expect(occurrences).toHaveLength(4); // Mon, Wed, Fri, Sat
    expect(occurrences[0]).toMatchObject({ dateStr: '2026-03-02', routineId: 'r-push', completed: false });
    expect(occurrences[1]).toMatchObject({ dateStr: '2026-03-04', routineId: 'r-pull', completed: true });
    expect(occurrences[2]).toMatchObject({ dateStr: '2026-03-06', routineId: 'r-push', completed: true });
    expect(occurrences[3]).toMatchObject({ dateStr: '2026-03-07', routineId: 'r-legs', completed: false });
    expect(occurrences[0].occurrenceId).not.toBe(occurrences[2].occurrenceId);

    // Invalid date safely returns null
    expect(resolver.getDayState('2026-02-31')).toBeNull();
  });

  it('validates missing and archived routine references without throwing', () => {
    const brokenProg: TrainingProgram = {
      id: 'p-broken',
      name: 'Broken',
      routineIds: ['missing-id', 'r-arch'],
      schedule: {
        mode: 'rotation',
        anchorDate: 'invalid-date',
        cycleLength: 2,
        slots: [
          { position: 1, kind: 'routine', routineId: 'missing-id' },
          { position: 2, kind: 'routine', routineId: 'r-arch' },
        ],
      },
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
    };

    const validation = validateProgramSchedule(brokenProg, routines);
    expect(validation.valid).toBe(false);
    expect(validation.missingRoutineIds).toContain('missing-id');
    expect(validation.archivedRoutineIds).toContain('r-arch');

    const resolver = buildProgramScheduleResolver({
      program: brokenProg,
      routines,
      referenceToday: '2026-03-01',
    });
    expect(resolver.getDayState('2026-03-01')?.missingRoutineReference).toBe(true);
    expect(resolver.getDayState('2026-03-01')?.expectedRoutine).toBeUndefined();
    expect(
      getScheduleOccurrenceId('p1', { mode: 'weekly', days: [] }, '2026-03-01', 0)
    ).toBe('week:p1:wd0:2026-03-01');
  });
});
