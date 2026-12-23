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
    expect(warnOut.summary).toMatchObject({
      total: 2,
      expectedTotal: 2,
      passed: 1,
      warnings: 1,
      failures: 0,
      newEntries: 0,
      missingKeys: [],
      duplicateKeys: [],
      unexpectedKeys: [],
      overallStatus: 'warn',
    });

    const resultsFail: BenchmarkMetricResult[] = [
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [12.5], medianMs: 12.5, minMs: 12.5, maxMs: 12.5 },
      { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, warmups: 3, samplesMs: [11.5], medianMs: 11.5, minMs: 11.5, maxMs: 11.5 },
      { key: 'opC@100', tier: 100, operation: 'opC', batchSize: 1, warmups: 3, samplesMs: [1], medianMs: 1, minMs: 1, maxMs: 1 },
    ];
    const failOut = compareAgainstBaseline(resultsFail, baseline);
    expect(failOut.summary).toMatchObject({
      total: 3,
      expectedTotal: 2,
      passed: 0,
      warnings: 1,
      failures: 1,
      newEntries: 1,
      missingKeys: [],
      duplicateKeys: [],
      unexpectedKeys: ['opC@100'],
      overallStatus: 'fail',
    });
  });

  it('passes valid complete reports and fails on missing, duplicate, or unexpected metric keys', () => {
    const baseline: BenchmarkBaselineFile = {
      schemaVersion: 1,
      capturedAt: '2026-12-22T00:00:00.000Z',
      environment: { nodeVersion: 'v22.24.0', platform: 'linux', arch: 'x64', cpuCount: 2, note: 'test' },
      config: { tiers: [100], warmups: 3, measuredRuns: 7, warnThresholdPct: 10, failThresholdPct: 20, minNoiseFloorMs: 0.05 },
      baselines: [
        { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, medianMs: 10 },
        { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, medianMs: 10 },
      ],
    };

    // Valid complete report
    const completeOut = compareAgainstBaseline([
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
      { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, warmups: 3, samplesMs: [9.8], medianMs: 9.8, minMs: 9.8, maxMs: 9.8 },
    ], baseline);
    expect(completeOut.summary).toMatchObject({
      total: 2,
      expectedTotal: 2,
      passed: 2,
      warnings: 0,
      failures: 0,
      newEntries: 0,
      missingKeys: [],
      duplicateKeys: [],
      unexpectedKeys: [],
      overallStatus: 'pass',
    });

    // Missing baseline metric
    const missingOut = compareAgainstBaseline([
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
    ], baseline);
    expect(missingOut.summary.missingKeys).toEqual(['opB@100']);
    expect(missingOut.summary.overallStatus).toBe('fail');

    // Duplicate metric in results
    const dupResultOut = compareAgainstBaseline([
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
      { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
    ], baseline);
    expect(dupResultOut.summary.duplicateKeys).toEqual(['opA@100']);
    expect(dupResultOut.summary.overallStatus).toBe('fail');

    // Duplicate metric in baseline file
    const dupBaseline: BenchmarkBaselineFile = {
      ...baseline,
      baselines: [
        ...baseline.baselines,
        { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, medianMs: 12 },
      ],
    };
    const dupBaselineOut = compareAgainstBaseline([
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
      { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
    ], dupBaseline);
    expect(dupBaselineOut.summary.duplicateKeys).toEqual(['opB@100']);
    expect(dupBaselineOut.summary.overallStatus).toBe('fail');

    // Unexpected / renamed metric (must fail even when timing is fast)
    const unexpectedOut = compareAgainstBaseline([
      { key: 'opA@100', tier: 100, operation: 'opA', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
      { key: 'opB@100', tier: 100, operation: 'opB', batchSize: 1, warmups: 3, samplesMs: [10], medianMs: 10, minMs: 10, maxMs: 10 },
      { key: 'opRenamed@100', tier: 100, operation: 'opRenamed', batchSize: 1, warmups: 3, samplesMs: [0.1], medianMs: 0.1, minMs: 0.1, maxMs: 0.1 },
    ], baseline);
    expect(unexpectedOut.summary.unexpectedKeys).toEqual(['opRenamed@100']);
    expect(unexpectedOut.summary.newEntries).toBe(1);
    expect(unexpectedOut.summary.overallStatus).toBe('fail');
  });
});
