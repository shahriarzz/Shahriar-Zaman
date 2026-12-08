import React from 'react';
import { X, Shield, Lock, Trash2, Database, Sparkles, CheckCircle2 } from 'lucide-react';
import { Card, Button, Dialog, DialogHeader, DialogBody, DialogFooter, TYPOGRAPHY, BORDER, SURFACE } from '../ui';
import { FOCUS, CONTROL_HEIGHT } from '../../styles/tokens';
import { cn } from '../../lib/utils';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({ isOpen, onClose }) => {
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      size="2xl"
      ariaLabel="Privacy Policy & Data Safety"
      className="max-h-[85vh] flex flex-col p-0 overflow-hidden"
    >
      {/* Header */}
      <DialogHeader
        className={cn("px-6 py-4 border-b items-center shrink-0", BORDER.standard, SURFACE.subtle)}
        icon={<Shield size={18} className="text-emerald-400" />}
        title="Privacy Policy & Data Safety"
        eyebrow="Effective: October 2026 · GAINLOG Protocol"
        action={
          <Button variant="ghost" size="icon" onClick={onClose} icon={<X size={16} />} aria-label="Close dialog" />
        }
      />

      {/* Scrollable Content */}
      <DialogBody
        tabIndex={0}
        role="region"
        aria-label="Privacy policy content"
        className={cn(
          "overflow-y-auto custom-scrollbar p-6 my-0 space-y-6 text-zinc-300 text-sm leading-relaxed",
          FOCUS.visible
        )}
      >
        {/* Summary Banner */}
        <Card variant="standard" surface="elevated" padding="compact" className="border-emerald-500/30 bg-emerald-500/[0.04]">
          <div className="flex items-start gap-3">
            <CheckCircle2 size={18} className="text-emerald-400 mt-0.5 shrink-0" />
            <div className="space-y-1">
              <p className={cn(TYPOGRAPHY.cardTitle, "text-white")}>Offline-First & User-Owned Privacy</p>
              <p className={TYPOGRAPHY.bodySecondary}>
                GAINLOG is architected as an offline-first fitness protocol tracker. Your personal workout data is stored locally on your device and only synced to your private cloud storage when you explicitly authenticate with Google.
              </p>
            </div>
          </div>
        </Card>

        {/* Section 1: Data We Collect */}
        <section className="space-y-2">
          <h4 className={cn(TYPOGRAPHY.cardTitle, "text-white flex items-center gap-2")}>
            <Database size={15} className="text-emerald-400" />
            1. Data Collected & Processed
          </h4>
          <p className={TYPOGRAPHY.bodySecondary}>
            GAINLOG collects only the fitness and account data necessary to provide training logs, cycle progression, and athletic analytics:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-zinc-400 text-xs">
            <li><strong className="text-zinc-200">Account Credentials:</strong> Google account email, name, and profile identifier when opting into Cloud Sync.</li>
            <li><strong className="text-zinc-200">Training & Workout Logs:</strong> Exercise names, completed sets, reps, load weight, session timestamps, and completion statuses.</li>
            <li><strong className="text-zinc-200">Bodyweight & Composition:</strong> User-logged bodyweight entries and timestamps for progress trend visualization.</li>
            <li><strong className="text-zinc-200">Calculated Metrics:</strong> Estimated 1RM (Epley formula), workout volume, cycle progression days, and calculated performance scores.</li>
          </ul>
        </section>

        {/* Section 2: AI Coaching & Gemini Processing */}
        <section className="space-y-2">
          <h4 className={cn(TYPOGRAPHY.cardTitle, "text-white flex items-center gap-2")}>
            <Sparkles size={15} className="text-emerald-400" />
            2. AI Coaching (Gemini API)
          </h4>
          <p className={TYPOGRAPHY.bodySecondary}>
            When you request AI Coaching for an exercise, movement parameters (exercise name, target rep range, and recent set history) are processed by Google Gemini to generate progressive overload suggestions. No account credentials or personal identifying details are transmitted with coaching requests, and data is processed according to Google API Terms of Service.
          </p>
        </section>

        {/* Section 3: Cloud Storage & Security */}
        <section className="space-y-2">
          <h4 className={cn(TYPOGRAPHY.cardTitle, "text-white flex items-center gap-2")}>
            <Lock size={15} className="text-emerald-400" />
            3. Storage, Encryption & Security
          </h4>
          <p className={TYPOGRAPHY.bodySecondary}>
            Cloud synchronization is powered by Google Firebase Firestore. Data is encrypted in transit using industry-standard Transport Layer Security (HTTPS/TLS) and encrypted at rest by Google Cloud infrastructure. Database security rules enforce user-level authorization so each user can only read and write their own data. We never sell, rent, or monetize user training logs.
          </p>
        </section>

        {/* Section 4: User Rights & Data Deletion */}
        <section className="space-y-2">
          <h4 className={cn(TYPOGRAPHY.cardTitle, "text-white flex items-center gap-2")}>
            <Trash2 size={15} className="text-emerald-400" />
            4. Data Ownership & Deletion Rights
          </h4>
          <p className={TYPOGRAPHY.bodySecondary}>
            You retain complete ownership over your data at all times:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-zinc-400 text-xs">
            <li><strong className="text-zinc-200">Data Export:</strong> Export your full dataset in JSON format at any time from the Manage tab.</li>
            <li><strong className="text-zinc-200">Local Reset:</strong> Purge all local offline cache without affecting cloud storage.</li>
            <li><strong className="text-zinc-200">Account & Cloud Data Deletion:</strong> Permanently delete your cloud records and workout logs directly within app settings.</li>
          </ul>
        </section>
      </DialogBody>

      {/* Footer */}
      <DialogFooter className={cn("px-6 py-3.5 mt-0 border-t shrink-0", BORDER.standard, SURFACE.subtle)}>
        <Button
          variant="primary"
          size="sm"
          onClick={onClose}
          className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0")}
        >
          Got It
        </Button>
      </DialogFooter>
    </Dialog>
  );
};
