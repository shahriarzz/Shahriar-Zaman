import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  buildFitnessIndex,
  selectE1RMPRs,
  selectLifetimeStats,
  selectMuscleBalanceForRange,
  selectTimeRangeAnalytics,
  selectWeightPRs,
} from '../utils/fitnessDerivedSelectors';
import { persistFitnessDatabase } from '../hooks/useFitnessData';
import { createInMemoryStorage, generateSyntheticDataset } from './syntheticDataset';
import {
  BenchmarkBaselineFile,
  BenchmarkMetricResult,
  compareAgainstBaseline,
  computeMedian,
  DEFAULT_FAIL_THRESHOLD_PCT,
  DEFAULT_MIN_NOISE_FLOOR_MS,
  DEFAULT_WARN_THRESHOLD_PCT,
  PerformanceGateReport,
  roundMs,
} from './performanceGateUtils';

const TIERS = [100, 1000, 5000, 10000];
const WARMUPS = 3;
const MEASURED_RUNS = 7;

const BASELINE_PATH = path.resolve(process.cwd(), 'src/benchmarks/baseline.json');
const OUTPUT_PATH = path.resolve(process.cwd(), 'perf-results/benchmark-results.json');

interface BenchmarkTask {
  operation: string;
  batchSize: number;
  run: () => void;
}

function getBatchSize(operation: string, tier: number): number {
  if (operation === 'selectLifetimeStats') return 500;
  if (operation === 'selectWeightPRs' || operation === 'selectE1RMPRs') return 200;
  if (operation === 'selectMuscleBalanceForRange_90d') return tier >= 5000 ? 2 : 10;
  if (operation === 'selectTimeRangeAnalytics_30d') return tier <= 100 ? 5 : 1;
  if (operation === 'selectTimeRangeAnalytics_90d') return tier <= 100 ? 5 : 1;
  if (operation === 'selectTimeRangeAnalytics_all') return tier <= 100 ? 5 : 1;
  if (operation === 'buildFitnessIndex') return tier <= 100 ? 5 : 1;
  if (operation === 'JSON.stringify_snapshot') return tier <= 100 ? 10 : 1;
  if (operation === 'persistFitnessDatabase') return tier <= 100 ? 10 : 1;
  return 1;
}

function measureOperation(tier: number, task: BenchmarkTask): BenchmarkMetricResult {
  for (let w = 0; w < WARMUPS; w++) {
    for (let i = 0; i < task.batchSize; i++) {
      task.run();
    }
  }

  const samplesMs: number[] = [];
  for (let r = 0; r < MEASURED_RUNS; r++) {
    const start = performance.now();
    for (let i = 0; i < task.batchSize; i++) {
      task.run();
    }
    const elapsedMs = (performance.now() - start) / task.batchSize;
    samplesMs.push(roundMs(elapsedMs));
  }

  return {
    key: `${task.operation}@${tier}`,
    tier,
    operation: task.operation,
    batchSize: task.batchSize,
    warmups: WARMUPS,
    samplesMs,
    medianMs: roundMs(computeMedian(samplesMs)),
    minMs: roundMs(Math.min(...samplesMs)),
    maxMs: roundMs(Math.max(...samplesMs)),
  };
}

