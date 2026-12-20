import React from 'react';
import { History, Save } from 'lucide-react';
import { AutoBackupEntry } from '../../utils/fitnessBackupDb';
import { Badge, BORDER, Button, CONTROL_HEIGHT, RADIUS, SURFACE, TYPOGRAPHY } from '../ui';
import { cn } from '../../lib/utils';

export interface RestorePointsSectionProps {
  checkpointHistory: AutoBackupEntry[];
  loadingAction: string | null;
  restoringTimestamp: string | null;
  onCreateSavepoint: () => void;
  onRestoreCheckpoint: (timestamp: string, desc: string) => void;
}

export const RestorePointsSection: React.FC<RestorePointsSectionProps> = ({
  checkpointHistory,
  loadingAction,
  restoringTimestamp,
  onCreateSavepoint,
  onRestoreCheckpoint,
}) => {
  return (
    <div className={cn('pt-5 border-t space-y-3', BORDER.subtle)}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <History size={14} className="text-zinc-400 shrink-0" />
            <h4 className={cn(TYPOGRAPHY.label, 'text-zinc-200 font-bold')}>
              Restore Points
            </h4>
            <span className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400')}>
              Up to 8 snapshots
            </span>
          </div>
          <p className={TYPOGRAPHY.bodySecondary}>
            GainLog caches local savepoint snapshots before modifications or imports. You can also create manual checkpoints.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          loading={loadingAction === 'savepoint'}
          icon={<Save size={13} className="text-zinc-300" />}
          onClick={onCreateSavepoint}
          className={cn(
            CONTROL_HEIGHT.touchTarget,
            'sm:min-h-[32px] sm:min-w-0 shrink-0 self-start sm:self-auto'
          )}
        >
          {loadingAction === 'savepoint' ? 'Saving...' : 'Create Savepoint'}
        </Button>
      </div>

      <div
        className={cn(
          'max-h-56 overflow-y-auto overflow-x-hidden custom-scrollbar border',
          SURFACE.recessed,
          BORDER.subtle,
          RADIUS.button
        )}
      >
        {checkpointHistory.length === 0 ? (
          <div className={cn('p-4 text-center text-zinc-400', TYPOGRAPHY.bodySecondary)}>
            No restore points available.
          </div>
        ) : (
          <div className={cn('divide-y', BORDER.subtle)}>
            {checkpointHistory.map((b) => {
              const isRestoringThis = restoringTimestamp === b.timestamp;
              return (
                <div
                  key={b.timestamp}
                  className="p-3 flex items-center justify-between gap-3 text-left"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge
                        label={b.changeType}
                        color="zinc"
                        variant="subtle"
                        size="sm"
                      />
                      <span className={cn(TYPOGRAPHY.caption, 'text-zinc-200 font-bold break-words')}>
                        {b.desc}
                      </span>
                    </div>
                    <div className={cn(TYPOGRAPHY.micro, 'text-zinc-400 tabular-nums')}>
                      {new Date(b.timestamp).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </div>
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    loading={isRestoringThis}
                    disabled={Boolean(restoringTimestamp && !isRestoringThis)}
                    onClick={() => onRestoreCheckpoint(b.timestamp, b.desc)}
                    className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 shrink-0')}
                  >
                    {isRestoringThis ? 'Restoring...' : 'Restore'}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
