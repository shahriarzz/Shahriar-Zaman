import { Page } from '@playwright/test';
import { waitForAppReady } from '../helpers/emulatorE2E';

export const VIEWPORT_WIDTHS = [320, 360, 390, 428, 768, 1024, 1280] as const;
export const MOBILE_AUDIT_WIDTHS = [320, 360, 390, 428] as const;
export const FROZEN_NOW_ISO = '2026-10-15T12:00:00.000Z';

export async function installFrozenClock(page: Page, isoDate = FROZEN_NOW_ISO): Promise<void> {
  const fixedMs = new Date(isoDate).getTime();
  await page.addInitScript((ts: number) => {
    const RealDate = window.Date;
    class FrozenDate extends RealDate {
      constructor(...args: any[]) {
        if (args.length === 0) {
          super(ts);
        } else {
          // @ts-expect-error variadic Date forwarding
          super(...args);
        }
      }
      static now(): number {
        return ts;
      }
    }
    window.Date = FrozenDate as DateConstructor;
  }, fixedMs);
}

/**
 * Waits for finite Web Animations (including Framer Motion entrance/layout transitions)
 * to finish and flushes paint frames without relying on fixed arbitrary sleeps.
 */
export async function waitForAnimationsToSettle(page: Page, rootSelector?: string): Promise<void> {
  await page.evaluate(async (sel) => {
    const scopeEl = sel ? document.querySelector(sel) : document;
    const finiteFinishedPromises: Promise<unknown>[] = [];

    if (typeof document.getAnimations === 'function') {
      const animations = document.getAnimations();
      for (const anim of animations) {
        if (scopeEl && scopeEl !== document) {
          const target = (anim.effect as KeyframeEffect | null)?.target as Node | null;
          if (target && !scopeEl.contains(target)) {
            continue;
          }
        }
        const computed = anim.effect?.getComputedTiming();
        const iterations = computed?.iterations ?? 1;
        if (Number.isFinite(iterations) && iterations !== Infinity) {
          finiteFinishedPromises.push(anim.finished.catch(() => {}));
        }
      }
    }

    if (finiteFinishedPromises.length > 0) {
      await Promise.allSettled(finiteFinishedPromises);
    }

    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  }, rootSelector ?? null);
}

export async function seedDeterministicTrainingHistory(page: Page): Promise<void> {
  await page.evaluate(() => {
    const raw = window.localStorage.getItem('gl_database_snapshot');
    if (!raw) throw new Error('Expected initialized gl_database_snapshot before seeding');
    const env = JSON.parse(raw);

    const seededLogs = {
      'seed-sep-12': {
        id: 'seed-sep-12',
        workoutId: 'push-a',
        date: '2026-09-12',
        complete: true,
        durationMinutes: 46,
        sets: {
          e1: [
            { id: 's-sep-1', weight: '80', reps: '8', done: true },
            { id: 's-sep-2', weight: '80', reps: '8', done: true },
          ],
          e2: [{ id: 's-sep-3', weight: '24', reps: '10', done: true }],
        },
      },
      'seed-sep-20': {
        id: 'seed-sep-20',
        workoutId: 'pull-a',
        date: '2026-09-20',
        complete: true,
        durationMinutes: 42,
        sets: {
          e7: [
            { id: 's-sep-4', weight: '75', reps: '10', done: true },
            { id: 's-sep-5', weight: '75', reps: '10', done: true },
          ],
        },
      },
      'seed-oct-07': {
        id: 'seed-oct-07',
        workoutId: 'push-a',
        date: '2026-10-07',
        complete: true,
        durationMinutes: 48,
        sets: {
          e1: [
            { id: 's-oct-1', weight: '85', reps: '8', done: true },
            { id: 's-oct-2', weight: '85', reps: '8', done: true },
          ],
          e2: [{ id: 's-oct-3', weight: '26', reps: '10', done: true }],
        },
      },
      'seed-oct-08': {
        id: 'seed-oct-08',
        workoutId: 'pull-a',
        date: '2026-10-08',
        complete: true,
        durationMinutes: 44,
        sets: {
          e7: [
            { id: 's-oct-4', weight: '80', reps: '10', done: true },
            { id: 's-oct-5', weight: '80', reps: '10', done: true },
          ],
        },
      },
      'seed-oct-09': {
        id: 'seed-oct-09',
        workoutId: 'hybrid-a',
        date: '2026-10-09',
        complete: true,
        durationMinutes: 40,
        sets: {
          e14: [{ id: 's-oct-6', weight: '36', reps: '12', done: true }],
        },
      },
      // 2026-10-10 is Day 4 Rest (natural advancement, no log -> '—' Rest)
      // 2026-10-11 is Day 5 Push B logged INCOMPLETE -> '◐' Incomplete
      'seed-oct-11': {
        id: 'seed-oct-11',
        workoutId: 'push-b',
        date: '2026-10-11',
        complete: false,
        durationMinutes: 20,
        sets: {
          e17: [
            { id: 's-oct-7', weight: '70', reps: '10', done: true },
            { id: 's-oct-8', weight: '70', reps: '10', done: false },
          ],
        },
      },
      // 2026-10-12 skipped Day 5 -> '!' Missed
      // 2026-10-13 completed Day 5 Push B -> '✓'
      'seed-oct-13': {
        id: 'seed-oct-13',
        workoutId: 'push-b',
        date: '2026-10-13',
        complete: true,
        durationMinutes: 45,
        sets: {
          e17: [{ id: 's-oct-9', weight: '75', reps: '10', done: true }],
        },
      },
      // 2026-10-14 completed Day 6 Pull B -> '✓'
      // 2026-10-15 (Today) = Day 7 Hybrid B ('·' Scheduled), 2026-10-16 = Day 8 Rest ('—')
      'seed-oct-14': {
        id: 'seed-oct-14',
        workoutId: 'pull-b',
        date: '2026-10-14',
        complete: true,
        durationMinutes: 47,
        sets: {
          e23: [{ id: 's-oct-10', weight: '65', reps: '10', done: true }],
        },
      },
    };

    env.timestamp = Date.now();
    env.data.logs = seededLogs;
    if (Array.isArray(env.data.programs)) {
      env.data.programs = env.data.programs.map((p: any) =>
        p?.schedule?.mode === 'rotation'
          ? { ...p, schedule: { ...p.schedule, anchorDate: '2026-10-07' } }
          : p
      );
    }
    env.data.appState = {
      ...(env.data.appState || {}),
      cycleStart: '2026-10-07',
      weightLog: {
        '2026-09-28': { weight: 79.4, updatedAt: Date.now() - 86400000 * 17 },
        '2026-10-05': { weight: 79.0, updatedAt: Date.now() - 86400000 * 10 },
        '2026-10-12': { weight: 78.8, updatedAt: Date.now() - 86400000 * 3 },
        '2026-10-15': { weight: 78.6, updatedAt: Date.now() },
      },
    };

    window.localStorage.setItem('gl_database_snapshot', JSON.stringify(env));
    window.localStorage.removeItem('gl_active_session');
  });

  await page.reload();
  await waitForAppReady(page);
  await waitForAnimationsToSettle(page);
}