function runSuite(): BenchmarkMetricResult[] {
  // Install isolated in-memory localStorage for deterministic Node benchmarks
  (globalThis as { localStorage?: Storage }).localStorage = createInMemoryStorage();

  const results: BenchmarkMetricResult[] = [];

  for (const tier of TIERS) {
    const dataset = generateSyntheticDataset(tier);
    const index = buildFitnessIndex(dataset.logs, dataset.defsMap, dataset.lastDate);

    // Integrity guards ensure windows remain non-empty across all tiers
    if (index.sortedLogsDescending.length !== tier) {
      throw new Error(`Integrity check failed: expected ${tier} logs, got ${index.sortedLogsDescending.length}`);
    }

    const tasks: BenchmarkTask[] = [
      {
        operation: 'buildFitnessIndex',
        batchSize: getBatchSize('buildFitnessIndex', tier),
        run: () => {
          buildFitnessIndex(dataset.logs, dataset.defsMap, dataset.lastDate);
        },
      },
      {
        operation: 'selectLifetimeStats',
        batchSize: getBatchSize('selectLifetimeStats', tier),
        run: () => {
          selectLifetimeStats(index);
        },
      },
      {
        operation: 'selectTimeRangeAnalytics_30d',
        batchSize: getBatchSize('selectTimeRangeAnalytics_30d', tier),
        run: () => {
          selectTimeRangeAnalytics(
            index,
            dataset.workoutsMap,
            dataset.coreWorkoutMap,
            '30d',
            dataset.firstDate,
            'bench',
            dataset.lastDate
          );
        },
      },
      {
        operation: 'selectTimeRangeAnalytics_90d',
        batchSize: getBatchSize('selectTimeRangeAnalytics_90d', tier),
        run: () => {
          selectTimeRangeAnalytics(
            index,
            dataset.workoutsMap,
            dataset.coreWorkoutMap,
            '90d',
            dataset.firstDate,
            'bench',
            dataset.lastDate
          );
        },
      },
      {
        operation: 'selectTimeRangeAnalytics_all',
        batchSize: getBatchSize('selectTimeRangeAnalytics_all', tier),
        run: () => {
          selectTimeRangeAnalytics(
            index,
            dataset.workoutsMap,
            dataset.coreWorkoutMap,
            'all',
            dataset.firstDate,
            'bench',
            dataset.lastDate
          );
        },
      },
      {
        operation: 'selectMuscleBalanceForRange_90d',
        batchSize: getBatchSize('selectMuscleBalanceForRange_90d', tier),
        run: () => {
          selectMuscleBalanceForRange(index, dataset.range90Start, dataset.recentRangeEnd);
        },
      },
      {
        operation: 'selectWeightPRs',
        batchSize: getBatchSize('selectWeightPRs', tier),
        run: () => {
          selectWeightPRs(index);
        },
      },
      {
        operation: 'selectE1RMPRs',
        batchSize: getBatchSize('selectE1RMPRs', tier),
        run: () => {
          selectE1RMPRs(index);
        },
      },
      {
        operation: 'JSON.stringify_snapshot',
        batchSize: getBatchSize('JSON.stringify_snapshot', tier),
        run: () => {
          JSON.stringify(dataset.snapshot);
        },
      },
      {
        operation: 'persistFitnessDatabase',
        batchSize: getBatchSize('persistFitnessDatabase', tier),
        run: () => {
          persistFitnessDatabase(dataset.snapshot);
        },
      },
    ];

    for (const task of tasks) {
      results.push(measureOperation(tier, task));
    }
  }

  return results;
}

