import React from 'react';
import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { Button, CONTROL_HEIGHT, RADIUS, TYPOGRAPHY } from '../ui';
import { cn } from '../../lib/utils';

export interface DataResetSectionProps {
  loadingAction: string | null;
  onResetProgramsAndRoutines: () => void;
  onPurgeLogs: () => void;
}

export const DataResetSection: React.FC<DataResetSectionProps> = ({
  loadingAction,
  onResetProgramsAndRoutines,
  onPurgeLogs,
}) => {
  return (
    <div className={cn('p-4 border border-red-500/25 bg-red-500/[0.03] space-y-3', RADIUS.card)}>
      <div className="space-y-1">
        <h4 className={cn(TYPOGRAPHY.eyebrow, 'text-red-400 font-bold flex items-center gap-1.5')}>
          <AlertTriangle size={12} className="text-red-400 shrink-0" />
          Danger Zone
        </h4>
        <p className={TYPOGRAPHY.bodySecondary}>
          Restore factory programs & routines (preserving history and custom exercises) or permanently delete training logs.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <Button
          variant="outline"
          size="md"
          loading={loadingAction === 'reset_programs'}
          icon={<RotateCcw size={14} />}
          onClick={onResetProgramsAndRoutines}
          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0')}
        >
          {loadingAction === 'reset_programs' ? 'Resetting...' : 'Reset Default Programs & Routines'}
        </Button>

        <Button
          variant="destructive"
          size="md"
          loading={loadingAction === 'purge_logs'}
          icon={<Trash2 size={14} />}
          onClick={onPurgeLogs}
          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0')}
        >
          {loadingAction === 'purge_logs' ? 'Deleting...' : 'Delete Training History'}
        </Button>
      </div>
    </div>
  );
};
