import { describe, it, expect } from 'vitest';
import { Routine, SessionLog } from '../types/fitness';
import { INITIAL_ROUTINES, createInitialProgram } from '../types/initialData';
import { getCycleDay, getAdjustedCycleStart } from '../utils/fitnessCalculations';
import {
  buildFitnessIndex,
  selectTimeRangeAnalytics,
} from '../utils/fitnessDerivedSelectors';
import { buildProgramScheduleResolver } from '../utils/programSchedule';
import { makeTestSessionLog } from './testFixtures';

describe('Recovery Day & Carry-Forward Cycle Advancement Regression Suite', () => {
  const routines: Routine[] = INITIAL_ROUTINES;
  const routineMap = new Map<string, Routine>(routines.map((r) => [r.id, r]));

  // Cycle start anchor: 2026-10-01
  const cycleStart = '2026-10-01';
  const activeProgram = createInitialProgram(cycleStart);

  const makeLog = (id: string, routineId: string, date: string, complete = true, durationMinutes = 45): SessionLog => {
    const routine = routineMap.get(routineId);
    return makeTestSessionLog({
      id,
      routineId,
      routineSnapshot: routine ? { name: routine.name, type: routine.type } : { name: routineId, type: 'custom' },
      date,
      complete,
      durationMinutes,
      sets: {},
    });
  };

  const resolveSchedule = (index: ReturnType<typeof buildFitnessIndex>, referenceToday: Date | string, anchor = cycleStart) =>
    buildProgramScheduleResolver({
      program: anchor === cycleStart ? activeProgram : createInitialProgram(anchor),
      routines: routineMap,
      logsByDate: index.logsByDate,
      referenceToday,
    });

  const fullCycleThroughDay3Logs: SessionLog[] = [
    makeLog('log-1', 'push-a', '2026-10-01'),
    makeLog('log-2', 'pull-a', '2026-10-02'),
    makeLog('log-3', 'hybrid-a', '2026-10-03'),
  ];

  const fullCycleThroughDay7Logs: SessionLog[] = [
    ...fullCycleThroughDay3Logs,
    // Day 4 (2026-10-04) is Recovery: no log required
    makeLog('log-5', 'push-b', '2026-10-05'),
    makeLog('log-6', 'pull-b', '2026-10-06'),
    makeLog('log-7', 'hybrid-b', '2026-10-07'),
  ];

  it('1. Day 3 → Day 4: Hybrid Day A transitions naturally to Recovery Day tomorrow', () => {
    const index3 = buildFitnessIndex(fullCycleThroughDay3Logs, new Map(), '2026-10-03');
    const day3State = resolveSchedule(index3, '2026-10-03').getDayState('2026-10-03');
    expect(day3State?.effectivePosition).toBe(3);
    expect(day3State?.expectedRoutine?.badge).toBe('DAY 3 · HYBRID A');

    const index4 = buildFitnessIndex(fullCycleThroughDay3Logs, new Map(), '2026-10-04');
    const day4State = resolveSchedule(index4, '2026-10-04').getDayState('2026-10-04');
    expect(day4State?.effectivePosition).toBe(4);
    expect(day4State?.isScheduledRest).toBe(true);
    expect(day4State?.expectedRoutine?.badge).toBe('DAY 4 · REST');
    expect(day4State?.expectedRoutine?.type).toBe('rest');
  });

  it('2. Day 4 → Day 5 without a Recovery log: advances to Push Day B without any log on Day 4', () => {
    const index = buildFitnessIndex(fullCycleThroughDay3Logs, new Map(), '2026-10-05');
    const resolver = resolveSchedule(index, '2026-10-05');

    const day5State = resolver.getDayState('2026-10-05');
    expect(day5State?.effectivePosition).toBe(5);
    expect(day5State?.expectedRoutine?.badge).toBe('DAY 5 · PUSH B');
    expect(day5State?.expectedRoutine?.type).toBe('push');

    const todaySession = resolver.getNextScheduledSession('2026-10-05');
    expect(todaySession?.routine?.badge).toBe('DAY 5 · PUSH B');
  });

  it('3. Day 7 → Day 8: Hybrid Day B transitions naturally to Recovery Day tomorrow', () => {
    const index7 = buildFitnessIndex(fullCycleThroughDay7Logs, new Map(), '2026-10-07');
    const day7State = resolveSchedule(index7, '2026-10-07').getDayState('2026-10-07');
    expect(day7State?.effectivePosition).toBe(7);
    expect(day7State?.expectedRoutine?.badge).toBe('DAY 7 · HYBRID B');

    const index8 = buildFitnessIndex(fullCycleThroughDay7Logs, new Map(), '2026-10-08');
    const day8State = resolveSchedule(index8, '2026-10-08').getDayState('2026-10-08');
    expect(day8State?.effectivePosition).toBe(8);
    expect(day8State?.isScheduledRest).toBe(true);
    expect(day8State?.expectedRoutine?.badge).toBe('DAY 8 · REST');
    expect(day8State?.expectedRoutine?.type).toBe('rest');
  });

  it('4. Day 8 → Day 1: Recovery Day naturally wraps cycle to Push Day A without a log on Day 8', () => {
    const index = buildFitnessIndex(fullCycleThroughDay7Logs, new Map(), '2026-10-09');
    const resolver = resolveSchedule(index, '2026-10-09');

    const day1State = resolver.getDayState('2026-10-09');
    expect(day1State?.effectivePosition).toBe(1);
    expect(day1State?.expectedRoutine?.badge).toBe('DAY 1 · PUSH A');
    expect(day1State?.expectedRoutine?.type).toBe('push');

    const todaySession = resolver.getNextScheduledSession('2026-10-09');
    expect(todaySession?.routine?.badge).toBe('DAY 1 · PUSH A');
  });

  it('5. Skip opening on Day 4 completely → Day 5 still resolves once Days 1–3 are completed', () => {
    const index = buildFitnessIndex(fullCycleThroughDay3Logs, new Map(), '2026-10-05');
    const resolver = resolveSchedule(index, '2026-10-05');

    expect(resolver.getDayState('2026-10-05')?.effectivePosition).toBe(5);
    expect(resolver.getNextScheduledSession('2026-10-05')?.routine?.badge).toBe('DAY 5 · PUSH B');
  });

  it('6. Skip opening on Day 8 completely → Day 1 wraps cleanly once Days 1–7 are completed', () => {
    const index = buildFitnessIndex(fullCycleThroughDay7Logs, new Map(), '2026-10-09');
    const resolver = resolveSchedule(index, '2026-10-09');

    expect(resolver.getDayState('2026-10-09')?.effectivePosition).toBe(1);
    expect(resolver.getNextScheduledSession('2026-10-09')?.routine?.badge).toBe('DAY 1 · PUSH A');
  });

  it('7. Bonus workout between core days and on missed training days never alters the core cycle', () => {
    // User completed Days 1..3, then did a bonus session on Recovery Day 4 (2026-10-04)
    const logs: SessionLog[] = [
      ...fullCycleThroughDay3Logs,
      makeLog('log-bonus', 'date-night', '2026-10-04', true, 30),
    ];
    const index4 = buildFitnessIndex(logs, new Map(), '2026-10-04');
    const day4State = resolveSchedule(index4, '2026-10-04').getDayState('2026-10-04');
    expect(day4State?.effectivePosition).toBe(4);
    expect(day4State?.expectedRoutine?.badge).toBe('DAY 4 · REST');

    const index5 = buildFitnessIndex(logs, new Map(), '2026-10-05');
    const day5State = resolveSchedule(index5, '2026-10-05').getDayState('2026-10-05');
    expect(day5State?.effectivePosition).toBe(5);
    expect(day5State?.expectedRoutine?.badge).toBe('DAY 5 · PUSH B');

    // Bonus workout on Day 1 (when Push A was missed) does NOT advance Push A to Pull A
    const bonusOnTrainingLogs: SessionLog[] = [
      makeLog('log-bonus-1', 'date-night', '2026-10-01', true, 30),
    ];
    const indexBonusTraining = buildFitnessIndex(bonusOnTrainingLogs, new Map(), '2026-10-02');
    const resolverBonusTraining = resolveSchedule(indexBonusTraining, '2026-10-02');
    expect(resolverBonusTraining.getDayState('2026-10-02')?.effectivePosition).toBe(1);
    expect(resolverBonusTraining.getNextScheduledSession('2026-10-02')?.routine?.id).toBe('push-a');
  });

  it('8. Reloading the app on the day after Recovery resolves Day 5; missing a training day carries it forward', () => {
    const indexAfterRecovery = buildFitnessIndex(fullCycleThroughDay3Logs, new Map(), '2026-10-05');
    const resolverAfterRecovery = resolveSchedule(indexAfterRecovery, '2026-10-05');
    expect(resolverAfterRecovery.getDayState('2026-10-05')?.effectivePosition).toBe(5);
    expect(resolverAfterRecovery.getNextScheduledSession('2026-10-05')?.routine?.badge).toBe('DAY 5 · PUSH B');

    // Now Push B is missed on 2026-10-05 -> reloading on 2026-10-06 MUST carry forward Push B
    const indexAfterMissedPushB = buildFitnessIndex(fullCycleThroughDay3Logs, new Map(), '2026-10-06');
    const resolverAfterMissedPushB = resolveSchedule(indexAfterMissedPushB, '2026-10-06');
    expect(resolverAfterMissedPushB.getDayState('2026-10-06')?.effectivePosition).toBe(5);
    expect(resolverAfterMissedPushB.getNextScheduledSession('2026-10-06')?.routine?.badge).toBe('DAY 5 · PUSH B');
  });

  it('9. Missed Push A carries forward across consecutive days and advances to Pull A once completed without rewriting history', () => {
    // Miss Day 1 (2026-10-01) and Day 2 (2026-10-02): Day 3 (2026-10-03) still expects Push A
    const emptyIdx = buildFitnessIndex([], new Map(), '2026-10-03');
    expect(resolveSchedule(emptyIdx, '2026-10-03').getDayState('2026-10-03')?.effectivePosition).toBe(1);

    // Complete Push A on 2026-10-03 (two days late)
    const latePushALogs: SessionLog[] = [
      makeLog('late-1', 'push-a', '2026-10-03'),
    ];
    const idxOn04 = buildFitnessIndex(latePushALogs, new Map(), '2026-10-04');
    const resolverOn04 = resolveSchedule(idxOn04, '2026-10-04');
    // Tomorrow (2026-10-04) advances to Pull A (Day 2)
    expect(resolverOn04.getDayState('2026-10-04')?.effectivePosition).toBe(2);
    expect(resolverOn04.getNextScheduledSession('2026-10-04')?.routine?.id).toBe('pull-a');

    // Historical dates 2026-10-01 and 2026-10-02 remain deterministically Push A (missed), NOT rewritten
    expect(resolverOn04.getDayState('2026-10-01')?.schedulePosition).toBe(1);
    expect(resolverOn04.getDayState('2026-10-02')?.schedulePosition).toBe(1);
  });

  it('10. Incomplete session logs never advance the core cycle', () => {
    const incompleteLogs: SessionLog[] = [
      makeLog('inc-1', 'push-a', '2026-10-01', false, 20),
    ];
    const index = buildFitnessIndex(incompleteLogs, new Map(), '2026-10-02');
    const resolver = resolveSchedule(index, '2026-10-02');
    expect(resolver.getDayState('2026-10-02')?.effectivePosition).toBe(1);
    expect(resolver.getNextScheduledSession('2026-10-02')?.routine?.id).toBe('push-a');
  });

  it('11. Historical date projections remain deterministic regardless of today completions', () => {
    const baseLogs: SessionLog[] = [
      makeLog('log-1', 'push-a', '2026-10-01'),
      // 2026-10-02 missed Pull A
    ];
    const todayPendingIdx = buildFitnessIndex(baseLogs, new Map(), '2026-10-03');
    const histBefore = resolveSchedule(todayPendingIdx, '2026-10-03').getDayState('2026-10-02')?.schedulePosition;
    expect(histBefore).toBe(2);

    // Completing Push B (out-of-order) today on 2026-10-03 does NOT rewrite 2026-10-01 or 2026-10-02
    const afterOutOfOrderIdx = buildFitnessIndex(
      [...baseLogs, makeLog('log-3', 'push-b', '2026-10-03')],
      new Map(),
      '2026-10-03'
    );
    const resolverAfter = resolveSchedule(afterOutOfOrderIdx, '2026-10-03');
    expect(resolverAfter.getDayState('2026-10-01')?.schedulePosition).toBe(1);
    expect(resolverAfter.getDayState('2026-10-02')?.schedulePosition).toBe(2);
    // Today carries Push B (5) as effectivePosition and tomorrow projects Pull B (6)
    expect(resolverAfter.getDayState('2026-10-03')?.effectivePosition).toBe(5);
    expect(resolverAfter.getDayState('2026-10-04')?.schedulePosition).toBe(6);
  });

  it('12. Pure calendar position helper getCycleDay remains intact for modulo calendar math', () => {
    expect(getCycleDay(cycleStart, '2026-10-01')).toBe(1);
    expect(getCycleDay(cycleStart, '2026-10-02')).toBe(2);
    expect(getCycleDay(cycleStart, '2026-10-03')).toBe(3);
    expect(getCycleDay(cycleStart, '2026-10-04')).toBe(4);
    expect(getCycleDay(cycleStart, '2026-10-05')).toBe(5);
    expect(getCycleDay(cycleStart, '2026-10-06')).toBe(6);
    expect(getCycleDay(cycleStart, '2026-10-07')).toBe(7);
    expect(getCycleDay(cycleStart, '2026-10-08')).toBe(8);
  });

  it('Acceptance Criterion 1: If the app shows "DAY 4 · REST" today, open tomorrow without logging today → "DAY 5 · PUSH B"', () => {
    const today = '2026-10-04';
    const tomorrow = '2026-10-05';

    const idxToday = buildFitnessIndex(fullCycleThroughDay3Logs, new Map(), today);
    const todayState = resolveSchedule(idxToday, today).getDayState(today);
    expect(todayState?.expectedRoutine?.badge).toBe('DAY 4 · REST');

    const idxTomorrow = buildFitnessIndex(fullCycleThroughDay3Logs, new Map(), tomorrow);
    const tomorrowState = resolveSchedule(idxTomorrow, tomorrow).getDayState(tomorrow);
    expect(tomorrowState?.expectedRoutine?.badge).toBe('DAY 5 · PUSH B');
  });

  it('Acceptance Criterion 2: If the app shows "DAY 8 · REST" today, open tomorrow without logging today → "DAY 1 · PUSH A"', () => {
    const today = '2026-10-08';
    const tomorrow = '2026-10-09';

    const idxToday = buildFitnessIndex(fullCycleThroughDay7Logs, new Map(), today);
    const todayState = resolveSchedule(idxToday, today).getDayState(today);
    expect(todayState?.expectedRoutine?.badge).toBe('DAY 8 · REST');

    const idxTomorrow = buildFitnessIndex(fullCycleThroughDay7Logs, new Map(), tomorrow);
    const tomorrowState = resolveSchedule(idxTomorrow, tomorrow).getDayState(tomorrow);
    expect(tomorrowState?.expectedRoutine?.badge).toBe('DAY 1 · PUSH A');
  });

  it('Manual realignment: Completing an out-of-order core workout realigns cycleStart appropriately', () => {
    const refDate = '2026-10-04';
    const adjustedStart = getAdjustedCycleStart(1, refDate);
    expect(adjustedStart).toBe('2026-10-04');

    const idxAfter = buildFitnessIndex(
      [makeLog('realign-1', 'push-a', refDate, true, 40)],
      new Map(),
      '2026-10-05'
    );
    const resolverAfter = resolveSchedule(idxAfter, '2026-10-05', adjustedStart);
    expect(resolverAfter.getDayState('2026-10-04')?.schedulePosition).toBe(1);
    expect(resolverAfter.getDayState('2026-10-05')?.effectivePosition).toBe(2);
  });

  it('Selector & Analytics cross-surface consistency under carry-forward', () => {
    // Missed Day 2 (2026-10-02) after completing Day 1 (2026-10-01); today is 2026-10-03
    const logs: SessionLog[] = [
      makeLog('log-1', 'push-a', '2026-10-01'),
    ];
    const testNow = new Date(2026, 9, 3, 12, 0, 0); // 2026-10-03
    const index = buildFitnessIndex(logs, new Map(), testNow);
    const resolver = resolveSchedule(index, testNow);

    // Today carries forward Day 2 (Pull A)
    expect(resolver.getDayState('2026-10-03')?.effectivePosition).toBe(2);
    expect(resolver.getNextScheduledSession(testNow)?.routine?.id).toBe('pull-a');
    expect(resolver.getDayState('2026-10-03')?.schedulePosition).toBe(2);

    // Adherence: 2026-10-01 completed (1), 2026-10-02 missed (1), 2026-10-03 pending today => 50%
    const analytics = selectTimeRangeAnalytics(
      index,
      routineMap,
      undefined,
      '7d',
      cycleStart,
      undefined,
      testNow,
      { activeProgram, routines: routineMap }
    );
    expect(analytics.completedScheduledCore).toBe(1);
    expect(analytics.missedPastCoreDays).toBe(1);
    expect(analytics.isTodayCorePending).toBe(true);
    expect(analytics.adherencePct).toBe(50);
    expect(analytics.currentStreak).toBe(0);
  });
});
