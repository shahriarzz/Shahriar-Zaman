import React from 'react';
import { ChevronRight } from 'lucide-react';
import { useDashboardData } from '../../hooks/useDashboardData';
import {
  Section,
  Badge,
  Button,
  ListRow,
  WorkoutColorIndicator,
  SURFACE,
  BORDER,
  RADIUS,
  SHADOW,
  TYPOGRAPHY,
  CONTROL_HEIGHT,
  TRANSITION,
} from '../ui';
import { cn } from '../../lib/utils';

type DashboardData = ReturnType<typeof useDashboardData>;

interface DashboardRoutineLibrarySectionProps {
  routines: DashboardData['routines'];
  onStartWorkout: (id: string) => void;
}

export const DashboardRoutineLibrarySection: React.FC<DashboardRoutineLibrarySectionProps> = ({
  routines,
  onStartWorkout,
}) => {
  const [isDropdownOpen, setIsDropdownOpen] = React.useState(false);
  const triggerButtonRef = React.useRef<HTMLButtonElement>(null);
  const dropdownContainerRef = React.useRef<HTMLDivElement>(null);

  // Close dropdown on pointerdown outside
  React.useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (
        isDropdownOpen &&
        dropdownContainerRef.current &&
        !dropdownContainerRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isDropdownOpen]);

  // Close dropdown on Escape and restore focus to trigger button
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isDropdownOpen && event.key === 'Escape') {
        event.preventDefault();
        setIsDropdownOpen(false);
        triggerButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDropdownOpen]);

  return (
    <Section
      eyebrow="Protocols"
      eyebrowColor="zinc"
      title="Routine Library"
      variant="standard"
      padding="compact"
    >
      <div ref={dropdownContainerRef} className="relative dropdown-container">
        <Button
          ref={triggerButtonRef}
          variant="secondary"
          fullWidth
          aria-expanded={isDropdownOpen}
          aria-controls="routine-library-dropdown"
          aria-haspopup="true"
          onClick={() => {
            setIsDropdownOpen(!isDropdownOpen);
          }}
          className={cn(
            "p-4 pr-6 font-mono text-xs uppercase tracking-wider justify-between items-center text-left",
            CONTROL_HEIGHT.touchTarget,
            "sm:min-h-[40px] sm:min-w-0",
            SURFACE.recessed
          )}
          rightIcon={
            <ChevronRight size={16} className={cn("text-zinc-500", TRANSITION.transform, isDropdownOpen && "rotate-90")} />
          }
        >
          <span className="text-zinc-300">Browse All Routines</span>
        </Button>

        {isDropdownOpen && (
          <div
            id="routine-library-dropdown"
            className={cn(
              "absolute z-40 left-0 right-0 mt-2 border p-2 space-y-1 max-h-[60vh] overflow-y-auto custom-scrollbar",
              SURFACE.elevated,
              BORDER.standard,
              RADIUS.card,
              SHADOW.elevation
            )}
          >
            {routines.map((r) => {
              const isRest = r.type === 'rest';
              return (
                <ListRow
                  key={r.id}
                  disabled={isRest}
                  onClick={() => {
                    if (!isRest) {
                      onStartWorkout(r.id);
                      setIsDropdownOpen(false);
                    }
                  }}
                  leading={<WorkoutColorIndicator type={r.type} size="sm" />}
                  content={
                    <div>
                      <div className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-white")}>{r.name}</div>
                      <div className={cn(TYPOGRAPHY.caption, "mt-1 uppercase")}>
                        {r.type}
                      </div>
                    </div>
                  }
                  trailing={
                    !isRest ? (
                      <div className="flex items-center gap-2">
                        <Badge label={`${r.exerciseAssignments.length} EXERCISES`} color="zinc" variant="subtle" />
                        <ChevronRight size={14} className="text-zinc-500" />
                      </div>
                    ) : undefined
                  }
                />
              );
            })}
          </div>
        )}
      </div>
    </Section>
  );
};
