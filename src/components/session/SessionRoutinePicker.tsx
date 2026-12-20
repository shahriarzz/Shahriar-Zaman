import React from 'react';
import { ActiveSessionDraft, Routine } from '../../types/fitness';
import { Banner, Button, Card, Grid, SectionHeader, Stack } from '../ui';
import { CONTROL_HEIGHT } from '../../styles/tokens';
import { cn } from '../../lib/utils';

export interface SessionRoutinePickerProps {
  routines: Routine[];
  activeSession: ActiveSessionDraft | null;
  persistenceError: string | null;
  onRetryFlush: () => void;
  onSelectRoutine: (routine: Routine) => Promise<void> | void;
}

export const SessionRoutinePicker: React.FC<SessionRoutinePickerProps> = ({
  routines,
  activeSession,
  persistenceError,
  onRetryFlush,
  onSelectRoutine,
}) => {
  const selectableRoutines = (routines || []).filter((r) => r.status !== 'archived' && r.type !== 'rest');

  return (
    <Stack spacing="xl" className="py-20">
      {persistenceError && (
        <Banner
          variant="warning"
          size="compact"
          badge="DRAFT STORAGE ISSUE"
          title="Active workout storage error"
          description={persistenceError}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={onRetryFlush}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              Retry
            </Button>
          }
        />
      )}
      <SectionHeader
        size="section"
        title="Select a Routine to Begin"
        className="text-center sm:text-center items-center"
      />
      <Grid cols={1} colsSm={2} gap="md">
        {selectableRoutines.map((r, rIdx) => (
          <Card
            key={r.id ? `r-${r.id}-${rIdx}` : `r-${rIdx}`}
            variant="interactive"
            padding="standard"
            onClick={() => void onSelectRoutine(r)}
            className="text-left cursor-pointer"
          >
            <div className="text-xs font-mono text-zinc-400 uppercase mb-1">
              {r.type} · {r.exerciseAssignments.length} exercises
            </div>
            <div className="font-bold text-white text-base">{r.name}</div>
            {activeSession && activeSession.routineId === r.id && (
              <div className="text-xs font-mono text-orange-400 mt-1">In progress · Resume</div>
            )}
          </Card>
        ))}
      </Grid>
    </Stack>
  );
};
