// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MuscleBalanceRecovery } from '../components/MuscleBalanceRecovery';
import { FitnessDerivedContext } from '../context/FitnessDerivedContext';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { SessionLog } from '../types/fitness';
import { makeTestExercise, makeTestSessionLog } from './testFixtures';

describe('MuscleBalanceRecovery Component UI & Interaction Suite', () => {
  let container: HTMLDivElement;
  let root: Root;
  const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function renderWithIndex(index: any, props: { startDate: string; endDate: string; referenceDate: string | Date }) {
    act(() => {
      root.render(
        <FitnessDerivedContext.Provider value={{ index } as any}>
          <MuscleBalanceRecovery
            startDate={props.startDate}
            endDate={props.endDate}
            timeRangeLabel="Last 14 Days"
            referenceDate={props.referenceDate}
          />
        </FitnessDerivedContext.Provider>
      );
    });
  }

  it('renders clean dash and empty state when 0 eligible sets exist', () => {
    const emptyIndex = buildFitnessIndex([], defsMap, '2026-04-14');
    renderWithIndex(emptyIndex, { startDate: '2026-04-01', endDate: '2026-04-14', referenceDate: '2026-04-14' });

    // Coverage should show dash, not "0 / 0 sets (100%)"
    expect(container.textContent).toContain('Mapped-set coverage:');
    expect(container.textContent).toContain('—');
    expect(container.textContent).not.toContain('0 / 0 sets (100%)');

    // Card 1 empty state message
    expect(container.textContent).toContain('No eligible completed sets recorded in this period.');

    // Card 2 zero-stimulus peak and empty state
    expect(container.textContent).toContain('No recent stimulus recorded in the 14-day window.');
    expect(container.textContent).toContain('No recent stimulus');
  });

  it('differentiates when completed sets exist but all are unclassified', () => {
    // Custom exercise with uninformative target
    const customDef = makeTestExercise({
      id: 'cust_unknown',
      name: 'Unknown Move',
      target: 'Unknown',
      primaryMuscles: [],
      secondaryMuscles: [],
    });
    const customDefsMap = createExerciseDefinitionMap([customDef]);

    const log: SessionLog = makeTestSessionLog({
      id: 'log-unclass',
      routineId: 'w',
      date: '2026-04-10',
      complete: true,
      durationMinutes: 30,
      sets: {
        cust_unknown: [{ id: 's1', weight: '50', reps: '10', done: true }],
      },
    });

    const index = buildFitnessIndex([log], customDefsMap, '2026-04-14');
    renderWithIndex(index, { startDate: '2026-04-01', endDate: '2026-04-14', referenceDate: '2026-04-14' });

    // Completed sets exist, but 0 attribution
    expect(container.textContent).toContain('Completed sets exist, but no muscle attribution could be assigned.');
    expect(container.textContent).not.toContain('No eligible completed sets recorded');
  });

  it('toggles coverage breakdown details and explains mapping limitation', () => {
    const log: SessionLog = makeTestSessionLog({
      id: 'log-curated',
      routineId: 'w',
      date: '2026-04-10',
      complete: true,
      durationMinutes: 30,
      sets: {
        e1: [{ id: 's1', weight: '60', reps: '10', done: true }], // Incline DB Press (Curated)
      },
    });

    const index = buildFitnessIndex([log], defsMap, '2026-04-14');
    renderWithIndex(index, { startDate: '2026-04-01', endDate: '2026-04-14', referenceDate: '2026-04-14' });

    // Before clicking Details
    expect(container.textContent).not.toContain('Curated:');
    expect(container.textContent).toContain('WSE is an estimate; one completed set can contribute to multiple muscles.');

    // Share bars must track actual sharePercent (Chest 1.0 / 2.0 = 50.0%), never inflated to 100%
    const chestBar = container.querySelector('[role="progressbar"][aria-label*="Chest muscle stimulus share"]') as HTMLElement | null;
    expect(chestBar).toBeTruthy();
    expect(Number(chestBar?.getAttribute('aria-valuenow'))).toBeCloseTo(50, 1);

    // Click consolidated method and workload details toggle button
    const detailsBtn = container.querySelector('button[aria-label="Toggle method and workload details"]') as HTMLButtonElement;
    expect(detailsBtn).toBeDefined();

    act(() => {
      detailsBtn.click();
    });

    // Breakdown is now visible, including explicit role weights (1.00 / 0.50 / 0.25 WSE) & 7D/14D/28D raw WSE
    expect(container.textContent).toContain('Curated:');
    expect(container.textContent).toContain('Inferred:');
    expect(container.textContent).toContain('Unclassified:');
    expect(container.textContent).toContain('1.00 WSE');
    expect(container.textContent).toContain('0.50 WSE');
    expect(container.textContent).toContain('0.25 WSE');
    expect(container.textContent).toContain(
      'Mapped-set coverage measures how many eligible sets could be mapped to muscles; it does not measure the accuracy of the underlying biomechanical mapping.'
    );
    expect(container.textContent).toContain('7D Raw WSE');
    expect(container.textContent).toContain('14D Raw WSE');
    expect(container.textContent).toContain('28D Raw WSE');

    // Click Hide button
    act(() => {
      detailsBtn.click();
    });
    expect(container.textContent).not.toContain('Curated:');
  });

  it('toggles between top 6 ranked and all 15 anatomical groups', () => {
    const log: SessionLog = makeTestSessionLog({
      id: 'log-multi',
      routineId: 'w',
      date: '2026-04-10',
      complete: true,
      durationMinutes: 45,
      sets: {
        e1: [{ id: 's1', weight: '60', reps: '10', done: true }], // chest, front_delts, triceps
        e7: [{ id: 's2', weight: '50', reps: '10', done: true }], // lats, upper_back, biceps
        e14: [{ id: 's3', weight: '30', reps: '10', done: true }], // quads, glutes
      },
    });

    const index = buildFitnessIndex([log], defsMap, '2026-04-14');
    renderWithIndex(index, { startDate: '2026-04-01', endDate: '2026-04-14', referenceDate: '2026-04-14' });

    // Initial state: top 6 visible on both Stimulus and Recent Workload cards
    expect(container.textContent).toContain('View All (15 Anatomical Groups)');
    expect(container.textContent).toContain('View All (15)');
    expect(container.textContent).toContain('Percentages show each muscle’s share of total attributed WSE; WSE is an estimate; one completed set can contribute to multiple muscles.');
    expect(container.textContent).toContain('Recency-weighted workload indicator only (not physiological recovery, readiness, fatigue, or injury risk).');

    // Toggle to view all 15 in Estimated Muscle Stimulus card ONLY
    const viewAllBtn = Array.from(container.querySelectorAll('button')).find(b =>
      b.textContent?.includes('View All (15 Anatomical Groups)')
    ) as HTMLButtonElement;
    expect(viewAllBtn).toBeDefined();

    const residualToggleBtn = Array.from(container.querySelectorAll('button')).find(b =>
      b.textContent?.trim() === 'View All (15)'
    ) as HTMLButtonElement;
    expect(residualToggleBtn).toBeDefined();

    act(() => {
      viewAllBtn.click();
    });

    // Stimulus card expanded; Recent Workload Estimate stays independently collapsed at Top 6
    expect(container.textContent).toContain('Show Top 6');
    expect(container.textContent).toContain('(0 exposure)');
    expect(container.textContent).toContain('Calves');
    expect(residualToggleBtn.getAttribute('aria-expanded')).toBe('false');

    // Expand Recent Workload Estimate independently -> shows all 15 residual muscles (ranked #1..#15)
    act(() => {
      residualToggleBtn.click();
    });
    expect(residualToggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('#15');

    // Toggle Stimulus card back to Top 6 -> Recent Workload remains expanded independently
    act(() => {
      viewAllBtn.click();
    });
    expect(container.textContent).toContain('View All (15 Anatomical Groups)');
    expect(residualToggleBtn.getAttribute('aria-expanded')).toBe('true');
  });

  it('displays residual stimulus with 2-decimal precision and authoritative peak label', () => {
    const log: SessionLog = makeTestSessionLog({
      id: 'log-bench',
      routineId: 'w',
      date: '2026-04-14', // Day 0 relative to referenceDate 2026-04-14
      complete: true,
      durationMinutes: 30,
      sets: {
        e5: [{ id: 's1', weight: '20', reps: '10', done: true }], // Triceps (1.0 WSE)
      },
    });

    const index = buildFitnessIndex([log], defsMap, '2026-04-14');
    renderWithIndex(index, { startDate: '2026-04-01', endDate: '2026-04-14', referenceDate: '2026-04-14' });

    // Residual score displayed with 2 decimals and clear Residual WSE unit
    expect(container.textContent).toContain('1.00 Residual WSE');
    expect(container.textContent).toContain('Bars scaled relative to highest residual');

    // Peak label shows authoritative top muscle
    expect(container.textContent).toContain('Peak: Triceps');
    expect(container.textContent).not.toContain('No recent stimulus');
  });

  it('preserves small positive residual values and displays peak rather than zero-stimulus empty state', () => {
    // 1 set trained 13 days ago: small residual stimulus (~0.0028 WSE)
    // Rounds to 0.00 for display, but hasAnyResidual is true and Peak is identified
    const logSmall: SessionLog = makeTestSessionLog({
      id: 'log-small-residual',
      routineId: 'w',
      date: '2026-04-01', // Day 13 relative to 2026-04-14
      complete: true,
      durationMinutes: 30,
      sets: {
        e4: [{ id: 's1', weight: '10', reps: '12', done: true }], // e4 is Cable Lateral Raise: side_delts (primary)
      },
    });

    const index = buildFitnessIndex([logSmall], defsMap, '2026-04-14');
    renderWithIndex(index, { startDate: '2026-04-01', endDate: '2026-04-14', referenceDate: '2026-04-14' });

    // Must NOT show "No recent stimulus recorded in the 14-day window"
    expect(container.textContent).not.toContain('No recent stimulus recorded in the 14-day window.');

    // Peak footer must identify the muscle with residual stimulus
    expect(container.textContent).toContain('Peak: Side Delts');
    expect(container.textContent).not.toContain('No recent stimulus');

    // Displayed value rounds to 0.00 Residual WSE
    expect(container.textContent).toContain('0.00 Residual WSE');
  });

  it('enforces component contract requiring explicit referenceDate without silent fallbacks', () => {
    const emptyIndex = buildFitnessIndex([], defsMap, '2026-04-14');

    // Supports explicit Date instance
    renderWithIndex(emptyIndex, {
      startDate: '2026-04-01',
      endDate: '2026-04-14',
      referenceDate: new Date('2026-04-14T00:00:00Z'),
    });
    expect(container.textContent).toContain('No recent stimulus');

    // Rejects invalid date string by throwing RangeError via deterministic selector contract
    expect(() => {
      renderWithIndex(emptyIndex, {
        startDate: '2026-04-01',
        endDate: '2026-04-14',
        referenceDate: 'invalid-date',
      });
    }).toThrow(RangeError);
  });
});
