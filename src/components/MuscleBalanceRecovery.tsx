import React, { useMemo } from 'react';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import {
  selectMuscleBalanceForRange,
  selectMuscleRecovery,
  selectMuscleWorkloadContext,
  MuscleBalanceResult,
  MuscleRecoveryResult,
  MuscleWorkloadContextResult
} from '../utils/muscleIntelligence';
import { MuscleStimulusSummary } from './analytics/MuscleStimulusSummary';

export interface MuscleBalanceRecoveryProps {
  startDate?: string;
  endDate?: string;
  timeRangeLabel?: string;
  referenceDate?: Date | string;
  balanceResult?: MuscleBalanceResult;
  recoveryResult?: MuscleRecoveryResult;
  workloadContext?: MuscleWorkloadContextResult;
}

/**
 * Compatibility wrapper preserving legacy date-range callers/tests while
 * keeping MuscleStimulusSummary purely presentational.
 */
export const MuscleBalanceRecovery: React.FC<MuscleBalanceRecoveryProps> = ({
  startDate,
  endDate,
  timeRangeLabel = 'Selected Period',
  referenceDate,
  balanceResult: providedBalance,
  recoveryResult: providedRecovery,
  workloadContext: providedWorkload
}) => {
  const { index, currentDate } = useFitnessDerivedData();
  const resolvedRefDate = referenceDate ?? currentDate;
  const resolvedStart = startDate ?? '1970-01-01';
  const resolvedEnd = endDate ?? '9999-12-31';

  const balanceResult = useMemo(
    () => providedBalance ?? selectMuscleBalanceForRange(index, resolvedStart, resolvedEnd),
    [providedBalance, index, resolvedStart, resolvedEnd]
  );

  const recoveryResult = useMemo(
    () => providedRecovery ?? selectMuscleRecovery(index, resolvedRefDate),
    [providedRecovery, index, resolvedRefDate]
  );

  const workloadContext = useMemo(
    () => providedWorkload ?? selectMuscleWorkloadContext(index, resolvedRefDate),
    [providedWorkload, index, resolvedRefDate]
  );

  return (
    <MuscleStimulusSummary
      balanceResult={balanceResult}
      recoveryResult={recoveryResult}
      workloadContext={workloadContext}
      timeRangeLabel={timeRangeLabel}
    />
  );
};
