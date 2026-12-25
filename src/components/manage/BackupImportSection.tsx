import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Upload } from 'lucide-react';
import { UnitSystem } from '../../types/fitness';
import { BackupImportPreviewResult } from '../../hooks/useFitnessBackups';
import {
  Badge,
  Banner,
  Button,
  Card,
  SegmentedControl,
  Textarea,
  BORDER,
  CONTROL_HEIGHT,
  MOTION_CONFIG,
  RADIUS,
  SURFACE,
  TYPOGRAPHY,
} from '../ui';
import { cn } from '../../lib/utils';

export interface PendingImportState {
  sourceLabel: string;
  rawJson: string;
  importUnitSystem: UnitSystem;
  preview: BackupImportPreviewResult;
}

export interface BackupImportSectionProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  loadingAction: string | null;
  showPasteBox: boolean;
  importUnitSystem: UnitSystem;
  pendingImport: PendingImportState | null;
  onChangeImportUnitSystem: (unit: UnitSystem) => void;
  onFileUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onTogglePasteBox: () => void;
}

export const BackupImportSection: React.FC<BackupImportSectionProps> = ({
  fileInputRef,
  loadingAction,
  showPasteBox,
  importUnitSystem,
  pendingImport,
  onChangeImportUnitSystem,
  onFileUpload,
  onTogglePasteBox,
}) => {
  const isStagedV3 = pendingImport?.preview.summary?.sourceSchemaVersion === 3;

  return (
    <div
      className={cn(
        'p-4 border flex flex-col justify-between items-start gap-4',
        SURFACE.subtle,
        BORDER.subtle,
        RADIUS.card
      )}
    >
      <div className="space-y-2 w-full">
        <span className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400 block')}>Import</span>
        <h4 className={cn(TYPOGRAPHY.label, 'text-zinc-200')}>Safe Backup Preview & Restore</h4>
        <p className={TYPOGRAPHY.bodySecondary}>
          Backups are validated before replacing state. Schema v3 backups store canonical metric values; choose the source unit system for legacy v1/v2 backups.
        </p>

        {!isStagedV3 ? (
          <div className="pt-1 space-y-1">
            <span className={cn(TYPOGRAPHY.micro, 'text-zinc-400 block')}>
              Legacy Backup Weight Units (v1/v2 only)
            </span>
            <SegmentedControl<UnitSystem>
              size="sm"
              value={importUnitSystem}
              onChange={onChangeImportUnitSystem}
              accent="zinc"
              options={[
                { value: 'metric', label: 'Metric (kg)' },
                { value: 'imperial', label: 'Imperial (lbs)' },
              ]}
            />
          </div>
        ) : (
          <p className={cn(TYPOGRAPHY.micro, 'text-zinc-400 pt-1')}>
            Schema v3 canonical metric storage detected — unit conversion bypassed.
          </p>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2 w-full">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          onChange={onFileUpload}
          disabled={loadingAction === 'upload'}
          className="hidden"
          aria-hidden="true"
        />
        <Button
          variant="secondary"
          size="md"
          fullWidth
          loading={loadingAction === 'upload'}
          icon={<Upload size={14} />}
          onClick={() => fileInputRef.current?.click()}
          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0')}
        >
          {loadingAction === 'upload' ? 'Validating...' : 'Upload File'}
        </Button>

        <Button
          variant="outline"
          size="md"
          onClick={onTogglePasteBox}
          className={cn(
            CONTROL_HEIGHT.touchTarget,
            'sm:min-h-[40px] sm:h-10 sm:min-w-0 whitespace-nowrap shrink-0'
          )}
        >
          {showPasteBox ? 'Close' : 'Paste JSON'}
        </Button>
      </div>
    </div>
  );
};

export interface BackupImportDrawerProps {
  showPasteBox: boolean;
  pastedJson: string;
  pendingImport: PendingImportState | null;
  loadingAction: string | null;
  shouldReduceMotion: boolean;
  onChangePastedJson: (value: string) => void;
  onPreviewPaste: () => void;
  onCancelPendingImport: () => void;
  onConfirmPendingImport: () => void;
}

export const BackupImportDrawer: React.FC<BackupImportDrawerProps> = ({
  showPasteBox,
  pastedJson,
  pendingImport,
  loadingAction,
  shouldReduceMotion,
  onChangePastedJson,
  onPreviewPaste,
  onCancelPendingImport,
  onConfirmPendingImport,
}) => {
  return (
    <>
      <AnimatePresence>
        {showPasteBox && (
          <motion.div
            initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
            animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
            exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
            transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
            className={cn('overflow-hidden p-4 border space-y-3', SURFACE.recessed, BORDER.standard, RADIUS.card)}
          >
            <Textarea
              label="Raw Backup JSON Structure"
              value={pastedJson}
              onChange={(e) => onChangePastedJson(e.target.value)}
              placeholder='Paste your backup JSON string here... (e.g., {"schemaVersion": 3, ...})'
              rows={4}
            />
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChangePastedJson('')}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Clear
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!pastedJson.trim()}
                onClick={onPreviewPaste}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Preview Import
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {pendingImport && pendingImport.preview.summary && (
        <Card variant="featured" padding="standard" className="space-y-3" data-testid="import-preview-card">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="space-y-0.5">
              <span className={cn(TYPOGRAPHY.eyebrow, 'text-orange-400 block')}>
                Import Preview · {pendingImport.sourceLabel}
              </span>
              <h4 className="font-bold text-white text-sm">
                {pendingImport.preview.summary.sourceSchemaVersion === 3
                  ? 'Schema v3 Backup Ready (canonical metric)'
                  : `Schema v${pendingImport.preview.summary.sourceSchemaVersion} Backup Ready (${pendingImport.importUnitSystem})`}
              </h4>
            </div>
            <Badge
              label={`${pendingImport.preview.summary.logsCount} Sessions`}
              color="orange"
              variant="subtle"
              size="sm"
            />
          </div>

          <div className={cn(TYPOGRAPHY.label, 'text-zinc-300 flex flex-wrap gap-3 tabular-nums')}>
            <span>{pendingImport.preview.summary.programsCount} Programs</span>
            <span>·</span>
            <span>{pendingImport.preview.summary.routinesCount} Routines</span>
            <span>·</span>
            <span>{pendingImport.preview.summary.exerciseDefinitionsCount} Exercises</span>
            {pendingImport.preview.summary.archivedDefinitionsCount > 0 && (
              <>
                <span>·</span>
                <span>{pendingImport.preview.summary.archivedDefinitionsCount} Archived</span>
              </>
            )}
          </div>

          {pendingImport.preview.summary.warnings.length > 0 && (
            <Banner
              variant="warning"
              size="compact"
              title="Import notices"
              description={pendingImport.preview.summary.warnings.join(' · ')}
            />
          )}

          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={onCancelPendingImport}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={loadingAction === 'confirm_import'}
              onClick={onConfirmPendingImport}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Confirm Import
            </Button>
          </div>
        </Card>
      )}
    </>
  );
};