function main() {
  const args = new Set(process.argv.slice(2));
  const updateBaseline = args.has('--update-baseline');
  const results = runSuite();

  const environment = {
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    cpuCount: os.cpus().length,
  };

  if (updateBaseline) {
    const baseline: BenchmarkBaselineFile = {
      schemaVersion: 1,
      capturedAt: new Date().toISOString(),
      environment: {
        ...environment,
        note: 'Initial baseline captured locally (re-baseline on Ubuntu 24.04 CI runner if hardware variance exceeds noise floor).',
      },
      config: {
        tiers: TIERS,
        warmups: WARMUPS,
        measuredRuns: MEASURED_RUNS,
        warnThresholdPct: DEFAULT_WARN_THRESHOLD_PCT,
        failThresholdPct: DEFAULT_FAIL_THRESHOLD_PCT,
        minNoiseFloorMs: DEFAULT_MIN_NOISE_FLOOR_MS,
      },
      baselines: results.map((r) => ({
        key: r.key,
        tier: r.tier,
        operation: r.operation,
        batchSize: r.batchSize,
        medianMs: r.medianMs,
      })),
    };
    fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
    console.log(`Updated baseline at ${path.relative(process.cwd(), BASELINE_PATH)} (${baseline.baselines.length} metrics).`);
  }

  const baselineFile: BenchmarkBaselineFile | null = fs.existsSync(BASELINE_PATH)
    ? (JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as BenchmarkBaselineFile)
    : null;

  const { comparisons, summary } = compareAgainstBaseline(results, baselineFile, {
    warnThresholdPct: baselineFile?.config.warnThresholdPct ?? DEFAULT_WARN_THRESHOLD_PCT,
    failThresholdPct: baselineFile?.config.failThresholdPct ?? DEFAULT_FAIL_THRESHOLD_PCT,
    minNoiseFloorMs: baselineFile?.config.minNoiseFloorMs ?? DEFAULT_MIN_NOISE_FLOOR_MS,
  });

  const report: PerformanceGateReport = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    environment,
    thresholds: {
      warnThresholdPct: baselineFile?.config.warnThresholdPct ?? DEFAULT_WARN_THRESHOLD_PCT,
      failThresholdPct: baselineFile?.config.failThresholdPct ?? DEFAULT_FAIL_THRESHOLD_PCT,
      minNoiseFloorMs: baselineFile?.config.minNoiseFloorMs ?? DEFAULT_MIN_NOISE_FLOOR_MS,
    },
    summary,
    results,
    comparisons,
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log('\nGAINLOG Performance Regression Gate');
  console.log(`Tiers: ${TIERS.join(', ')} | Warmups: ${WARMUPS} | Measured runs: ${MEASURED_RUNS}`);
  console.log(`Thresholds: warn >${report.thresholds.warnThresholdPct}% | fail >${report.thresholds.failThresholdPct}% (noise floor ${report.thresholds.minNoiseFloorMs}ms)\n`);

  for (const c of comparisons) {
    const baseStr = c.baselineMs !== null ? `${c.baselineMs.toFixed(4)}ms` : 'N/A';
    const deltaStr = c.deltaPct !== null ? `${c.deltaPct > 0 ? '+' : ''}${c.deltaPct.toFixed(2)}%` : 'NEW';
    const tag = c.status.toUpperCase().padEnd(4);
    console.log(`[${tag}] ${c.key.padEnd(40)} median=${c.currentMs.toFixed(4)}ms  baseline=${baseStr}  delta=${deltaStr}`);
    if (c.status === 'warn') {
      console.log(`::warning::Performance regression warning for ${c.key}: ${c.currentMs.toFixed(4)}ms vs baseline ${baseStr} (${deltaStr})`);
    } else if (c.status === 'fail') {
      console.log(`::error::Performance regression failure for ${c.key}: ${c.currentMs.toFixed(4)}ms vs baseline ${baseStr} (${deltaStr})`);
    }
  }

  if (summary.missingKeys.length > 0) {
    console.log(`::error::Performance baseline integrity failure: missing metrics: ${summary.missingKeys.join(', ')}`);
  }
  if (summary.duplicateKeys.length > 0) {
    console.log(`::error::Performance baseline integrity failure: duplicate metrics: ${summary.duplicateKeys.join(', ')}`);
  }
  if (summary.unexpectedKeys.length > 0) {
    console.log(`::error::Performance baseline integrity failure: unexpected/new metrics require explicit baseline review: ${summary.unexpectedKeys.join(', ')}`);
  }

  console.log(
    `\nSummary: ${summary.passed}/${summary.expectedTotal} expected pass, ${summary.warnings} warn, ${summary.failures} fail, ${summary.newEntries} new, ${summary.missingKeys.length} missing, ${summary.duplicateKeys.length} duplicate, ${summary.unexpectedKeys.length} unexpected -> ${summary.overallStatus.toUpperCase()}`
  );
  console.log(`JSON report written to ${path.relative(process.cwd(), OUTPUT_PATH)}`);

  if (!updateBaseline && summary.overallStatus === 'fail') {
    process.exitCode = 1;
  }
}

main();
