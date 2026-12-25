import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  LayoutList,
  Repeat,
  Settings,
  Shield,
} from 'lucide-react';
import { useFitness } from '../context/FitnessContext';
import { WEEKDAY_SHORT_NAMES } from '../utils/programSchedule';
import { ProgramIdentityCard } from './manage/ProgramIdentityCard';
import { PreferencesSection } from './manage/PreferencesSection';
import { AccountSection } from './manage/AccountSection';
import { DataMaintenanceSection } from './manage/DataMaintenanceSection';
import { PrivacyPolicyModal } from './manage/PrivacyPolicyModal';
import { ProgramEditor, ProgramEditorArea } from './manage/ProgramEditor';
import {
  Banner,
  Button,
  Card,
  SectionHeader,
  Stack,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  MOTION_CONFIG,
  CONTROL_HEIGHT,
  EDITOR_HEADER,
  FOCUS,
  INTERACTIVE,
  TRANSITION,
} from './ui';
import { cn, resolveReducedMotion } from '../lib/utils';

type ManageScreen = 'overview' | ProgramEditorArea | 'preferences_data';

export const ManageView: React.FC = () => {
  const {
    programs,
    activeProgram,
    routines,
    exerciseDefinitions,
    appState,
    migrationWarnings,
    dismissMigrationWarnings,
    hasPendingCloudSync,
    pendingCloudSyncError,
    retryPendingCloudSync,
    databaseLifecycleState,
    retryStorageCommit,
  } = useFitness();

  const [activeScreen, setActiveScreen] = useState<ManageScreen>('overview');
  const [showPrivacyPolicy, setShowPrivacyPolicy] = useState(false);
  const [isRetryingSync, setIsRetryingSync] = useState(false);
  const shouldReduceMotion = resolveReducedMotion(useReducedMotion());

  const activeRoutinesCount = useMemo(
    () => (routines || []).filter((r) => r.status !== 'archived').length,
    [routines]
  );
  const activeDefsCount = useMemo(
    () => (exerciseDefinitions || []).filter((d) => !d.archivedAt).length,
    [exerciseDefinitions]
  );
  const activeProgramsCount = useMemo(
    () => (programs || []).filter((p) => p.status !== 'archived').length,
    [programs]
  );

  const scheduleSummary = useMemo(() => {
    if (!activeProgram) return 'No active schedule selected';
    if (activeProgram.schedule.mode === 'rotation') {
      return `${activeProgram.schedule.cycleLength}-day rotation`;
    }
    const activeDays = activeProgram.schedule.days
      .filter((d) => d.kind === 'routine' && d.routineId)
      .map((d) => WEEKDAY_SHORT_NAMES[d.weekday]);
    return activeDays.length > 0 ? `Weekly (${activeDays.join(', ')})` : 'Weekly schedule';
  }, [activeProgram]);

  const unitLabel = appState?.preferences?.unitSystem === 'imperial' ? 'Imperial (lbs)' : 'Metric (kg)';

  return (
    <AnimatePresence mode="wait" initial={false}>
      {activeScreen === 'setup' || activeScreen === 'routines' || activeScreen === 'exercises' ? (
        <motion.div
          key={`program-editor-${activeScreen}`}
          initial={shouldReduceMotion ? false : MOTION_CONFIG.viewEntrance.initial}
          animate={MOTION_CONFIG.viewEntrance.animate}
          exit={shouldReduceMotion ? undefined : MOTION_CONFIG.viewEntrance.exit}
          transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.viewEntrance.transition}
          className="pt-4 pb-12"
        >
          <ProgramEditor
            initialArea={activeScreen}
            onBackToManage={() => setActiveScreen('overview')}
          />
        </motion.div>
      ) : activeScreen === 'preferences_data' ? (
        <motion.div
          key="manage-preferences-data"
          initial={shouldReduceMotion ? false : MOTION_CONFIG.viewEntrance.initial}
          animate={MOTION_CONFIG.viewEntrance.animate}
          exit={shouldReduceMotion ? undefined : MOTION_CONFIG.viewEntrance.exit}
          transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.viewEntrance.transition}
          className="pt-4 pb-12"
        >
          <Stack spacing="lg">
            <div className={cn(EDITOR_HEADER.container, BORDER.standard)}>
              <div className="flex items-center gap-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setActiveScreen('overview')}
                  icon={<ChevronLeft size={16} />}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                >
                  Back to Manage
                </Button>
                <div className={EDITOR_HEADER.divider} />
                <span className={cn(TYPOGRAPHY.label, 'text-zinc-400 font-bold')}>
                  Preferences & Data
                </span>
              </div>
            </div>

            <PreferencesSection />
            <AccountSection />
            <DataMaintenanceSection />
          </Stack>
        </motion.div>
      ) : (
        <motion.div
          key="manage-main"
          initial={shouldReduceMotion ? false : MOTION_CONFIG.viewEntrance.initial}
          animate={MOTION_CONFIG.viewEntrance.animate}
          exit={shouldReduceMotion ? undefined : MOTION_CONFIG.viewEntrance.exit}
          transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.viewEntrance.transition}
        >
          <Stack spacing="xl" className="pt-4 pb-12">
            <SectionHeader
              eyebrow="System & Training"
              eyebrowColor="zinc"
              title="Manage"
              size="page"
            />

            {/* Urgent System & Migration Notices */}
            {migrationWarnings && migrationWarnings.length > 0 && (
              <Banner
                variant="warning"
                size="compact"
                title="Data migration notice"
                description={migrationWarnings.slice(0, 3).join(' · ')}
                onDismiss={dismissMigrationWarnings}
              />
            )}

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
                    loading={isRetryingSync}
                    onClick={async () => {
                      setIsRetryingSync(true);
                      try {
                        await retryPendingCloudSync();
                      } finally {
                        setIsRetryingSync(false);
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
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => retryStorageCommit()}
                    className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                  >
                    Retry Save
                  </Button>
                }
              />
            )}

            {/* 1. Active Program Summary Card */}
            <ProgramIdentityCard
              activeProgram={activeProgram}
              routines={routines}
              onEditProgram={() => setActiveScreen('setup')}
            />

            {/* 2. Concise 4-Area Manage Directory */}
            <div className="space-y-3" data-testid="manage-areas-directory">
              <span className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400 block')}>
                Configuration Areas
              </span>

              <Card variant="standard" padding="none" className={cn('divide-y overflow-hidden', BORDER.subtle)}>
                {[
                  {
                    id: 'setup' as const,
                    title: 'Training Setup',
                    subtitle: `${activeProgramsCount} ${activeProgramsCount === 1 ? 'program' : 'programs'} · ${scheduleSummary}`,
                    icon: <Repeat size={18} className="text-orange-400 shrink-0" />,
                  },
                  {
                    id: 'routines' as const,
                    title: 'Routines',
                    subtitle: `${activeRoutinesCount} reusable workout ${activeRoutinesCount === 1 ? 'template' : 'templates'}`,
                    icon: <LayoutList size={18} className="text-zinc-300 shrink-0" />,
                  },
                  {
                    id: 'exercises' as const,
                    title: 'Exercise Library',
                    subtitle: `${activeDefsCount} active exercise ${activeDefsCount === 1 ? 'definition' : 'definitions'}`,
                    icon: <Dumbbell size={18} className="text-zinc-300 shrink-0" />,
                  },
                  {
                    id: 'preferences_data' as const,
                    title: 'Preferences & Data',
                    subtitle: `${unitLabel} · Cloud Sync · Backups & CSV`,
                    icon: <Settings size={18} className="text-zinc-300 shrink-0" />,
                  },
                ].map((area) => (
                  <button
                    key={area.id}
                    type="button"
                    data-testid={`manage-area-${area.id}`}
                    onClick={() => setActiveScreen(area.id)}
                    className={cn(
                      'w-full p-4 flex items-center justify-between gap-3 text-left cursor-pointer',
                      CONTROL_HEIGHT.touchTarget,
                      TRANSITION.interactive,
                      INTERACTIVE.hover,
                      FOCUS.visible
                    )}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={cn(
                          'w-10 h-10 flex items-center justify-center border shrink-0',
                          SURFACE.recessed,
                          BORDER.standard,
                          RADIUS.button
                        )}
                      >
                        {area.icon}
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-bold text-white text-sm">{area.title}</div>
                        <div className={cn(TYPOGRAPHY.bodySecondary, 'break-words')}>
                          {area.subtitle}
                        </div>
                      </div>
                    </div>

                    <ChevronRight size={18} className="text-zinc-500 shrink-0" />
                  </button>
                ))}
              </Card>
            </div>

            {/* 3. Legal & Privacy Footer */}
            <div className="pt-4 border-t border-zinc-900 flex flex-col sm:flex-row items-center justify-between gap-3 text-zinc-500">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowPrivacyPolicy(true)}
                  icon={<Shield size={14} className="text-emerald-400" />}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 text-zinc-400 hover:text-white')}
                >
                  Privacy Policy & Data Safety
                </Button>
              </div>
              <div className={cn(TYPOGRAPHY.micro, 'text-zinc-400')}>
                GAINLOG Protocol v3.0 · Build 3
              </div>
            </div>

            <PrivacyPolicyModal
              isOpen={showPrivacyPolicy}
              onClose={() => setShowPrivacyPolicy(false)}
            />
          </Stack>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
