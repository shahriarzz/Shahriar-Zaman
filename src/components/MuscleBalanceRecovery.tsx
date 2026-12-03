import React, { useState, useMemo } from 'react';
import { ChevronDown, ChevronUp, Activity, Layers, Info } from 'lucide-react';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import {
  selectMuscleBalanceForRange,
  selectMuscleRecovery,
  selectMuscleWorkloadContext,
  MuscleGroupBalance
} from '../utils/muscleIntelligence';
import { haptics } from '../utils/haptics';
import { cn } from '../lib/utils';
import {
  Card,
  Button,
  ProgressBar,
  SURFACE,
  BORDER,
  RADIUS,
  TRANSITION,
  TYPOGRAPHY,
  CONTROL_HEIGHT
} from './ui';

interface MuscleBalanceRecoveryProps {
  startDate: string;
  endDate: string;
  timeRangeLabel?: string;
  referenceDate: Date | string;
}

export const MuscleBalanceRecovery: React.FC<MuscleBalanceRecoveryProps> = ({
  startDate,
  endDate,
  timeRangeLabel = 'Selected Period',
  referenceDate
}) => {
  const { index } = useFitnessDerivedData();
  const [showAllGroups, setShowAllGroups] = useState<boolean>(false);
  const [showCoverageDetail, setShowCoverageDetail] = useState<boolean>(false);

  // Compute Muscle Balance for the active time window
  const balanceResult = useMemo(() => {
    return selectMuscleBalanceForRange(index, startDate, endDate);
  }, [index, startDate, endDate]);

  // Compute 14-day Recovery Context from mandatory referenceDate
  const recoveryResult = useMemo(() => {
    return selectMuscleRecovery(index, referenceDate);
  }, [index, referenceDate]);

  // Compute separate 7d/14d/28d raw completed WSE workload context (D5)
  const workloadContext = useMemo(() => {
    return selectMuscleWorkloadContext(index, referenceDate);
  }, [index, referenceDate]);

  const { allGroups, totalAttributedWSE, coverage } = balanceResult;
  const visibleGroups: MuscleGroupBalance[] = showAllGroups ? allGroups : allGroups.slice(0, 6);

  // Highest WSE in visible set for proportional bar scaling
  const maxWse = useMemo(() => {
    return Math.max(...allGroups.map(g => g.wse), 1);
  }, [allGroups]);

  // Use authoritative peak directly from recoveryResult
  const maxResidual = recoveryResult.maxResidualStimulus;
  const hasAnyResidual = maxResidual > 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* ------------------------------------------------------------- */}
      {/* CARD 1: MUSCLE BALANCE (STIMULUS DISTRIBUTION) */}
      {/* ------------------------------------------------------------- */}
      <Card
        surface="default"
        variant="standard"
        padding="standard"
        className="flex flex-col justify-between"
      >
        <div>
          {/* Card Header */}
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className={TYPOGRAPHY.cardTitle}>
                  Muscle Balance
                </h3>
              </div>
              <p className={cn(TYPOGRAPHY.bodySecondary, "mt-1")}>
                Window: <strong className="text-zinc-200">{timeRangeLabel}</strong> · Multi-muscle WSE share
              </p>
            </div>

            {/* Total WSE Tabular Summary */}
            <div className="text-right shrink-0">
              <span className="text-xs font-mono font-bold text-emerald-400 tabular-nums">
                {totalAttributedWSE.toFixed(1)}
              </span>
              <span className={cn(TYPOGRAPHY.metadata, "ml-1 text-zinc-400")}>WSE</span>
            </div>
          </div>

          {/* Transparent Attribution Coverage Banner (Unboxed, clean metadata) */}
          <div className={cn("p-2.5 mb-4 border", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5 text-zinc-300 min-w-0">
                <span className="text-zinc-400">Attribution Coverage:</span>
                <span className="font-mono font-medium tabular-nums text-white">
                  {coverage.totalEligibleSets === 0
                    ? '—'
                    : `${coverage.curatedSets + coverage.inferredSets} / ${coverage.totalEligibleSets} sets`}
                </span>
                <span className="text-emerald-400 font-mono font-bold tabular-nums">
                  {coverage.coveragePercent !== null
                    ? `(${coverage.coveragePercent}%)`
                    : '(—)'}
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  haptics.selection();
                  setShowCoverageDetail(!showCoverageDetail);
                }}
                icon={<Info className="w-3.5 h-3.5" />}
                aria-label="Toggle coverage breakdown details"
                aria-expanded={showCoverageDetail}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 px-2 text-zinc-400 hover:text-white")}
              >
                {showCoverageDetail ? 'Hide' : 'Details'}
              </Button>
            </div>

            {showCoverageDetail && (
              <div className={cn("mt-2 pt-2 border-t space-y-1.5", TYPOGRAPHY.bodySecondary, BORDER.standard)}>
                <div className="flex flex-wrap items-center gap-2">
                  <span>Curated: <strong className="text-zinc-200 font-mono">{coverage.curatedSets}</strong></span>
                  <span aria-hidden="true" className="text-zinc-600">·</span>
                  <span>Inferred: <strong className="text-zinc-200 font-mono">{coverage.inferredSets}</strong></span>
                  <span aria-hidden="true" className="text-zinc-600">·</span>
                  <span>Unclassified: <strong className="text-zinc-400 font-mono">{coverage.unclassifiedSets}</strong></span>
                </div>
                <p className={cn(TYPOGRAPHY.helperText, "leading-relaxed")}>
                  WSE role weights: Primary <strong className="text-zinc-200 font-mono">1.00 WSE</strong> · Secondary strong <strong className="text-zinc-200 font-mono">0.50 WSE</strong> · Secondary moderate <strong className="text-zinc-200 font-mono">0.25 WSE</strong>. Each completed set contributes its role weight to mapped muscles.
                </p>
                <p className={cn(TYPOGRAPHY.helperText, "leading-relaxed")}>
                  Attribution coverage measures how many eligible sets could be mapped to muscles; it does not measure the accuracy of the underlying biomechanical mapping.
                </p>
              </div>
            )}
          </div>

          {/* Muscle Groups Ranked List */}
          {coverage.totalEligibleSets === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-400">
              No eligible completed sets recorded in this period.
            </div>
          ) : totalAttributedWSE === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-400">
              Completed sets exist, but no muscle attribution could be assigned.
            </div>
          ) : (
            <div className="space-y-3">
              {visibleGroups.map((group, idx) => {
                const isZero = group.wse === 0;
                const fillPercent = maxWse > 0 ? (group.wse / maxWse) * 100 : 0;

                return (
                  <div key={group.muscle} className="group">
                    <div className="flex items-center justify-between text-xs mb-1">
                      <div className="flex items-center gap-2">
                        <span className={cn(
                          "w-4 tabular-nums text-right",
                          TYPOGRAPHY.metadata,
                          "text-zinc-400"
                        )}>
                          {idx + 1}.
                        </span>
                        <span className={cn(
                          "font-medium",
                          isZero ? "text-zinc-400" : cn("text-zinc-200 group-hover:text-white", TRANSITION.colors)
                        )}>
                          {group.label}
                        </span>
                        {isZero && (
                          <span className={cn(TYPOGRAPHY.metadata, "font-mono")}>
                            (0 exposure)
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-right">
                        <span className={cn(
                          "font-mono font-medium tabular-nums",
                          isZero ? "text-zinc-400" : "text-zinc-200"
                        )}>
                          {group.wse.toFixed(1)} <span className={cn(TYPOGRAPHY.metadata, "text-zinc-400")}>WSE</span>
                        </span>
                        <span className={cn(
                          "w-12 text-right font-mono text-xs tabular-nums",
                          isZero ? "text-zinc-400" : "text-emerald-400 font-semibold"
                        )}>
                          {group.sharePercent.toFixed(1)}%
                        </span>
                      </div>
                    </div>

                    {/* Progress Track */}
                    <ProgressBar
                      value={isZero ? 0 : fillPercent}
                      max={100}
                      minVisiblePercent={2}
                      color="emerald"
                      fillClassName="bg-emerald-500/80 group-hover:bg-emerald-400"
                      aria-label={`${group.label} muscle stimulus share ${group.sharePercent.toFixed(1)}%`}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* View All (15) Toggle */}
        {allGroups.length > 6 && (
          <div className={cn("mt-4 pt-3 border-t flex justify-center", BORDER.subtle)}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                haptics.selection();
                setShowAllGroups(!showAllGroups);
              }}
              icon={showAllGroups ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              iconPosition="right"
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 text-xs text-zinc-400 hover:text-white")}
            >
              {showAllGroups ? 'Show Top 6' : `View All (15 Anatomical Groups)`}
            </Button>
          </div>
        )}
      </Card>

      {/* ------------------------------------------------------------- */}
      {/* CARD 2: RECOVERY CONTEXT (14-DAY RESIDUAL STIMULUS) */}
      {/* ------------------------------------------------------------- */}
      <Card
        surface="default"
        variant="standard"
        padding="standard"
        className="flex flex-col justify-between"
      >
        <div>
          {/* Card Header */}
          <div className="flex items-start justify-between gap-3 mb-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className={TYPOGRAPHY.cardTitle}>
                  Workload & Recency
                </h3>
              </div>
              <p className={cn(TYPOGRAPHY.bodySecondary, "mt-1")}>
                Fixed Window: <strong className="text-zinc-200">14-Day Residual Decay</strong> (t½ = 2d)
              </p>
            </div>

            <div className="text-right shrink-0">
              <span className={cn(TYPOGRAPHY.label, "text-zinc-400")}>Rolling</span>
              <div className="text-xs font-mono text-zinc-300 tabular-nums">
                14 Days
              </div>
            </div>
          </div>

          {/* Model Disclaimer Notice */}
          <p className={cn(TYPOGRAPHY.bodySecondary, "mb-3 leading-relaxed")}>
            Recency-weighted residual workload estimate (independent of {timeRangeLabel} filter) · Not measured physiological recovery or readiness.
          </p>

          {/* Compact Raw WSE Workload Context Strip (7D / 14D / 28D) */}
          <div className={cn("grid grid-cols-3 gap-2 p-2.5 mb-4 border", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
            {[workloadContext.window7d, workloadContext.window14d, workloadContext.window28d].map((win) => {
              const vsText = win.comparisonStatus === 'valid' && win.changePct !== null
                ? `${win.changePct > 0 ? '+' : ''}${win.changePct}% vs prior`
                : win.comparisonStatus === 'new_activity'
                ? 'New WSE'
                : win.comparisonStatus === 'no_prior_wse'
                ? 'No prior WSE'
                : 'No WSE';
              return (
                <div key={`wse-ctx-${win.days}d`} className="min-w-0">
                  <div className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>{win.days}D Raw WSE</div>
                  <div className="text-xs font-mono font-bold text-zinc-200 tabular-nums mt-0.5">
                    {win.current.totalAttributedWSE.toFixed(1)}
                  </div>
                  <div className={cn(TYPOGRAPHY.helperText, "truncate mt-0.5 tabular-nums")}>
                    {vsText}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Recovery Item List or Empty State */}
          {!hasAnyResidual ? (
            <div className="py-8 text-center text-xs text-zinc-400">
              No recent stimulus recorded in the 14-day window.
            </div>
          ) : (
            <div className="space-y-3">
              {recoveryResult.items.slice(0, 6).map((item, idx) => {
                const hasRecent = item.lastTrainedInWindow !== null;
                const fillPercent = maxResidual > 0 ? (item.residualStimulus / maxResidual) * 100 : 0;

                return (
                  <div key={item.muscle} className="group">
                    <div className="flex items-center justify-between text-xs mb-1">
                      <div className="flex items-center gap-2">
                        <span className={cn("w-4 tabular-nums text-right", TYPOGRAPHY.metadata)}>
                          #{idx + 1}
                        </span>
                        <span className={cn("font-medium text-zinc-200 group-hover:text-white", TRANSITION.colors)}>
                          {item.label}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-right">
                        {/* Recency Context */}
                        <span className={cn(
                          "font-mono text-xs tabular-nums",
                          hasRecent ? "text-zinc-300" : "text-zinc-400"
                        )}>
                          {item.relativeLabel}
                        </span>

                        {/* Residual Score with 2-decimal precision */}
                        <span className="min-w-[4.5rem] shrink-0 font-mono font-bold text-xs text-emerald-400 tabular-nums">
                          {item.residualStimulus.toFixed(2)} <span className={TYPOGRAPHY.unit}>res</span>
                        </span>
                      </div>
                    </div>

                    {/* Activity Bar */}
                    <ProgressBar
                      value={item.residualStimulus > 0 ? fillPercent : 0}
                      max={100}
                      minVisiblePercent={3}
                      color="emerald"
                      fillClassName="bg-emerald-500/80 group-hover:bg-emerald-400"
                      aria-label={`${item.label} residual workload ${item.residualStimulus.toFixed(2)}`}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Context / Lifetime History Info */}
        <div className={cn("mt-4 pt-3 border-t flex items-center justify-between", TYPOGRAPHY.caption, BORDER.subtle)}>
          <span>Decay model: 2-day half-life exponential residual</span>
          <span className="font-mono text-zinc-400">
            {hasAnyResidual ? `Peak: ${recoveryResult.items[0]?.label}` : 'No recent stimulus'}
          </span>
        </div>
      </Card>
    </div>
  );
};
