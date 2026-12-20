import React from 'react';
import { Check, Moon, Trash2 } from 'lucide-react';
import { Button, Card, Input, ListRow } from '../ui';
import { BORDER, CONTROL_HEIGHT, RADIUS, SURFACE, TYPOGRAPHY } from '../../styles/tokens';
import { cn } from '../../lib/utils';

export interface RestDayProtocolCardProps {
  restNotes: string[];
  newRestNote: string;
  onNewRestNoteChange: (val: string) => void;
  onAddRestNote: () => void;
  onDeleteRestNote: (index: number) => void;
}

export const RestDayProtocolCard: React.FC<RestDayProtocolCardProps> = ({
  restNotes,
  newRestNote,
  onNewRestNoteChange,
  onAddRestNote,
  onDeleteRestNote,
}) => (
  <Card variant="standard" surface="recessed" padding="section" className="space-y-6">
    <div className="flex items-center gap-3">
      <div className={cn('p-3 text-zinc-400 border', RADIUS.card, SURFACE.subtle, BORDER.standard)}>
        <Moon size={24} className="text-orange-400" />
      </div>
      <div>
        <h3 className={cn(TYPOGRAPHY.label, 'text-white text-sm font-bold')}>
          Recovery & Regeneration Phase
        </h3>
        <p className={cn(TYPOGRAPHY.body, 'text-xs text-zinc-400')}>
          No heavy resistance training scheduled. Focus on hydration, nutrition targets, and sleep.
        </p>
      </div>
    </div>

    <div className="space-y-3 pt-2">
      <label className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400 block')}>
        Recovery Protocol Checkpoints
      </label>
      <div className="space-y-2">
        {restNotes.map((noteItem, idx) => (
          <ListRow
            key={idx}
            leading={<Check size={14} className="text-emerald-400 shrink-0" />}
            content={<span className="break-words">{noteItem}</span>}
            trailing={
              <Button
                variant="ghost"
                size="icon"
                icon={<Trash2 size={13} />}
                className="text-zinc-500 hover:text-red-400"
                aria-label="Delete rest note"
                title="Delete rest note"
                onClick={() => onDeleteRestNote(idx)}
              />
            }
          />
        ))}
      </div>

      <div className="flex gap-2 pt-2">
        <Input
          size="sm"
          placeholder="Add recovery target (e.g. 150g Protein, 3L Water, 8h Sleep)..."
          value={newRestNote}
          onChange={(e) => onNewRestNoteChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onAddRestNote();
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          onClick={onAddRestNote}
          disabled={!newRestNote.trim()}
          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
        >
          Add
        </Button>
      </div>
    </div>
  </Card>
);
