import React, { useMemo, useState } from 'react';
import { Search, Check } from 'lucide-react';
import { ExerciseDefinition } from '../../types/fitness';
import {
  filterExerciseDefinitions,
  formatEquipmentSummary,
  formatMuscleSummary,
} from '../../utils/exerciseResolver';
import { Button, Input, Badge, Card, TYPOGRAPHY, BORDER, SURFACE, RADIUS, CONTROL_HEIGHT, TRANSITION } from '../ui';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';

export interface ExerciseAlternativePickerProps {
  definitions: ExerciseDefinition[];
  excludeDefinitionId: string;
  selectedAlternativeIds: string[];
  onChange: (nextIds: string[]) => void;
  maxHeightClass?: string;
}

export const ExerciseAlternativePicker: React.FC<ExerciseAlternativePickerProps> = ({
  definitions,
  excludeDefinitionId,
  selectedAlternativeIds,
  onChange,
  maxHeightClass = 'max-h-56',
}) => {
  const [query, setQuery] = useState('');

  const selectedSet = useMemo(() => new Set(selectedAlternativeIds), [selectedAlternativeIds]);

  const candidates = useMemo(() => {
    return filterExerciseDefinitions(definitions, {
      archiveFilter: 'active',
      query,
    })
      .filter((d) => d.id !== excludeDefinitionId)
      .sort((a, b) => {
        const aSel = selectedSet.has(a.id) ? 0 : 1;
        const bSel = selectedSet.has(b.id) ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
        return a.name.localeCompare(b.name);
      });
  }, [definitions, excludeDefinitionId, query, selectedSet]);

  const toggleAlternative = (id: string) => {
    haptics.selection();
    if (selectedSet.has(id)) {
      onChange(selectedAlternativeIds.filter((existingId) => existingId !== id));
    } else {
      onChange([...selectedAlternativeIds, id]);
    }
  };

  return (
    <Card variant="standard" surface="recessed" padding="compact" className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className={cn(TYPOGRAPHY.label, 'text-zinc-200')}>
          Substitutable Alternatives ({selectedAlternativeIds.length})
        </span>
        {selectedAlternativeIds.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange([])}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 text-zinc-400 hover:text-white')}
          >
            Clear All
          </Button>
        )}
      </div>

      <Input
        size="sm"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Filter alternatives by name, muscle, or equipment..."
        leftIcon={<Search size={13} className="text-zinc-500" />}
        aria-label="Filter exercise alternatives"
        className={cn(CONTROL_HEIGHT.touchTarget, 'h-11 sm:min-h-[32px] sm:min-w-0 sm:h-8')}
      />

      <div className={cn(maxHeightClass, 'overflow-y-auto custom-scrollbar space-y-1.5 pr-1')}>
        {candidates.length === 0 ? (
          <div className={cn('p-3 text-center text-zinc-400', TYPOGRAPHY.bodySecondary)}>
            No active exercises match your search.
          </div>
        ) : (
          candidates.map((def) => {
            const isSelected = selectedSet.has(def.id);
            const eqSummary = formatEquipmentSummary(def.equipment, def.customEquipment);
            const muscleSummary = formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, def.target);
            return (
              <div
                key={def.id}
                className={cn(
                  'p-2.5 border flex items-center justify-between gap-2',
                  RADIUS.button,
                  BORDER.standard,
                  isSelected ? 'bg-orange-500/10 border-orange-500/40' : SURFACE.subtle,
                  TRANSITION.colors
                )}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-white break-words">{def.name}</span>
                    {eqSummary && (
                      <Badge label={eqSummary} color="zinc" variant="outline" size="sm" dot={false} />
                    )}
                  </div>
                  <div className={cn(TYPOGRAPHY.micro, 'text-zinc-400 break-words')}>
                    {muscleSummary}
                  </div>
                </div>

                <Button
                  variant={isSelected ? 'primary' : 'outline'}
                  size="sm"
                  aria-pressed={isSelected}
                  icon={isSelected ? <Check size={12} /> : undefined}
                  onClick={() => toggleAlternative(def.id)}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 shrink-0')}
                >
                  {isSelected ? 'Selected' : 'Select'}
                </Button>
              </div>
            );
          })
        )}
      </div>
    </Card>
  );
};
