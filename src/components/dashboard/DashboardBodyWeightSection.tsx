import React from 'react';
import { Trash2 } from 'lucide-react';
import { formatDateStr, computeBodyWeightSparklinePoints } from '../../utils/dashboardSelectors';
import { formatWeight } from '../../utils/unitConversion';
import { haptics } from '../../utils/haptics';
import { useConfirm } from '../../context/ConfirmContext';
import { useDashboardData, parseStrictBodyWeight } from '../../hooks/useDashboardData';
import {
  Section,
  EmptyState,
  Button,
  Input,
  Stack,
  ListRow,
  SEMANTIC_COLORS,
  BORDER,
  TYPOGRAPHY,
  CONTROL_HEIGHT,
} from '../ui';
import { cn } from '../../lib/utils';

type DashboardData = ReturnType<typeof useDashboardData>;

interface DashboardBodyWeightSectionProps {
  weightSummary: DashboardData['weightSummary'];
  unitSystem: DashboardData['unitSystem'];
  unitLabel: string;
}

export const DashboardBodyWeightSection: React.FC<DashboardBodyWeightSectionProps> = React.memo(({
  weightSummary,
  unitSystem,
  unitLabel,
}) => {
  const { confirm } = useConfirm();
  const [weightInput, setWeightInput] = React.useState('');
  const [weightError, setWeightError] = React.useState<string | null>(null);
  const [isSubmittingWeight, setIsSubmittingWeight] = React.useState(false);

  const handleLogWeightSubmit = async () => {
    if (isSubmittingWeight) return;
    const { value, error } = parseStrictBodyWeight(weightInput, unitSystem);
    if (error || value === null) {
      haptics.warning();
      setWeightError(error);
      return;
    }
    setWeightError(null);
    setIsSubmittingWeight(true);
    try {
      await weightSummary.logWeight(value);
      haptics.success();
      setWeightInput('');
    } catch (err) {
      haptics.warning();
      setWeightError(err instanceof Error ? err.message : 'Failed to save body weight.');
    } finally {
      setIsSubmittingWeight(false);
    }
  };

  const latestWeightDate =
    weightSummary.latestWeightDate !== undefined
      ? weightSummary.latestWeightDate
      : weightSummary.weightEntries.length > 0
        ? weightSummary.weightEntries.reduce((latest, [d]) => (d > latest ? d : latest), weightSummary.weightEntries[0][0])
        : null;

  const formattedCurrentWeight = (() => {
    const raw = weightSummary.currentWeight;
    if (raw === '--' || raw === '' || raw === null || raw === undefined) return '--';
    const num = Number(raw);
    if (!Number.isFinite(num)) return String(raw);
    return formatWeight(num, unitSystem);
  })();

  return (
    <Section
      eyebrow="Biometrics"
      eyebrowColor="zinc"
      title="Body Weight Tracker"
      padding="section"
    >
      <Stack spacing="lg">
        {/* Current + Input Row */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
          <div className="space-y-1">
            <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Current</span>
            <div className="flex items-end gap-1.5">
              <span className={cn(TYPOGRAPHY.statValueHero, "text-white")}>
                {formattedCurrentWeight}
              </span>
              <span className={TYPOGRAPHY.unit}>{unitLabel}</span>
            </div>
            <span
              data-testid="bodyweight-freshness"
              className={cn(TYPOGRAPHY.caption, "text-zinc-400 font-mono block tabular-nums")}
            >
              {latestWeightDate ? `Last recorded · ${formatDateStr(latestWeightDate)}` : 'No measurements yet'}
            </span>
          </div>

          {/* Quick log input */}
          <div className="flex flex-col gap-1 w-full sm:w-auto">
            <label htmlFor="quick-body-weight-input" className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>
              Body Weight
            </label>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="w-full sm:w-36">
                <Input
                  id="quick-body-weight-input"
                  name="bodyWeight"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.0"
                  unit={unitLabel}
                  value={weightInput}
                  aria-label="Body Weight"
                  onChange={(e) => {
                    setWeightInput(e.target.value);
                    if (weightError) setWeightError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleLogWeightSubmit();
                    }
                  }}
                  aria-invalid={Boolean(weightError)}
                  aria-describedby={weightError ? "body-weight-error" : undefined}
                  className="text-center font-mono font-bold"
                />
              </div>
              <Button
                variant="primary"
                color="orange"
                haptic="none"
                disabled={isSubmittingWeight}
                onClick={handleLogWeightSubmit}
                className={cn("whitespace-nowrap", CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
              >
                {isSubmittingWeight ? 'Logging...' : 'Log'}
              </Button>
            </div>
            {weightError && (
              <p id="body-weight-error" role="alert" className={cn(TYPOGRAPHY.caption, "text-red-400 mt-1")}>
                {weightError}
              </p>
            )}
          </div>
        </div>

        {/* Sparkline (>=2 measurements: proportional by calendar days; 1 measurement: centered dot) */}
        {weightSummary.sparklineData ? (() => {
          const { sorted, min, observedMin, observedMax, range } = weightSummary.sparklineData;
          const safeRange = range > 0 ? range : 1;
          const points = computeBodyWeightSparklinePoints(sorted, min, safeRange);
          const firstDate = sorted[0][0];
          const lastDate = sorted[sorted.length - 1][0];
          const minDisp = formatWeight(observedMin, unitSystem);
          const maxDisp = formatWeight(observedMax, unitSystem);
          const sparklineAriaLabel = `Body weight trend for last ${sorted.length} entries from ${formatDateStr(firstDate)} to ${formatDateStr(lastDate)}, ranging from ${minDisp} ${unitLabel} to ${maxDisp} ${unitLabel}`;

          // Prevent overlapping markers with dense histories while always keeping endpoints readable
          const MAX_SPARKLINE_MARKERS = 6;
          const visibleMarkerIndices = new Set<number>();
          if (sorted.length <= MAX_SPARKLINE_MARKERS) {
            for (let i = 0; i < sorted.length; i++) visibleMarkerIndices.add(i);
          } else {
            visibleMarkerIndices.add(0);
            visibleMarkerIndices.add(sorted.length - 1);
            const step = (sorted.length - 1) / (MAX_SPARKLINE_MARKERS - 1);
            for (let k = 1; k < MAX_SPARKLINE_MARKERS - 1; k++) {
              visibleMarkerIndices.add(Math.round(k * step));
            }
          }

          return (
            <Stack spacing="xs">
              <div
                className="relative h-12 w-full"
                role="img"
                aria-label={sparklineAriaLabel}
              >
                <svg
                  viewBox="0 0 100 32"
                  className="w-full h-full"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <polyline
                    points={points.map(pt => `${pt.x},${pt.y}`).join(' ')}
                    fill="none"
                    stroke={SEMANTIC_COLORS.zinc}
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>

                {/* Overlaid circular point markers: neutral zinc series with orange latest marker */}
                <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
                  {points.map((pt, i) => {
                    if (!visibleMarkerIndices.has(i)) return null;
                    const isLatest = i === points.length - 1;
                    const leftPct = pt.x;
                    const topPct = (pt.y / 32) * 100;
                    return (
                      <div
                        key={`spark-dot-${pt.date}-${i}`}
                        data-testid="bodyweight-marker"
                        data-latest={isLatest ? 'true' : undefined}
                        className={cn(
                          "absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full border-2 border-zinc-950",
                          isLatest ? "bg-orange-500" : "bg-zinc-400"
                        )}
                        style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Min/Max labels */}
              <div className={cn("flex justify-between uppercase", TYPOGRAPHY.caption, "font-mono tabular-nums")} aria-hidden="true">
                <span>{formatDateStr(firstDate)}</span>
                <span className="text-zinc-400">
                  {minDisp}{unitLabel} → {maxDisp}{unitLabel}
                </span>
                <span>{formatDateStr(lastDate)}</span>
              </div>
            </Stack>
          );
        })() : weightSummary.weightEntries.length === 1 ? (() => {
          const [singleDate, singleWeight] = weightSummary.weightEntries[0];
          const singlePoint = computeBodyWeightSparklinePoints(weightSummary.weightEntries, singleWeight - 0.5, 1)[0];
          const singleDisp = formatWeight(singleWeight, unitSystem);
          return (
            <Stack spacing="xs">
              <div
                className="relative h-12 w-full"
                role="img"
                aria-label={`Single body weight measurement on ${formatDateStr(singleDate)}: ${singleDisp} ${unitLabel}`}
              >
                <svg viewBox="0 0 100 32" className="w-full h-full" preserveAspectRatio="none" aria-hidden="true" />
                <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
                  <div
                    data-testid="bodyweight-marker"
                    data-latest="true"
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full border-2 border-zinc-950 bg-orange-500"
                    style={{ left: `${singlePoint.x}%`, top: `${(singlePoint.y / 32) * 100}%` }}
                  />
                </div>
              </div>
              <div className={cn("flex justify-between uppercase", TYPOGRAPHY.caption, "font-mono tabular-nums")} aria-hidden="true">
                <span>{formatDateStr(singleDate)}</span>
                <span className="text-zinc-400">{singleDisp}{unitLabel}</span>
              </div>
            </Stack>
          );
        })() : null}

        {/* Empty state */}
        {weightSummary.weightEntries.length === 0 && (
          <EmptyState
            size="compact"
            title="No Weight Records"
            description="Log your first weigh-in above to track biometrics."
          />
        )}

        {/* Recent Entries */}
        {weightSummary.recentWeightLogs.length > 0 && (
          <div className={cn("border-t pt-4 space-y-2", BORDER.subtle)}>
            <div className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Recent Logs</div>
            <Stack spacing="xs" className="max-h-36 overflow-y-auto custom-scrollbar pr-1">
              {weightSummary.recentWeightLogs.map(([date, weight]) => (
                <ListRow
                  key={date}
                  content={
                    <div className="flex items-center gap-3">
                      <span className="text-zinc-400 font-mono text-xs">{formatDateStr(date)}</span>
                      <span className="text-white font-mono font-bold text-xs">
                        {formatWeight(weight, unitSystem)} <span className={cn(TYPOGRAPHY.unit, "ml-0.5")}>{unitLabel}</span>
                      </span>
                    </div>
                  }
                  trailing={
                    <Button
                      variant="ghost"
                      size="icon"
                      icon={<Trash2 size={14} />}
                      onClick={async () => {
                        const proceed = await confirm({
                          title: 'Delete Weight Log',
                          message: `Are you sure you want to delete your weight log for ${formatDateStr(date)}?`,
                          confirmText: 'Delete Entry',
                          isDanger: true,
                        });
                        if (proceed) {
                          await weightSummary.deleteWeight(date);
                        }
                      }}
                      className="relative after:content-[''] after:absolute after:-inset-0.5 text-zinc-600 hover:text-red-400"
                      title="Delete weight entry"
                      aria-label={`Delete weight entry for ${formatDateStr(date)}`}
                    />
                  }
                />
              ))}
            </Stack>
          </div>
        )}
      </Stack>
    </Section>
  );
});
