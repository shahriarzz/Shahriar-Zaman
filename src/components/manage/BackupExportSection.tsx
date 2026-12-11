import React from 'react';
import { Check, ClipboardCopy, Download, FileSpreadsheet } from 'lucide-react';
import { Button, CONTROL_HEIGHT, RADIUS, SURFACE, BORDER, TYPOGRAPHY } from '../ui';
import { cn } from '../../lib/utils';

export interface BackupExportSectionProps {
  loadingAction: string | null;
  copied: boolean;
  onExportJson: () => void;
  onExportCsv: () => void;
  onCopyJson: () => void;
}

export const BackupExportSection: React.FC<BackupExportSectionProps> = ({
  loadingAction,
  copied,
  onExportJson,
  onExportCsv,
  onCopyJson,
}) => {
  return (
    <div
      className={cn(
        'p-4 border flex flex-col justify-between items-start gap-4',
        SURFACE.subtle,
        BORDER.subtle,
        RADIUS.card
      )}
    >
      <div className="space-y-1">
        <span className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400 block')}>Export</span>
        <h4 className={cn(TYPOGRAPHY.label, 'text-zinc-200')}>Data Archives</h4>
        <p className={TYPOGRAPHY.bodySecondary}>
          Export full Schema v3 database JSON backups or download completed sets as spreadsheet-ready CSV in your display units.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row gap-2 w-full flex-wrap">
        <Button
          variant="outline"
          size="md"
          loading={loadingAction === 'export'}
          icon={<Download size={13} className="text-zinc-400" />}
          onClick={onExportJson}
          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0 flex-1')}
        >
          {loadingAction === 'export' ? 'Exporting...' : 'Download JSON'}
        </Button>

        <Button
          variant="outline"
          size="md"
          loading={loadingAction === 'csv'}
          icon={<FileSpreadsheet size={13} className="text-zinc-400" />}
          onClick={onExportCsv}
          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0 flex-1')}
        >
          {loadingAction === 'csv' ? 'Exporting...' : 'Export CSV'}
        </Button>

        <Button
          variant="outline"
          size="md"
          loading={loadingAction === 'copy'}
          icon={copied ? <Check size={13} className="text-emerald-400" /> : <ClipboardCopy size={13} />}
          onClick={onCopyJson}
          className={cn(
            CONTROL_HEIGHT.touchTarget,
            'sm:min-h-[40px] sm:h-10 sm:min-w-0 whitespace-nowrap shrink-0'
          )}
        >
          {copied ? 'Copied!' : 'Copy JSON'}
        </Button>
      </div>
    </div>
  );
};
