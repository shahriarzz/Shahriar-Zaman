export interface BenchmarkMetricResult {
  key: string;
  tier: number;
  operation: string;
  batchSize: number;
  warmups: number;
  samplesMs: number[];
  medianMs: number;
  minMs: number;
  maxMs: number;
}

export interface BenchmarkBaselineEntry {
  key: string;
  tier: number;
  operation: string;
  batchSize: number;
  medianMs: number;
}

export interface BenchmarkBaselineFile {
  schemaVersion: 1;
  capturedAt: string;
  environment: {
    nodeVersion: string;
    platform: string;
    arch: string;
    cpuCount: number;
    note: string;
  };
  config: {
    tiers: number[];
    warmups: number;
    measuredRuns: number;
    warnThresholdPct: number;
    failThresholdPct: number;
    minNoiseFloorMs: number;
  };
  baselines: BenchmarkBaselineEntry[];
}

export type RegressionStatus = 'pass' | 'warn' | 'fail' | 'new';

export interface BenchmarkComparison {
  key: string;
  tier: number;
  operation: string;
  baselineMs: number | null;
  currentMs: number;
  deltaMs: number | null;
  deltaPct: number | null;
  status: RegressionStatus;
}

export interface PerformanceGateReport {
  schemaVersion: 1;
  generatedAt: string;
  environment: {
    nodeVersion: string;
    platform: string;
    arch: string;
    cpuCount: number;
  };
  thresholds: {
    warnThresholdPct: number;
    failThresholdPct: number;
    minNoiseFloorMs: number;
  };
  summary: {
    total: number;
    passed: number;
    warnings: number;
    failures: number;
    newEntries: number;
    overallStatus: 'pass' | 'warn' | 'fail';
  };
  results: BenchmarkMetricResult[];
  comparisons: BenchmarkComparison[];
}

export const DEFAULT_WARN_THRESHOLD_PCT = 10;
export const DEFAULT_FAIL_THRESHOLD_PCT = 20;
export const DEFAULT_MIN_NOISE_FLOOR_MS = 0.05;

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function roundMs(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function roundPct(value: number): number {
  return Math.round(value * 100) / 100;
}

export function evaluateRegression(
  baselineMs: number | null,
  currentMs: number,
  options?: {
    warnThresholdPct?: number;
    failThresholdPct?: number;
    minNoiseFloorMs?: number;
  }
): {
  deltaMs: number | null;
  deltaPct: number | null;
  status: RegressionStatus;
} {
  const warnPct = options?.warnThresholdPct ?? DEFAULT_WARN_THRESHOLD_PCT;
  const failPct = options?.failThresholdPct ?? DEFAULT_FAIL_THRESHOLD_PCT;
  const minNoiseFloorMs = options?.minNoiseFloorMs ?? DEFAULT_MIN_NOISE_FLOOR_MS;

  if (baselineMs === null || !Number.isFinite(baselineMs) || baselineMs < 0) {
    return { deltaMs: null, deltaPct: null, status: 'new' };
  }

  if (baselineMs === 0) {
    if (currentMs <= minNoiseFloorMs) {
      return { deltaMs: roundMs(currentMs), deltaPct: 0, status: 'pass' };
    }
    return { deltaMs: roundMs(currentMs), deltaPct: null, status: 'fail' };
  }

  const deltaMs = currentMs - baselineMs;
  const deltaPct = (deltaMs / baselineMs) * 100;

  if (deltaMs <= minNoiseFloorMs) {
    return {
      deltaMs: roundMs(deltaMs),
      deltaPct: roundPct(deltaPct),
      status: 'pass',
    };
  }

  let status: RegressionStatus = 'pass';
  if (deltaPct > failPct) {
    status = 'fail';
  } else if (deltaPct > warnPct) {
    status = 'warn';
  }

  return {
    deltaMs: roundMs(deltaMs),
    deltaPct: roundPct(deltaPct),
    status,
  };
}

export function compareAgainstBaseline(
  results: BenchmarkMetricResult[],
  baselineFile: BenchmarkBaselineFile | null,
  options?: {
    warnThresholdPct?: number;
    failThresholdPct?: number;
    minNoiseFloorMs?: number;
  }
): {
  comparisons: BenchmarkComparison[];
  summary: PerformanceGateReport['summary'];
} {
  const baselineByKey = new Map<string, BenchmarkBaselineEntry>();
  if (baselineFile) {
    for (const entry of baselineFile.baselines) {
      baselineByKey.set(entry.key, entry);
    }
  }

  let passed = 0;
  let warnings = 0;
  let failures = 0;
  let newEntries = 0;

  const comparisons: BenchmarkComparison[] = results.map((res) => {
    const baseline = baselineByKey.get(res.key);
    const evaluated = evaluateRegression(baseline?.medianMs ?? null, res.medianMs, options);
    if (evaluated.status === 'pass') passed += 1;
    else if (evaluated.status === 'warn') warnings += 1;
    else if (evaluated.status === 'fail') failures += 1;
    else newEntries += 1;

    return {
      key: res.key,
      tier: res.tier,
      operation: res.operation,
      baselineMs: baseline ? roundMs(baseline.medianMs) : null,
      currentMs: roundMs(res.medianMs),
      deltaMs: evaluated.deltaMs,
      deltaPct: evaluated.deltaPct,
      status: evaluated.status,
    };
  });

  const overallStatus: 'pass' | 'warn' | 'fail' =
    failures > 0 ? 'fail' : warnings > 0 ? 'warn' : 'pass';

  return {
    comparisons,
    summary: {
      total: results.length,
      passed,
      warnings,
      failures,
      newEntries,
      overallStatus,
    },
  };
}
