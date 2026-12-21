import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Activity, Layers, Info } from 'lucide-react';
import {
  MuscleBalanceResult,
  MuscleRecoveryResult,
  MuscleWorkloadContextResult,
  MuscleGroupBalance
} from '../../utils/muscleIntelligence';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import {
  Button,
  ProgressBar,
  SURFACE,
  BORDER,
  RADIUS,
  TRANSITION,
  TYPOGRAPHY,
  CONTROL_HEIGHT
} from '../ui';

const EMPTY_COVERAGE = {
  curatedSets: 0,
  userStructuredSets: 0,
  inferredSets: 0,
  unclassifiedSets: 0,
  totalEligibleSets: 0,
  coveragePercent: null
};

const EMPTY_BALANCE: MuscleBalanceResult = {
  groups: [],
  allGroups: [],
  totalAttributedWSE: 0,
  coverage: EMPTY_COVERAGE
};

const EMPTY_RECOVERY: MuscleRecoveryResult = {
  items: [],
  referenceDate: '',
  windowStartDate: '',
  windowEndDate: '',
  maxResidualStimulus: 0
};

const EMPTY_WORKLOAD_WINDOW = {
  days: 7 as 7 | 14 | 28,
  currentRange: { start: '', end: '' },
  previousRange: { start: '', end: '' },
  current: EMPTY_BALANCE,
  previous: EMPTY_BALANCE,
  changePct: null,
  deltaWSE: 0,
  comparisonStatus: 'no_wse_recorded' as const
};

const EMPTY_WORKLOAD_CONTEXT: MuscleWorkloadContextResult = {
  referenceDate: '',
  window7d: { ...EMPTY_WORKLOAD_WINDOW, days: 7 },
  window14d: { ...EMPTY_WORKLOAD_WINDOW, days: 14 },
  window28d: { ...EMPTY_WORKLOAD_WINDOW, days: 28 },
  residual14d: EMPTY_RECOVERY
};

export interface MuscleStimulusSummaryProps {
  balanceResult?: MuscleBalanceResult;
  recoveryResult?: MuscleRecoveryResult;
  workloadContext?: MuscleWorkloadContextResult;
  timeRangeLabel?: string;
}

