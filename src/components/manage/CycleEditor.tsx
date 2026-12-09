import React, { useMemo } from 'react';
import { Calendar } from 'lucide-react';
import { ProgramSchedule, Routine, TrainingProgram } from '../../types/fitness';
import { useFitness } from '../../context/FitnessContext';
import { ProgramScheduleEditor } from './ProgramScheduleEditor';
import { EmptyState } from '../ui';

export interface CycleEditorProps {
  program?: TrainingProgram | null;
  routines?: Routine[];
  onSaveSchedule?: (
    programId: string,
    schedule: ProgramSchedule
  ) => Promise<{ success: boolean; warnings?: string[]; error?: string }>;
  onSelectRoutine?: (routineId: string) => void;
}

export const CycleEditor: React.FC<CycleEditorProps> = ({
  program,
  routines,
  onSaveSchedule,
  onSelectRoutine,
}) => {
  const fitness = useFitness();
  const targetProgram = program ?? fitness.activeProgram;
  const resolvedRoutines = routines ?? fitness.routines;
  const handleSaveSchedule = onSaveSchedule ?? fitness.updateProgramSchedule;

  const usableRoutines = useMemo(
    () => (Array.isArray(resolvedRoutines) ? resolvedRoutines : []),
    [resolvedRoutines]
  );

  if (!targetProgram) {
    return (
      <EmptyState
        icon={Calendar}
        title="No Program Selected"
        description="Activate or select a training program to configure its rotation or weekly schedule."
      />
    );
  }

  return (
    <ProgramScheduleEditor
      program={targetProgram}
      routines={usableRoutines}
      onSaveSchedule={handleSaveSchedule}
      onSelectRoutine={onSelectRoutine ?? (() => {})}
    />
  );
};
