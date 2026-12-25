import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { Activity } from 'lucide-react';
import { useFitness } from '../../context/FitnessContext';
import { useConfirm } from '../../context/ConfirmContext';
import { SessionLog, UnitSystem } from '../../types/fitness';
import { isCompletedSession } from '../../utils/fitnessCalculations';
import { haptics } from '../../utils/haptics';
import {
  Section,
  Button,
  Banner,
  Stack,
  Grid,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  CONTROL_HEIGHT,
  MOTION_CONFIG,
} from '../ui';
import { cn, resolveReducedMotion } from '../../lib/utils';
import { BackupExportSection } from './BackupExportSection';
import { BackupImportDrawer, BackupImportSection, PendingImportState } from './BackupImportSection';
import { RestorePointsSection } from './RestorePointsSection';
import { DataResetSection } from './DataResetSection';

interface BannerMessage {
  type: 'success' | 'destructive' | 'warning' | 'info';
  text: string;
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
  const shouldReduceMotion = resolveReducedMotion(useReducedMotion());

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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
        const raw = e.target?.result;
        const content = typeof raw === 'string' ? raw : '';
        if (!content.trim()) {
          haptics.warning();
          setPendingImport(null);
          setBannerMessage({
            type: 'destructive',
            text: 'Selected backup file is empty.',
          });
          return;
        }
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
              initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
              animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
              exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
              transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
              className="overflow-hidden"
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
          <BackupExportSection
            loadingAction={loadingAction}
            copied={copied}
            onExportJson={handleExport}
            onExportCsv={handleExportCsv}
            onCopyJson={handleCopyClipboard}
          />

          <BackupImportSection
            fileInputRef={fileInputRef}
            loadingAction={loadingAction}
            showPasteBox={showPasteBox}
            importUnitSystem={importUnitSystem}
            pendingImport={pendingImport}
            onChangeImportUnitSystem={(unit) => {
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
            onFileUpload={handleFileUpload}
            onTogglePasteBox={() => setShowPasteBox((prev) => !prev)}
          />
        </Grid>

        <BackupImportDrawer
          showPasteBox={showPasteBox}
          pastedJson={pastedJson}
          pendingImport={pendingImport}
          loadingAction={loadingAction}
          shouldReduceMotion={shouldReduceMotion}
          onChangePastedJson={setPastedJson}
          onPreviewPaste={handlePreviewPaste}
          onCancelPendingImport={() => setPendingImport(null)}
          onConfirmPendingImport={handleConfirmPendingImport}
        />

        {/* 3. RESTORE POINTS GROUP */}
        <RestorePointsSection
          checkpointHistory={checkpointHistory}
          loadingAction={loadingAction}
          restoringTimestamp={restoringTimestamp}
          onCreateSavepoint={handleCreateRestorePoint}
          onRestoreCheckpoint={handleRestoreCheckpoint}
        />

        {/* 4. TARGETED DANGER ZONE GROUP */}
        <DataResetSection
          loadingAction={loadingAction}
          onResetProgramsAndRoutines={handleResetProgramsAndRoutines}
          onPurgeLogs={handlePurgeLogs}
        />
      </Stack>
    </Section>
  );
};