export const MuscleStimulusSummary: React.FC<MuscleStimulusSummaryProps> = ({
  balanceResult = EMPTY_BALANCE,
  recoveryResult = EMPTY_RECOVERY,
  workloadContext = EMPTY_WORKLOAD_CONTEXT,
  timeRangeLabel = 'Selected Period'
}) => {
  const [showAllGroups, setShowAllGroups] = useState<boolean>(false);
  const [showAllResidual, setShowAllResidual] = useState<boolean>(false);
  const [showMethodDetails, setShowMethodDetails] = useState<boolean>(false);

  const { allGroups, totalAttributedWSE, coverage } = balanceResult;
  const visibleGroups: MuscleGroupBalance[] = showAllGroups ? allGroups : allGroups.slice(0, 6);
  const visibleResidualItems = showAllResidual
    ? recoveryResult.items
    : recoveryResult.items.slice(0, 6);

  const maxResidual = recoveryResult.maxResidualStimulus;
  const hasAnyResidual = maxResidual > 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ------------------------------------------------------------- */}
        {/* COLUMN 1: ESTIMATED MUSCLE STIMULUS (SHARE DISTRIBUTION) */}
        {/* ------------------------------------------------------------- */}
        <div className="flex flex-col justify-between">
          <div>
            {/* Card Header */}
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h3 className={TYPOGRAPHY.cardTitle}>
                    Estimated Muscle Stimulus
                  </h3>
                </div>
                <p className={cn(TYPOGRAPHY.bodySecondary, "mt-1")}>
                  Window: <strong className="text-zinc-200">{timeRangeLabel}</strong> · Share of total attributed WSE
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

            {/* Mapped-set coverage & WSE multi-muscle notice */}
            <div className={cn("p-2.5 mb-4 border space-y-1", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-300">
                <span className="text-zinc-400">Mapped-set coverage:</span>
                <span className="font-mono font-medium tabular-nums text-white">
                  {coverage.totalEligibleSets === 0
                    ? '—'
                    : `${coverage.curatedSets + (coverage.userStructuredSets || 0) + coverage.inferredSets} / ${coverage.totalEligibleSets} sets`}
                </span>
                <span className="text-emerald-400 font-mono font-bold tabular-nums">
                  {coverage.coveragePercent !== null
                    ? `(${coverage.coveragePercent}%)`
                    : '(—)'}
                </span>
              </div>
              <p className={cn(TYPOGRAPHY.helperText)}>
                Percentages show each muscle’s share of total attributed WSE; WSE is an estimate; one completed set can contribute to multiple muscles.
              </p>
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
                  // Share bar strictly tracks actual sharePercent (0-100%), not relative to maxWse
                  const fillPercent = group.sharePercent;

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

                      {/* Progress Track scaled strictly by sharePercent */}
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
        </div>

        {/* ------------------------------------------------------------- */}
        {/* COLUMN 2: RECENT WORKLOAD ESTIMATE (14-DAY RESIDUAL WSE) */}
        {/* ------------------------------------------------------------- */}
        <div
          className={cn(
            "flex flex-col justify-between pt-6 border-t lg:pt-0 lg:border-t-0 lg:border-l lg:pl-6",
            BORDER.subtle
          )}
        >
          <div>
            {/* Card Header */}
            <div className="flex items-start justify-between gap-3 mb-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h3 className={TYPOGRAPHY.cardTitle}>
                    Recent Workload Estimate
                  </h3>
                </div>
                <p className={cn(TYPOGRAPHY.bodySecondary, "mt-1")}>
                  Rolling 14-day recency-weighted Residual WSE (independent of {timeRangeLabel})
                </p>
              </div>

              <div className="text-right shrink-0">
                <span className={cn(TYPOGRAPHY.label, "text-zinc-400")}>Rolling</span>
                <div className="text-xs font-mono text-zinc-300 tabular-nums">
                  14 Days
                </div>
              </div>
            </div>

            <p className={cn(TYPOGRAPHY.helperText, "mb-4")}>
              Bars scaled relative to highest residual · Recency-weighted workload indicator only (not physiological recovery, readiness, fatigue, or injury risk).
            </p>

            {/* Residual Item List or Empty State */}
            {!hasAnyResidual ? (
              <div className="py-8 text-center text-xs text-zinc-400">
                No recent stimulus recorded in the 14-day window.
              </div>
            ) : (
              <div className="space-y-3">
                {visibleResidualItems.map((item, idx) => {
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

                          {/* Residual WSE with 2-decimal precision */}
                          <span className="shrink-0 font-mono font-bold text-xs text-emerald-400 tabular-nums">
                            {item.residualStimulus.toFixed(2)} <span className={TYPOGRAPHY.unit}>Residual WSE</span>
                          </span>
                        </div>
                      </div>

                      {/* Activity Bar scaled relative to highest residual */}
                      <ProgressBar
                        value={item.residualStimulus > 0 ? fillPercent : 0}
                        max={100}
                        minVisiblePercent={3}
                        color="emerald"
                        fillClassName="bg-emerald-500/80 group-hover:bg-emerald-400"
                        aria-label={`${item.label} residual workload ${item.residualStimulus.toFixed(2)} Residual WSE`}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            {/* Independent View All (15) / Show Top 6 Toggle */}
            {hasAnyResidual && recoveryResult.items.length > 6 && (
              <div className={cn("mt-4 pt-3 border-t flex justify-center", BORDER.subtle)}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    haptics.selection();
                    setShowAllResidual((prev) => !prev);
                  }}
                  aria-expanded={showAllResidual}
                  icon={showAllResidual ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  iconPosition="right"
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 text-xs text-zinc-400 hover:text-white")}
                >
                  {showAllResidual ? 'Show Top 6' : `View All (${recoveryResult.items.length})`}
                </Button>
              </div>
            )}

            {/* Footer Peak Summary */}
            <div className={cn("mt-4 pt-3 border-t flex items-center justify-between", TYPOGRAPHY.caption, BORDER.subtle)}>
              <span>Peak 14D residual</span>
              <span className="font-mono text-zinc-300">
                {hasAnyResidual ? `Peak: ${recoveryResult.items[0]?.label}` : 'No recent stimulus'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ONE Consolidated Method & Workload Details Disclosure */}
      <div className={cn("border", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
        <div className="flex items-center justify-between px-3 py-2 gap-2">
          <span className={cn(TYPOGRAPHY.label, "text-zinc-400")}>
            Method & workload details
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              haptics.selection();
              setShowMethodDetails((prev) => !prev);
            }}
            icon={<Info className="w-3.5 h-3.5" />}
            aria-label="Toggle method and workload details"
            aria-expanded={showMethodDetails}
            className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 px-2 text-zinc-400 hover:text-white")}
          >
            {showMethodDetails ? 'Hide Method & Workload Details' : 'Method & workload details'}
          </Button>
        </div>

        {showMethodDetails && (
          <div className={cn("px-3 pb-3 pt-2 border-t space-y-3", TYPOGRAPHY.bodySecondary, BORDER.standard)}>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span>Curated: <strong className="text-zinc-200 font-mono">{coverage.curatedSets}</strong></span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span>Structured: <strong className="text-zinc-200 font-mono">{coverage.userStructuredSets || 0}</strong></span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span>Inferred: <strong className="text-zinc-200 font-mono">{coverage.inferredSets}</strong></span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span>Unclassified: <strong className="text-zinc-400 font-mono">{coverage.unclassifiedSets}</strong></span>
            </div>

            <div className="space-y-1">
              <p className={cn(TYPOGRAPHY.helperText, "leading-relaxed")}>
                WSE role weights: Primary <strong className="text-zinc-200 font-mono">1.00 WSE</strong> · Secondary strong <strong className="text-zinc-200 font-mono">0.50 WSE</strong> · Secondary moderate <strong className="text-zinc-200 font-mono">0.25 WSE</strong>. WSE is an estimate; one completed set can contribute to multiple muscles.
              </p>
              <p className={cn(TYPOGRAPHY.helperText, "leading-relaxed")}>
                Mapped-set coverage measures how many eligible sets could be mapped to muscles; it does not measure the accuracy of the underlying biomechanical mapping.
              </p>
              <p className={cn(TYPOGRAPHY.helperText, "leading-relaxed")}>
                Residual WSE uses a 2-day half-life exponential decay (t½ = 2d) over 14 days to summarize recent workload only — it does not measure physiological recovery, readiness, fatigue, or injury risk.
              </p>
            </div>

            <div className={cn("grid grid-cols-3 gap-2 p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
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
          </div>
        )}
      </div>
    </div>
  );
};
