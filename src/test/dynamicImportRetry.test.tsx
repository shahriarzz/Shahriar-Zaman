// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { Suspense, act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { importWithRetry, isModuleLoadError, prewarmModule } from '../lib/dynamicImport';
import { lazyWithRetry } from '../components/lazyWithRetry';
import { ErrorFallback } from '../components/ui/ErrorFallback';

describe('Dynamic Import Retry & Module Error Recovery', () => {
  let container: HTMLDivElement;
  let root: Root;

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
    vi.restoreAllMocks();
  });

  it('classifies dynamic module fetch failures accurately and retries transient errors cleanly', async () => {
    const fetchErr = new TypeError('Failed to fetch dynamically imported module: https://example.com/src/components/SessionView.tsx');
    expect(isModuleLoadError(fetchErr)).toBe(true);
    expect(isModuleLoadError(new Error('Regular runtime exception'))).toBe(false);

    let attempts = 0;
    const result = await importWithRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw fetchErr;
        }
        return { ok: true };
      },
      { retries: 2, delayMs: 1 }
    );

    expect(attempts).toBe(3);
    expect(result).toEqual({ ok: true });
  });

  it('does not retry non-module errors and safely swallows prewarm rejections', async () => {
    let attempts = 0;
    await expect(
      importWithRetry(
        async () => {
          attempts += 1;
          throw new Error('Bad data');
        },
        { retries: 2, delayMs: 1 }
      )
    ).rejects.toThrow('Bad data');
    expect(attempts).toBe(1);

    let rejected = false;
    prewarmModule(async () => {
      rejected = true;
      throw new TypeError('Failed to fetch dynamically imported module');
    });
    await Promise.resolve();
    expect(rejected).toBe(true);
  });

  it('resets lazyWithRetry after failure so subsequent retry renders cleanly without poisoned React.lazy cache', async () => {
    let failInitialAttempt = true;
    const importer = vi.fn(async () => {
      if (failInitialAttempt) {
        failInitialAttempt = false;
        throw new TypeError('Failed to fetch dynamically imported module');
      }
      return {
        SampleView: ({ label }: { label: string }) => <div data-testid="loaded-view">{label}</div>,
      };
    });

    const { Component, prewarm } = lazyWithRetry(importer, (m) => m.SampleView, { retries: 0, delayMs: 1 });

    // Prewarm fails once silently and resets internal promise/lazy cache
    prewarm();
    await new Promise((r) => setTimeout(r, 10));

    // Subsequent render succeeds via fresh import
    await act(async () => {
      root.render(
        <Suspense fallback={<div>Loading...</div>}>
          <Component label="Session Ready" />
        </Suspense>
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(container.querySelector('[data-testid="loaded-view"]')?.textContent).toBe('Session Ready');
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('ErrorFallback reloads the page for module load failures while preserving onReset for standard errors', async () => {
    const reloadMock = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload: reloadMock },
    });

    try {
      const onReset = vi.fn();
      const moduleError = new TypeError(
        'Failed to fetch dynamically imported module: https://example.com/src/components/SessionView.tsx'
      );

      await act(async () => {
        root.render(<ErrorFallback error={moduleError} onReset={onReset} />);
      });

      expect(container.textContent).toContain('Module Refresh Needed');
      expect(container.textContent).toContain('Unable to Load View');

      const btn = container.querySelector('button') as HTMLButtonElement;
      act(() => {
        btn.click();
      });
      expect(reloadMock).toHaveBeenCalledTimes(1);
      expect(onReset).not.toHaveBeenCalled();

      // Non-module error still uses onReset()
      await act(async () => {
        root.render(<ErrorFallback error={new Error('Something else')} onReset={onReset} />);
      });
      expect(container.textContent).toContain('Runtime Exception Caught');
      act(() => {
        (container.querySelector('button') as HTMLButtonElement).click();
      });
      expect(onReset).toHaveBeenCalledTimes(1);
      expect(reloadMock).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
