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
  AlertTriangle
} from 'lucide-react';
import { useFitness } from '../../context/FitnessContext';
import { useConfirm } from '../../context/ConfirmContext';
import { SessionLog } from '../../types/fitness';
import { INITIAL_WORKOUTS } from '../../types/initialData';
import { isCompletedSession } from '../../utils/fitnessCalculations';
import { haptics } from '../../utils/haptics';
import {
  Section,
  Button,
  Banner,
  Badge,
  Textarea,
  Stack,
  Grid,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  CONTROL_HEIGHT
} from '../ui';
import { cn } from '../../lib/utils';

interface BannerMessage {
  type: 'success' | 'destructive' | 'warning' | 'info';
  text: string;
}

export const DataMaintenanceSection: React.FC = () => {
  const {
    workouts,
    setWorkouts,
    logs,
    exerciseDefinitions,
    resetLogs,
    exportBackup,
    importBackup,
    getAutoBackups,
    restoreAutoBackup,
    createManualBackup,
    retryPendingCloudSync,
    hasPendingCloudSync,
    pendingCloudSyncError,
    databaseLifecycleState,
    retryStorageCommit,
    isBackupsLoading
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
  const [copied, setCopied] = useState(false);
  const [autoBackupsTick, setAutoBackupsTick] = useState(0);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(id => clearTimeout(id));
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

  // Compute authoritative data-health metric string
  const dataHealthInfo = useMemo(() => {
    const totalWorkouts = workouts.length;
    const totalExercises = (exerciseDefinitions || []).length;
    const completedSessions = (Object.values(logs || {}) as SessionLog[]).filter(l => isCompletedSession(l)).length;
    return `${totalWorkouts} Workouts · ${totalExercises} Exercises · ${completedSessions} Completed Sessions`;
  }, [workouts, exerciseDefinitions, logs]);

  const checkpointHistory = useMemo(() => getAutoBackups(), [autoBackupsTick, getAutoBackups, isBackupsLoading]);

  const handleExport = async () => {
    if (loadingAction) return;
    setLoadingAction('export');
    try {
      const backupStr = exportBackup();
      const blob = new Blob([backupStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().split('T')[0];
      a.href = url;
      a.download = `gainlog_backup_${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      haptics.success();
      setBannerMessage({ type: 'success', text: "Backup File downloaded successfully." });
      scheduleTimer(() => setBannerMessage(null), 4000);
    } catch (e: any) {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: "Failed to export backup: " + (e?.message || e) });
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
      setBannerMessage({ type: 'warning', text: "Failed to copy JSON. Try downloading the backup file instead." });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const MAX_SIZE = 5 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: "Selected file is too large. Backup files must be under 5MB." });
      event.target.value = '';
      return;
    }

    setLoadingAction('upload');
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const content = e.target?.result as string;
        if (!content) return;

        const res = await importBackup(content);
        if (res.success) {
          haptics.success();
          setBannerMessage({ type: 'success', text: res.message });
          setAutoBackupsTick(prev => prev + 1);
          scheduleTimer(() => setBannerMessage(null), 5000);
        } else {
          haptics.warning();
          setBannerMessage({ type: 'destructive', text: res.message });
        }
      } catch {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: "Failed to import backup file." });
      } finally {
        setLoadingAction(null);
      }
    };
    reader.onerror = () => {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: "Error reading backup file." });
      setLoadingAction(null);
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const handlePasteRestore = async () => {
    if (!pastedJson.trim() || loadingAction) return;
    setLoadingAction('paste');
    try {
      const res = await importBackup(pastedJson);
      if (res.success) {
        haptics.success();
        setBannerMessage({ type: 'success', text: res.message });
        setPastedJson('');
        setShowPasteBox(false);
        setAutoBackupsTick(prev => prev + 1);
        scheduleTimer(() => setBannerMessage(null), 5000);
      } else {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: res.message });
      }
    } catch {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: "Failed to process JSON backup." });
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
        setAutoBackupsTick(prev => prev + 1);
        scheduleTimer(() => setBannerMessage(null), 4000);
      } else {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: res.message });
      }
    } catch {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: "Failed to create savepoint." });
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
      isDanger: true
    });
    if (!confirmRestore) return;

    setRestoringTimestamp(timestamp);
    try {
      const res = await restoreAutoBackup(timestamp);
      if (res.success) {
        haptics.success();
        setBannerMessage({ type: 'success', text: res.message });
        setAutoBackupsTick(prev => prev + 1);
        scheduleTimer(() => setBannerMessage(null), 5000);
      } else {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: res.message });
      }
    } catch {
      haptics.warning();
      setBannerMessage({ type: 'destructive', text: "Failed to restore savepoint snapshot." });
    } finally {
      setRestoringTimestamp(null);
    }
  };

  const handleResetWorkouts = async () => {
    if (loadingAction) return;
    haptics.warning();
    const proceed = await confirm({
      title: 'Reset Training Routines',
      message: 'Overwrite all training routines with default factory structures? This will keep history but replace routines.',
      isDanger: true
    });
    if (proceed) {
      setLoadingAction('reset_workouts');
      try {
        await setWorkouts(INITIAL_WORKOUTS);
        haptics.success();
        setBannerMessage({ type: 'success', text: "Training routines reset to factory defaults." });
        scheduleTimer(() => setBannerMessage(null), 4000);
      } catch {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: "Failed to reset routines." });
      } finally {
        setLoadingAction(null);
      }
    }
  };

  const handlePurgeLogs = async () => {
    if (loadingAction) return;
    haptics.warning();
    const proceed = await confirm({
      title: 'Delete All Training History',
      message: 'Are you absolutely positive you want to completely delete all training calendars and histories? This cannot be undone.',
      isDanger: true
    });
    if (proceed) {
      setLoadingAction('purge_logs');
      try {
        await resetLogs();
        haptics.success();
        setBannerMessage({ type: 'success', text: "All session histories have been deleted." });
        scheduleTimer(() => setBannerMessage(null), 4000);
      } catch {
        haptics.warning();
        setBannerMessage({ type: 'destructive', text: "Failed to delete training history." });
      } finally {
        setLoadingAction(null);
      }
    }
  };

  return (
    <Section
      eyebrow="Storage & Backups"
      eyebrowColor="zinc"
      title="Data & Maintenance"
      description="Manage database backups, import/export archives, restore checkpoints, and clear storage."
      padding="section"
    >
      <Stack spacing="lg">
        {/* 1. DATA HEALTH READOUT */}
        <div className={cn("p-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
          <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 flex items-center gap-1.5")}>
            <Activity size={12} className="text-emerald-500 shrink-0" />
            DATA HEALTH
          </span>
          <span className={cn(TYPOGRAPHY.label, "text-zinc-300 font-mono tabular-nums")}>
            {dataHealthInfo}
          </span>
        </div>

        {hasPendingCloudSync && (
          <Banner
            variant="warning"
            size="compact"
            title="Cloud restore reconciliation pending"
            description={pendingCloudSyncError || "Your backup was restored locally, but cloud sync has not completed yet."}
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
                      text: res.message
                    });
                  } finally {
                    setLoadingAction(null);
                  }
                }}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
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
                      text: res.success ? 'Local storage commit recovered.' : (res.error || 'Retry failed.')
                    });
                  }}
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                >
                  Retry Save
                </Button>
              ) : undefined
            }
          />
        )}

        {/* Restore / Operation Message Banner */}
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

        {/* 2. BACKUP & RESTORE GROUP */}
        <Grid cols={1} colsMd={2} gap="md">
          {/* Action 1: Export Backup */}
          <div className={cn("p-4 border flex flex-col justify-between items-start gap-4", SURFACE.subtle, BORDER.subtle, RADIUS.card)}>
            <div className="space-y-1">
              <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>Export</span>
              <h4 className={cn(TYPOGRAPHY.label, "text-zinc-200")}>Data Backup File</h4>
              <p className={TYPOGRAPHY.bodySecondary}>
                Compile all training routines, session history, set logs, and body weight logs into a downloadable JSON file.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 w-full">
              <Button
                variant="outline"
                size="md"
                fullWidth
                loading={loadingAction === 'export'}
                icon={<Download size={13} className="text-zinc-400" />}
                onClick={handleExport}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:h-10 sm:min-w-0")}
              >
                {loadingAction === 'export' ? 'Exporting...' : 'Download JSON'}
              </Button>

              <Button
                variant="outline"
                size="md"
                loading={loadingAction === 'copy'}
                icon={copied ? <Check size={13} className="text-emerald-400" /> : <ClipboardCopy size={13} />}
                onClick={handleCopyClipboard}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:h-10 sm:min-w-0 whitespace-nowrap shrink-0")}
              >
                {copied ? "Copied!" : "Copy JSON"}
              </Button>
            </div>
          </div>

          {/* Action 2: Import / Restore from Backup */}
          <div className={cn("p-4 border flex flex-col justify-between items-start gap-4", SURFACE.subtle, BORDER.subtle, RADIUS.card)}>
            <div className="space-y-1 w-full">
              <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>Import</span>
              <h4 className={cn(TYPOGRAPHY.label, "text-zinc-200")}>Restore from Backup</h4>
              <p className={TYPOGRAPHY.bodySecondary}>
                Import saved routines and historical session logs by uploading a JSON backup file or pasting raw JSON text.
              </p>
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
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:h-10 sm:min-w-0")}
              >
                {loadingAction === 'upload' ? 'Uploading...' : 'Upload File'}
              </Button>

              <Button
                variant="outline"
                size="md"
                onClick={() => setShowPasteBox(!showPasteBox)}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:h-10 sm:min-w-0 whitespace-nowrap shrink-0")}
              >
                {showPasteBox ? "Close" : "Paste JSON"}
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
              className={cn("p-4 border space-y-3", SURFACE.recessed, BORDER.standard, RADIUS.card)}
            >
              <Textarea
                label="Raw Backup JSON Structure"
                value={pastedJson}
                onChange={(e) => setPastedJson(e.target.value)}
                placeholder='Paste your backup JSON string here... (e.g., {"version": 1, ...})'
                rows={4}
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setPastedJson('')}
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                >
                  Clear
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={loadingAction === 'paste'}
                  disabled={!pastedJson.trim() || loadingAction === 'paste'}
                  onClick={handlePasteRestore}
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                >
                  {loadingAction === 'paste' ? 'Restoring...' : 'Restore from JSON'}
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 3. RESTORE POINTS GROUP */}
        <div className={cn("pt-5 border-t space-y-3", BORDER.subtle)}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <History size={14} className="text-zinc-400 shrink-0" />
                <h4 className={cn(TYPOGRAPHY.label, "text-zinc-200 font-bold")}>
                  Restore Points
                </h4>
                <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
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
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 shrink-0 self-start sm:self-auto")}
            >
              {loadingAction === 'savepoint' ? 'Saving...' : 'Create Savepoint'}
            </Button>
          </div>

          <div className={cn("max-h-56 overflow-y-auto custom-scrollbar border overflow-hidden", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
            {checkpointHistory.length === 0 ? (
              <div className={cn("p-4 text-center text-zinc-400", TYPOGRAPHY.bodySecondary)}>
                No restore points available.
              </div>
            ) : (
              <div className={cn("divide-y", BORDER.subtle)}>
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
                          <span className={cn(TYPOGRAPHY.caption, "text-zinc-200 font-bold break-words")}>{b.desc}</span>
                        </div>
                        <div className={cn(TYPOGRAPHY.micro, "text-zinc-400 tabular-nums")}>
                          {new Date(b.timestamp).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                            second: '2-digit'
                          })}
                        </div>
                      </div>

                      <Button
                        variant="outline"
                        size="sm"
                        loading={isRestoringThis}
                        disabled={Boolean(restoringTimestamp && !isRestoringThis)}
                        onClick={() => handleRestoreCheckpoint(b.timestamp, b.desc)}
                        className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 shrink-0")}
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

        {/* 4. DANGER ZONE GROUP */}
        <div className={cn("p-4 border border-red-500/25 bg-red-500/[0.03] space-y-3", RADIUS.card)}>
          <div className="space-y-1">
            <h4 className={cn(TYPOGRAPHY.eyebrow, "text-red-400 font-bold flex items-center gap-1.5")}>
              <AlertTriangle size={12} className="text-red-400 shrink-0" />
              Danger Zone
            </h4>
            <p className={TYPOGRAPHY.bodySecondary}>
              Reset your workout catalog back to factory defaults or permanently delete all recorded session history.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <Button
              variant="outline"
              size="md"
              loading={loadingAction === 'reset_workouts'}
              icon={<RotateCcw size={14} />}
              onClick={handleResetWorkouts}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:h-10 sm:min-w-0")}
            >
              {loadingAction === 'reset_workouts' ? 'Resetting...' : 'Reset Default Routines'}
            </Button>

            <Button
              variant="destructive"
              size="md"
              loading={loadingAction === 'purge_logs'}
              icon={<Trash2 size={14} />}
              onClick={handlePurgeLogs}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:h-10 sm:min-w-0")}
            >
              {loadingAction === 'purge_logs' ? 'Deleting...' : 'Delete Training History'}
            </Button>
          </div>
        </div>
      </Stack>
    </Section>
  );
};

