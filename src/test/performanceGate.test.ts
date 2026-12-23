import { describe, it, expect } from 'vitest';
import {
  computeMedian,
  evaluateRegression,
  compareAgainstBaseline,
  BenchmarkBaselineFile,
  BenchmarkMetricResult,
} from '../benchmarks/performanceGateUtils';

describe('Performance Gate Utilities', () => {
  it('computes exact medians for odd and even sample arrays', () => {
    expect(computeMedian([])).toBe(0);
    expect(computeMedian([10])).toBe(10);
    expect(computeMedian([30, 10, 20])).toBe(20);
    expect(computeMedian([40, 10, 30, 20])).toBe(25);
  });

  it('evaluates regression thresholds accurately (>10% warn, >20% fail)', () => {
    expect(evaluateRegression(null, 5).status).toBe('new');
    expect(evaluateRegression(10, 9).status).toBe('pass');
    expect(evaluateRegression(10, 11).status).toBe('pass'); // exact +10%
    expect(evaluateRegression(10, 11.01).status).toBe('warn'); // +10.1%
    expect(evaluateRegression(10, 12).status).toBe('warn'); // exact +20%
    expect(evaluateRegression(10, 12.01).status).toBe('fail'); // +20.1%
    // Sub-noise-floor deltas are ignored
    expect(evaluateRegression(0.01, 0.02, { minNoiseFloorMs: 0.05 }).status).toBe('pass');
    // Near-zero baseline rounded to 0 passes below noise floor and fails above it
    expect(evaluateRegression(0, 0.01, { minNoiseFloorMs: 0.05 }).status).toBe('pass');
    expect(evaluateRegression(0, 0.2, { minNoiseFloorMs: 0.05 }).status).toBe('fail');
  });

  it('summarizes baseline comparisons and sets overall status to highest severity', () => {
    const baseline: BenchmarkBaselineFile = {
      schemaVersion: 1,
      capturedAt: '2026-12-22T00:00:00.000Z',
      environment: { nodeVersion: 'v22', platform: 'linux', arch: 'x64', cpuCount: 2, note: 'test' },
      config: { tiers: [100], warmups: 3, measuredRuns: 7, warnThresholdPct: 10, failThresholdPct: 20, minNoiseFloorMs: 0.05 },
      baselines: [
        { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, medianMs: 10 },
        { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, medianMs: 10 },
      ],
    };

    const resultsWarn: BenchmarkMetricResult[] = [
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
      { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, warmups: 3, samplesMs: [11.5], medianMs: 11.5, minMs: 11.5, maxMs: 11.5 },
    ];
    const warnOut = compareAgainstBaseline(resultsWarn, baseline);
    expect(warnOut.summary).toMatchObject({ total: 2, passed: 1, warnings: 1, failures: 0, newEntries: 0, overallStatus: 'warn' });

    const resultsFail: BenchmarkMetricResult[] = [
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [12.5], medianMs: 12.5, minMs: 12.5, maxMs: 12.5 },
      { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, warmups: 3, samplesMs: [11.5], medianMs: 11.5, minMs: 11.5, maxMs: 11.5 },
      { key: 'opC@100', tier: 100, operation: 'opC', batchSize: 1, warmups: 3, samplesMs: [1], medianMs: 1, minMs: 1, maxMs: 1 },
    ];
    const failOut = compareAgainstBaseline(resultsFail, baseline);
    expect(failOut.summary).toMatchObject({ total: 3, passed: 0, warnings: 1, failures: 1, newEntries: 1, overallStatus: 'fail' });
  });
});
