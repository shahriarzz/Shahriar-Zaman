import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  Download,
  Upload,
  Save,
  History,
  ClipboardCopy,
  Check,
  RotateCcw,
  Trash2,
  Activity,
  AlertTriangle,
  FileSpreadsheet,
} from 'lucide-react';
import { useFitness } from '../../context/FitnessContext';
import { useConfirm } from '../../context/ConfirmContext';
import { SessionLog, UnitSystem } from '../../types/fitness';
import { BackupImportPreviewResult } from '../../hooks/useFitnessBackups';
import { isCompletedSession } from '../../utils/fitnessCalculations';
import { haptics } from '../../utils/haptics';
import {
  Section,
  Button,
  Banner,
  Badge,
  Card,
  SegmentedControl,
  Textarea,
  Stack,
  Grid,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  CONTROL_HEIGHT,
} from '../ui';
import { cn } from '../../lib/utils';

interface BannerMessage {
  type: 'success' | 'destructive' | 'warning' | 'info';
  text: string;
}

interface PendingImportState {
  sourceLabel: string;
  rawJson: string;
  importUnitSystem: UnitSystem;
  preview: BackupImportPreviewResult;
}

export const DataMaintenanceSection: React.FC = () => {
  const {
    programs,
    routines,
    logs,
    exerciseDefinitions,
    appState,
    resetDefaultProgramsAndRoutines,
    resetLogs,
    exportBackup,
    exportHistoryCsv,
    validateBackupImport,
    importBackup,
    getAutoBackups,
    restoreAutoBackup,
    createManualBackup,
    retryPendingCloudSync,
    hasPendingCloudSync,
    pendingCloudSyncError,
    databaseLifecycleState,
    retryStorageCommit,
    isBackupsLoading,
  } = useFitness();
  const { confirm } = useConfirm();
  const shouldReduceMotion = useReducedMotion();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [restoringTimestamp, setRestoringTimestamp] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<BannerMessage | null>(null);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pastedJson, setPastedJson] = useState('');
  const [importUnitSystem, setImportUnitSystem] = useState<UnitSystem>(
    appState.preferences?.unitSystem ?? 'metric'
  );
  const [pendingImport, setPendingImport] = useState<PendingImportState | null>(null);
  const [copied, setCopied] = useState(false);
  const [autoBackupsTick, setAutoBackupsTick] = useState(0);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => clearTimeout(id));
      timersRef.current.clear();
    };
  }, []);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
  }, []);

  const dataHealthInfo = useMemo(() => {
    const totalPrograms = (programs || []).filter((p) => p.status !== 'archived').length;
    const totalRoutines = (routines || []).filter((r) => r.status !== 'archived').length;
    const activeDefs = (exerciseDefinitions || []).filter((d) => !d.archivedAt).length;
    const archivedDefs = (exerciseDefinitions || []).length - activeDefs;
    const completedSessions = (Object.values(logs || {}) as SessionLog[]).filter((l) =>
      isCompletedSession(l)
    ).length;
    return `${totalPrograms} Programs · ${totalRoutines} Routines · ${activeDefs} Exercises${archivedDefs > 0 ? ` (+${archivedDefs} archived)` : ''} · ${completedSessions} Sessions`;
  }, [programs, routines, exerciseDefinitions, logs]);

  const checkpointHistory = useMemo(
    () => getAutoBackups(),
    [autoBackupsTick, getAutoBackups, isBackupsLoading]
  );

  const downloadTextFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExport = async () => {
    if (loadingAction) return;
    setLoadingAction('export');
    try {
      const backupStr = exportBackup();
      const dateStr = new Date().toISOString().split('T')[0];
      downloadTextFile(backupStr, `gainlog_backup_${dateStr}.json`, 'application/json');
      haptics.success();
      setBannerMessage({ type: 'success', text: 'Backup File downloaded successfully.' });
      scheduleTimer(() => setBannerMessage(null), 4000);
    } catch (e: unknown) {
      haptics.warning();
      setBannerMessage({
        type: 'destructive',
        text: 'Failed to export backup: ' + (e instanceof Error ? e.message : String(e)),
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleExportCsv = async () => {
    if (loadingAction) return;
    setLoadingAction('csv');
    try {
      const csv = exportHistoryCsv();
      const dateStr = new Date().toISOString().split('T')[0];
      downloadTextFile(csv, `gainlog_history_${dateStr}.csv`, 'text/csv;charset=utf-8');
      haptics.success();
      setBannerMessage({ type: 'success', text: 'Training history CSV downloaded.' });
      scheduleTimer(() => setBannerMessage(null), 4000);
    } catch (e: unknown) {
      haptics.warning();
      setBannerMessage({
        type: 'destructive',
        text: 'Failed to export CSV: ' + (e instanceof Error ? e.message : String(e)),
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleCopyClipboard = async () => {
    if (loadingAction) return;
    setLoadingAction('copy');
    try {
      const backupStr = exportBackup();
      await navigator.clipboard.writeText(backupStr);
      haptics.success();
      setCopied(true);
      scheduleTimer(() => setCopied(false), 2000);
    } catch {
      haptics.warning();
      setBannerMessage({
        type: 'warning',
        text: 'Failed to copy JSON. Try downloading the backup file instead.',
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const stageImportPreview = (rawJson: string, sourceLabel: string) => {
    const preview = validateBackupImport(rawJson, { importUnitSystem });
    if (!preview.success || !preview.summary) {
      haptics.warning();
      setPendingImport(null);
      setBannerMessage({
        type: 'destructive',
        text: preview.message || 'Invalid backup JSON file.',
      });
      return;
    }
    haptics.selection();
    setBannerMessage(null);
    setPendingImport({
      sourceLabel,
      rawJson,
      importUnitSystem,
      preview,
    });
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const MAX_SIZE = 5 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      haptics.warning();
      setBannerMessage({
        type: 'destructive',
        text: 'Selected file is too large. Backup files must be under 5MB.',
      });
      event.target.value = '';
      return;
    }

    setLoadingAction('upload');
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const content = e.target?.result as string;
        if (!content) return;
        stageImportPreview(content, file.name);
      } catch {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: 'Failed to read backup file.' });
      } finally {
        setLoadingAction(null);
      }
    };
    reader.onerror = () => {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: 'Error reading backup file.' });
      setLoadingAction(null);
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const handlePreviewPaste = () => {
    if (!pastedJson.trim() || loadingAction) return;
    stageImportPreview(pastedJson, 'Pasted JSON');
  };

  const handleConfirmPendingImport = async () => {
    if (!pendingImport || loadingAction) return;
    setLoadingAction('confirm_import');
    try {
      const res = await importBackup(pendingImport.rawJson, {
        importUnitSystem: pendingImport.importUnitSystem,
      });
      if (res.success) {
        haptics.success();
        setBannerMessage({ type: 'success', text: res.message });
        setPendingImport(null);
        setPastedJson('');
        setShowPasteBox(false);
        setAutoBackupsTick((prev) => prev + 1);
        scheduleTimer(() => setBannerMessage(null), 5000);
      } else {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: res.message });
      }
    } catch {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: 'Failed to import backup.' });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleCreateRestorePoint = async () => {
    if (loadingAction) return;
    setLoadingAction('savepoint');
    try {
      const res = await createManualBackup();
      if (res.success) {
        haptics.success();
        setBannerMessage({ type: 'success', text: res.message });
        setAutoBackupsTick((prev) => prev + 1);
        scheduleTimer(() => setBannerMessage(null), 4000);
      } else {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: res.message });
      }
    } catch {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: 'Failed to create savepoint.' });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleRestoreCheckpoint = async (timestamp: string, desc: string) => {
    if (loadingAction || restoringTimestamp) return;
    haptics.warning();
    const confirmRestore = await confirm({
      title: 'Restore Savepoint',
      message: `Are you sure you want to revert your routines and logs to:\n"${desc}"?\n\nThis will overwrite your active state parameters.`,
      isDanger: true,
    });
    if (!confirmRestore) return;

    setRestoringTimestamp(timestamp);
    try {
      const res = await restoreAutoBackup(timestamp);
      if (res.success) {
        haptics.success();
        setBannerMessage({ type: 'success', text: res.message });
        setAutoBackupsTick((prev) => prev + 1);
        scheduleTimer(() => setBannerMessage(null), 5000);
      } else {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: res.message });
      }
    } catch {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: 'Failed to restore savepoint snapshot.' });
    } finally {
      setRestoringTimestamp(null);
    }
  };

  const handleResetProgramsAndRoutines = async () => {
    if (loadingAction) return;
    haptics.warning();
    const proceed = await confirm({
      title: 'Reset Default Programs & Routines',
      message:
        'Restore default programs and routine templates? A savepoint will be created first, and your session logs and custom Exercise Library definitions will be preserved.',
      isDanger: true,
    });
    if (!proceed) return;

    setLoadingAction('reset_programs');
    try {
      await resetDefaultProgramsAndRoutines();
      setAutoBackupsTick((prev) => prev + 1);
      haptics.success();
      setBannerMessage({
        type: 'success',
        text: 'Default programs and routines restored (session logs and exercise library preserved).',
      });
      scheduleTimer(() => setBannerMessage(null), 4500);
    } catch {
      haptics.warning();
      setBannerMessage({
        type: 'destructive',
        text: 'Failed to reset default programs and routines.',
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handlePurgeLogs = async () => {
    if (loadingAction) return;
    haptics.warning();
    const proceed = await confirm({
      title: 'Delete All Training History',
      message:
        'Are you absolutely positive you want to completely delete all training session logs? Programs, routines, and exercise definitions remain intact.',
      isDanger: true,
    });
    if (!proceed) return;

    setLoadingAction('purge_logs');
    try {
      await resetLogs();
      haptics.success();
      setBannerMessage({ type: 'success', text: 'All session histories have been deleted.' });
      scheduleTimer(() => setBannerMessage(null), 4000);
    } catch {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: 'Failed to delete training history.' });
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <Section
      eyebrow="Storage & Backups"
      eyebrowColor="zinc"
      title="Data & Maintenance"
      description="Export JSON/CSV archives, validate imports safely, manage savepoints, or perform targeted resets."
      padding="section"
    >
      <Stack spacing="lg">
        {/* 1. DATA HEALTH READOUT */}
        <div
          className={cn(
            'p-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-2',
            SURFACE.recessed,
            BORDER.subtle,
            RADIUS.button
          )}
        >
          <span className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400 flex items-center gap-1.5')}>
            <Activity size={12} className="text-emerald-500 shrink-0" />
            DATA HEALTH
          </span>
          <span className={cn(TYPOGRAPHY.label, 'text-zinc-300 font-mono tabular-nums break-words')}>
            {dataHealthInfo}
          </span>
        </div>

        {hasPendingCloudSync && (
          <Banner
            variant="warning"
            size="compact"
            title="Cloud restore reconciliation pending"
            description={
              pendingCloudSyncError ||
              'Your backup was restored locally, but cloud sync has not completed yet.'
            }
            action={
              <Button
                variant="secondary"
                size="sm"
                loading={loadingAction === 'retry_cloud_sync'}
                onClick={async () => {
                  setLoadingAction('retry_cloud_sync');
                  try {
                    const res = await retryPendingCloudSync();
                    setBannerMessage({
                      type: res.success ? 'success' : 'destructive',
                      text: res.message,
                    });
                  } finally {
                    setLoadingAction(null);
                  }
                }}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Retry Cloud Sync
              </Button>
            }
          />
        )}

        {databaseLifecycleState?.phase === 'storage_error' && (
          <Banner
            variant="destructive"
            size="compact"
            title="Local storage write failed"
            description={databaseLifecycleState.error}
            action={
              retryStorageCommit ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const res = retryStorageCommit();
                    setBannerMessage({
                      type: res.success ? 'success' : 'destructive',
                      text: res.success ? 'Local storage commit recovered.' : res.error || 'Retry failed.',
                    });
                  }}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                >
                  Retry Save
                </Button>
              ) : undefined
            }
          />
        )}

        {/* Operation Feedback Banner */}
        <AnimatePresence>
          {bannerMessage && (
            <motion.div
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={shouldReduceMotion ? { duration: 0 } : undefined}
            >
              <Banner
                variant={bannerMessage.type}
                title={bannerMessage.text}
                onDismiss={() => setBannerMessage(null)}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* 2. BACKUP & EXPORT GROUP */}
        <Grid cols={1} colsMd={2} gap="md">
          {/* Export */}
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
                onClick={handleExport}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0 flex-1')}
              >
                {loadingAction === 'export' ? 'Exporting...' : 'Download JSON'}
              </Button>

              <Button
                variant="outline"
                size="md"
                loading={loadingAction === 'csv'}
                icon={<FileSpreadsheet size={13} className="text-zinc-400" />}
                onClick={handleExportCsv}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0 flex-1')}
              >
                {loadingAction === 'csv' ? 'Exporting...' : 'Export CSV'}
              </Button>

              <Button
                variant="outline"
                size="md"
                loading={loadingAction === 'copy'}
                icon={copied ? <Check size={13} className="text-emerald-400" /> : <ClipboardCopy size={13} />}
                onClick={handleCopyClipboard}
                className={cn(
                  CONTROL_HEIGHT.touchTarget,
                  'sm:min-h-[40px] sm:h-10 sm:min-w-0 whitespace-nowrap shrink-0'
                )}
              >
                {copied ? 'Copied!' : 'Copy JSON'}
              </Button>
            </div>
          </div>

          {/* Import with Unit Declaration */}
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
                Backups are validated before replacing state. Choose the unit system of legacy backups so weights normalize accurately.
              </p>

              <div className="pt-1 space-y-1">
                <span className={cn(TYPOGRAPHY.micro, 'text-zinc-400 block')}>
                  Legacy Backup Weight Units
                </span>
                <SegmentedControl<UnitSystem>
                  size="sm"
                  value={importUnitSystem}
                  onChange={(unit) => {
                    setImportUnitSystem(unit);
                    if (pendingImport) {
                      const revalidated = validateBackupImport(pendingImport.rawJson, {
                        importUnitSystem: unit,
                      });
                      setPendingImport({
                        ...pendingImport,
                        importUnitSystem: unit,
                        preview: revalidated,
                      });
                    }
                  }}
                  accent="zinc"
                  options={[
                    { value: 'metric', label: 'Metric (kg)' },
                    { value: 'imperial', label: 'Imperial (lbs)' },
                  ]}
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 w-full">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                onChange={handleFileUpload}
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
                onClick={() => setShowPasteBox(!showPasteBox)}
                className={cn(
                  CONTROL_HEIGHT.touchTarget,
                  'sm:min-h-[40px] sm:h-10 sm:min-w-0 whitespace-nowrap shrink-0'
                )}
              >
                {showPasteBox ? 'Close' : 'Paste JSON'}
              </Button>
            </div>
          </div>
        </Grid>

        {/* Dynamic Paste Area */}
        <AnimatePresence>
          {showPasteBox && (
            <motion.div
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
              transition={shouldReduceMotion ? { duration: 0 } : undefined}
              className={cn('p-4 border space-y-3', SURFACE.recessed, BORDER.standard, RADIUS.card)}
            >
              <Textarea
                label="Raw Backup JSON Structure"
                value={pastedJson}
                onChange={(e) => setPastedJson(e.target.value)}
                placeholder='Paste your backup JSON string here... (e.g., {"schemaVersion": 3, ...})'
                rows={4}
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setPastedJson('')}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                >
                  Clear
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!pastedJson.trim()}
                  onClick={handlePreviewPaste}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                >
                  Preview Import
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Dry-Run Import Validation Preview Card */}
        {pendingImport && pendingImport.preview.summary && (
          <Card variant="featured" padding="standard" className="space-y-3" data-testid="import-preview-card">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="space-y-0.5">
                <span className={cn(TYPOGRAPHY.eyebrow, 'text-orange-400 block')}>
                  Import Preview · {pendingImport.sourceLabel}
                </span>
                <h4 className="font-bold text-white text-sm">
                  Schema v{pendingImport.preview.summary.sourceSchemaVersion} Backup Ready ({pendingImport.importUnitSystem})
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
                onClick={() => setPendingImport(null)}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={loadingAction === 'confirm_import'}
                onClick={handleConfirmPendingImport}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Confirm Import
              </Button>
            </div>
          </Card>
        )}

        {/* 3. RESTORE POINTS GROUP */}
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
              onClick={handleCreateRestorePoint}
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
              'max-h-56 overflow-y-auto custom-scrollbar border overflow-hidden',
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
                        onClick={() => handleRestoreCheckpoint(b.timestamp, b.desc)}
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

        {/* 4. TARGETED DANGER ZONE GROUP */}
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
              onClick={handleResetProgramsAndRoutines}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0')}
            >
              {loadingAction === 'reset_programs' ? 'Resetting...' : 'Reset Default Programs & Routines'}
            </Button>

            <Button
              variant="destructive"
              size="md"
              loading={loadingAction === 'purge_logs'}
              icon={<Trash2 size={14} />}
              onClick={handlePurgeLogs}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0')}
            >
              {loadingAction === 'purge_logs' ? 'Deleting...' : 'Delete Training History'}
            </Button>
          </div>
        </div>
      </Stack>
    </Section>
  );
};
