// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { format } from 'date-fns';
import {
  SEMANTIC_COLORS,
  SEMANTIC_PALETTE,
  CHART_THEME,
  RADIUS,
  SPACING,
  SURFACE,
  BORDER,
  SHADOW,
  CONTROL_HEIGHT,
  TYPOGRAPHY,
  DURATION,
  TRANSITION,
  MOTION_CONFIG,
  INTERACTIVE,
  FOCUS,
  GAP,
  STACK_SPACING,
  CANVAS_HEX,
  DOCUMENTED_SEMANTIC_TOKEN_ALLOWLIST,
  SemanticColorKey,
} from '../styles/tokens';
import { cn } from '../lib/utils';
import { WORKOUT_COLORS } from '../utils/fitnessHelpers';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Badge } from '../components/ui/Badge';
import { Card } from '../components/ui/Card';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { Dialog, DialogHeader } from '../components/ui/Dialog';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { AchievementCard } from '../components/ui/AchievementCard';
import { ListRow } from '../components/ui/ListRow';
import { Input } from '../components/ui/Input';
import { Textarea } from '../components/ui/Textarea';
import { Checkbox } from '../components/ui/Checkbox';
import { DropdownSelect } from '../components/ui/DropdownSelect';
import { Section } from '../components/ui/Section';
import { ToastContainer, showToast } from '../components/ui/Toast';
import { EmptyState } from '../components/ui/EmptyState';
import { Layout } from '../components/Layout';
import { Calendar } from '../components/Calendar';
import { SessionView, ExerciseCard } from '../components/SessionView';
import { HistoryView } from '../components/HistoryView';
import { WorkoutEditor } from '../components/manage/WorkoutEditor';
import { ExerciseEditor } from '../components/manage/ExerciseEditor';
import { PrivacyPolicyModal } from '../components/manage/PrivacyPolicyModal';
import { FitnessContext, FitnessContextType } from '../context/FitnessContext';
import { FitnessDerivedContext } from '../context/FitnessDerivedContext';
import { ConfirmContext } from '../context/ConfirmContext';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { getContrastRatioFromHex } from '../utils/colorContrast';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { SessionLog, Routine } from '../types/fitness';
import {
  makeTestAppState,
  makeTestExercise,
  makeTestRoutine,
  makeTestRoutineExercise,
  makeTestSessionLog,
} from './testFixtures';

/**
 * Design System Regression & Invariant Test Suite.
 * Enforces token consolidation, semantic-color alignment, shared primitive contracts,
 * and zero stale or deprecated token references.
 */
describe('Design System Consolidation & Token Contracts', () => {
  const rootDir = process.cwd();

  describe('1. Canonical Semantic Colors & Palette Consistency', () => {
    const canonicalColors: SemanticColorKey[] = ['orange', 'emerald', 'amber', 'red', 'indigo', 'zinc'];

    it('defines exactly the 6 canonical system colors', () => {
      const keys = Object.keys(SEMANTIC_COLORS).sort();
      expect(keys).toEqual([...canonicalColors].sort());
    });

    it('enforces canonical amber hex as #f59e0b (Tailwind amber-500)', () => {
      expect(SEMANTIC_COLORS.amber).toBe('#f59e0b');
      expect(SEMANTIC_PALETTE.amber.hex).toBe('#f59e0b');
      expect(SEMANTIC_PALETTE.amber.text).toBe('text-amber-500');
      expect(SEMANTIC_PALETTE.amber.bg).toBe('bg-amber-500');
    });

    it('ensures every semantic palette entry matches its corresponding hex and role', () => {
      canonicalColors.forEach((color) => {
        const palette = SEMANTIC_PALETTE[color];
        expect(palette).toBeDefined();
        expect(palette.hex).toBe(SEMANTIC_COLORS[color]);
        expect(palette.role).toBeTruthy();
        expect(palette.text).toBe(`text-${color}-500`);
        expect(palette.textLight).toBe(`text-${color}-400`);
      });
    });

    it('standardizes compound text shades to *-400 for high-contrast legibility', () => {
      canonicalColors.forEach((color) => {
        const palette = SEMANTIC_PALETTE[color];
        expect(palette.compound).toContain(`text-${color}-400`);
        expect(palette.compound).toContain(palette.bgSubtle);
      });
    });

    it('derives chart colors from canonical SEMANTIC_COLORS and SURFACE tokens', () => {
      expect(CHART_THEME.orange).toBe(SEMANTIC_COLORS.orange);
      expect(CHART_THEME.emerald).toBe(SEMANTIC_COLORS.emerald);
      expect(CHART_THEME.amber).toBe(SEMANTIC_COLORS.amber);
      expect(CHART_THEME.red).toBe(SEMANTIC_COLORS.red);
      expect(CHART_THEME.indigo).toBe(SEMANTIC_COLORS.indigo);
      expect(CHART_THEME.zinc).toBe(SEMANTIC_COLORS.zinc);
      expect(CHART_THEME.background).toBe('#09090e'); // SURFACE.canvas
    });

    it('preserves domain-specific workout category colors separate from semantic states', () => {
      // Workout categories have distinct visual meaning and must not be blindly recolored
      expect(WORKOUT_COLORS.push).toBe('#facc15');
      expect(WORKOUT_COLORS.pull).toBe('#38bdf8');
      expect(WORKOUT_COLORS.hybrid).toBe('#e879f9');
      expect(WORKOUT_COLORS.rest).toBe('#22c55e');
      expect(WORKOUT_COLORS.upper).toBe('#fb923c');
      expect(WORKOUT_COLORS.lower).toBe('#84cc16');
      expect(WORKOUT_COLORS.custom).toBe('#a78bfa');
      expect(WORKOUT_COLORS.date).toBe('#fb7185');
    });
  });

  describe('2. Deprecated Token Removal & Zero Stale References', () => {
    const deprecatedTokens = [
      'SEMANTIC_UI',
      'formSuccess',
      'zincText',
      'buttonMd',
      'buttonLg',
      'badgeText',
      'BORDER.divider',
      'RADIUS.sm',
      'RADIUS.md',
      'SPACING.modal',
      'SPACING.navItem',
      '#eab308',
    ];

    function getSourceFiles(dir: string): string[] {
      let results: string[] = [];
      const list = fs.readdirSync(dir);
      list.forEach((file) => {
        const fullPath = path.join(dir, file);
        const stat = fs.statSync(fullPath);
        if (stat && stat.isDirectory()) {
          results = results.concat(getSourceFiles(fullPath));
        } else if (
          (file.endsWith('.ts') || file.endsWith('.tsx')) &&
          !file.includes('designSystemRegression.test.ts')
        ) {
          results.push(fullPath);
        }
      });
      return results;
    }

    const allSourceFiles = getSourceFiles(path.join(rootDir, 'src'));

    deprecatedTokens.forEach((token) => {
      it(`verifies that deprecated token "${token}" is not used anywhere in src/`, () => {
        const violations: string[] = [];
        allSourceFiles.forEach((file) => {
          const content = fs.readFileSync(file, 'utf8');
          if (content.includes(token)) {
            violations.push(path.relative(rootDir, file));
          }
        });
        expect(
          violations,
          `Found deprecated token "${token}" in: ${violations.join(', ')}`
        ).toEqual([]);
      });
    });
  });

  describe('3. Approved Raw Hex Allowlist in UI Code & Styles', () => {
    // Only dynamic luminance calculation in Badge.tsx and canonical tokens/theme in index.css are permitted
    const approvedHexMap: Record<string, string[]> = {
      'src/components/ui/Badge.tsx': ['#ffffff', '#000000'],
      'src/index.css': ['#45454e', '#232328', '#151518', '#27272a', '#3f3f46', '#09090e'],
      'src/App.tsx': [],
    };

    function getScanFiles(): string[] {
      let results: string[] = [];
      function walkDir(dir: string) {
        const list = fs.readdirSync(dir);
        list.forEach((file) => {
          const fullPath = path.join(dir, file);
          const stat = fs.statSync(fullPath);
          if (stat && stat.isDirectory()) {
            walkDir(fullPath);
          } else if (file.endsWith('.tsx') || file.endsWith('.ts')) {
            results.push(fullPath);
          }
        });
      }
      walkDir(path.join(rootDir, 'src/components'));
      results.push(path.join(rootDir, 'src/App.tsx'));
      results.push(path.join(rootDir, 'src/index.css'));
      return results;
    }

    const scanFiles = getScanFiles();

    it('verifies all raw hex occurrences in UI code and styles match the explicit allowlist', () => {
      const hexRegex = /#[0-9a-fA-F]{3,8}\b/g;
      const unapprovedOccurrences: { file: string; hex: string; line: number }[] = [];

      scanFiles.forEach((file) => {
        const relPath = path.relative(rootDir, file).replace(/\\/g, '/');
        const content = fs.readFileSync(file, 'utf8');
        const lines = content.split('\n');
        const allowedForFile = approvedHexMap[relPath] || [];

        lines.forEach((lineText, idx) => {
          let match: RegExpExecArray | null;
          while ((match = hexRegex.exec(lineText)) !== null) {
            const foundHex = match[0].toLowerCase();
            if (!allowedForFile.map((h) => h.toLowerCase()).includes(foundHex)) {
              unapprovedOccurrences.push({ file: relPath, hex: foundHex, line: idx + 1 });
            }
          }
        });
      });

      expect(
        unapprovedOccurrences,
        `Unapproved raw hex literals found in components: ${JSON.stringify(unapprovedOccurrences, null, 2)}`
      ).toEqual([]);
    });
  });

  describe('4. Shared Primitive Contracts & Modal Architecture', () => {
    it('verifies RADIUS scale has canonical semantic role tokens', () => {
      expect(RADIUS.badge).toBe('rounded-lg');
      expect(RADIUS.button).toBe('rounded-xl');
      expect(RADIUS.card).toBe('rounded-2xl');
      expect(RADIUS.panel).toBe('rounded-3xl');
      expect(RADIUS.pill).toBe('rounded-full');

      const badgeSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/Badge.tsx'), 'utf8');
      expect(badgeSrc).toContain('RADIUS.badge');
      expect(badgeSrc).not.toContain('RADIUS.pill');

      const tmpContainer = document.createElement('div');
      document.body.appendChild(tmpContainer);
      const tmpRoot = createRoot(tmpContainer);
      act(() => {
        tmpRoot.render(React.createElement(Badge, { label: 'PUSH FOCUS', color: 'orange', dot: true }));
      });
      const badgeEl = tmpContainer.firstElementChild as HTMLElement;
      expect(badgeEl).toBeTruthy();
      expect(badgeEl.classList.contains('rounded-lg')).toBe(true);
      expect(badgeEl.classList.contains('rounded-full')).toBe(false);
      const dotEl = badgeEl.querySelector('span');
      expect(dotEl?.classList.contains('rounded-full')).toBe(true);
      act(() => {
        tmpRoot.unmount();
      });
      tmpContainer.remove();
    });

    it('verifies SPACING scale has canonical progression without obsolete aliases', () => {
      expect(SPACING.none).toBe('p-0');
      expect(SPACING.compact).toBe('py-2 px-3');
      expect(SPACING.standard).toBe('p-5');
      expect(SPACING.section).toBe('p-6');
      expect(SPACING.hero).toBe('p-8');
      expect(SPACING.badgeSm).toBe('px-2 py-0.5');
      expect(SPACING.badgeMd).toBe('px-2.5 py-1');
    });

    it('verifies PrivacyPolicyModal uses Dialog with size="2xl" (max-w-2xl)', () => {
      const modalPath = path.join(rootDir, 'src/components/manage/PrivacyPolicyModal.tsx');
      const content = fs.readFileSync(modalPath, 'utf8');

      expect(content).toContain('size="2xl"');
      expect(content).toContain('<DialogHeader');
      expect(content).toContain('<DialogBody');
      expect(content).toContain('<DialogFooter');
      expect(content).toContain('overflow-y-auto');
    });

    it('verifies HistoryView training plan bar uses single authoritative color source', () => {
      const historyPath = path.join(rootDir, 'src/components/HistoryView.tsx');
      const content = fs.readFileSync(historyPath, 'utf8');

      // The distribution bar must not declare both bg-orange-500 and inline backgroundColor
      const badBarPattern = /className="[^"]*bg-orange-500[^"]*"[^>]*style=\{\{[^}]*backgroundColor/;
      expect(badBarPattern.test(content)).toBe(false);
    });
  });

  describe('5. Downward Dependency Rule for Tokens', () => {
    it('src/styles/tokens.ts must not import React or UI components', () => {
      const tokensPath = path.join(rootDir, 'src/styles/tokens.ts');
      const content = fs.readFileSync(tokensPath, 'utf8');
      expect(content).not.toMatch(/from\s+['"]react['"]/);
      expect(content).not.toMatch(/from\s+['"]\.\.?\/components/);
    });
  });

  describe('6. Motion Tokens & DESIGN_SYSTEM.md Integration Invariants', () => {
    it('exports canonical DURATION scale (fast, standard, slow, chart, countUp, completion) without relaxed alias', () => {
      expect(DURATION.fast).toBe(120);
      expect(DURATION.standard).toBe(160);
      expect(DURATION.slow).toBe(220);
      expect(DURATION.chart).toBe(360);
      expect(DURATION.countUp).toBe(420);
      expect(DURATION.completion).toBe(520);
      expect((DURATION as Record<string, unknown>).relaxed).toBeUndefined();
    });

    it('resolves reduced-motion preference deterministically without unnecessary matchMedia calls', async () => {
      const { resolveReducedMotion } = await import('../lib/utils');
      const originalMatchMedia = window.matchMedia;
      const matchMediaSpy = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion: reduce'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      window.matchMedia = matchMediaSpy;

      try {
        // Explicit booleans bypass matchMedia completely
        expect(resolveReducedMotion(true)).toBe(true);
        expect(resolveReducedMotion(false)).toBe(false);
        expect(matchMediaSpy).not.toHaveBeenCalled();

        // null / undefined fall back to matchMedia
        expect(resolveReducedMotion(null)).toBe(true);
        expect(resolveReducedMotion(undefined)).toBe(true);
        expect(matchMediaSpy).toHaveBeenCalledTimes(2);

        // Missing matchMedia is safe and defaults to false
        (window as unknown as { matchMedia?: typeof window.matchMedia }).matchMedia = undefined;
        expect(resolveReducedMotion(null)).toBe(false);
        expect(resolveReducedMotion(undefined)).toBe(false);
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it('centralizes chart/completion durations, replaces implicit banner/drawer transitions, and standardizes resolveReducedMotion usage', () => {
      const readSrc = (rel: string) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

      // 1. Both selective charts use DURATION.chart without local duration constants
      const historyChartSrc = readSrc('src/components/HistoryProgressionChart.tsx');
      const e1rmChartSrc = readSrc('src/components/analytics/Estimated1RMProgressionSection.tsx');
      expect(historyChartSrc).toContain('animationDuration={DURATION.chart}');
      expect(historyChartSrc).not.toContain('CHART_ANIMATION_DURATION_MS');
      expect(e1rmChartSrc).toContain('animationDuration={DURATION.chart}');
      expect(e1rmChartSrc).not.toContain('CHART_ANIMATION_DURATION_MS');

      // 2. Session finish ring and button pulse synchronize on DURATION.completion
      const headerSrc = readSrc('src/components/session/SessionHeaderBar.tsx');
      expect(headerSrc.match(/DURATION\.completion \/ 1000/g)).toHaveLength(2);
      expect(headerSrc).not.toContain('duration: 0.52');
      expect(headerSrc).not.toContain('duration: 0.5,');

      // 3. Dashboard warning banner uses MOTION_CONFIG.viewEntrance (no -8px / undefined transition)
      const dashboardSrc = readSrc('src/components/Dashboard.tsx');
      expect(dashboardSrc).toContain('MOTION_CONFIG.viewEntrance.initial');
      expect(dashboardSrc).toContain('MOTION_CONFIG.viewEntrance.animate');
      expect(dashboardSrc).toContain('MOTION_CONFIG.viewEntrance.transition');
      expect(dashboardSrc).not.toContain('shouldReduceMotion ? 0 : -8');
      expect(dashboardSrc).not.toContain('shouldReduceMotion ? { duration: 0 } : undefined');

      // 4. Backup Import drawer and Data Maintenance feedback banner use MOTION_CONFIG.collapse + overflow-hidden
      const backupDrawerSrc = readSrc('src/components/manage/BackupImportSection.tsx');
      const dataMaintSrc = readSrc('src/components/manage/DataMaintenanceSection.tsx');
      for (const src of [backupDrawerSrc, dataMaintSrc]) {
        expect(src).toContain('MOTION_CONFIG.collapse.initial');
        expect(src).toContain('MOTION_CONFIG.collapse.animate');
        expect(src).toContain('MOTION_CONFIG.collapse.exit');
        expect(src).toContain('MOTION_CONFIG.collapse.transition');
        expect(src).toContain('overflow-hidden');
        expect(src).not.toContain('shouldReduceMotion ? { duration: 0 } : undefined');
      }
      expect(backupDrawerSrc).not.toContain('y: 10');

      // 5. Audited components use resolveReducedMotion(useReducedMotion()) rather than direct hook checks
      const standardizedFiles = [
        'src/components/DeferredViewSection.tsx',
        'src/components/ManageView.tsx',
        'src/components/Calendar.tsx',
        'src/components/AnalyticsView.tsx',
        'src/components/SessionView.tsx',
        'src/components/HistoryView.tsx',
        'src/components/session/SessionHeaderBar.tsx',
        'src/components/session/SessionExerciseCard.tsx',
        'src/components/manage/WorkoutEditor.tsx',
        'src/components/manage/DataMaintenanceSection.tsx',
        'src/components/Dashboard.tsx',
        'src/components/Layout.tsx',
        'src/components/HistoryProgressionChart.tsx',
        'src/components/analytics/Estimated1RMProgressionSection.tsx',
        'src/components/ui/Dialog.tsx',
        'src/components/ui/Toast.tsx',
      ];
      for (const rel of standardizedFiles) {
        const src = readSrc(rel);
        expect(src, rel).toContain('resolveReducedMotion(useReducedMotion())');
      }

      // StatCard preserves MotionConfigContext override while using resolveReducedMotion fallback
      const statCardSrc = readSrc('src/components/ui/StatCard.tsx');
      expect(statCardSrc).toContain("motionConfig?.reducedMotion === 'always' || resolveReducedMotion(motionReduced)");

      // 6. Obsolete count-up duration constant stays removed; DURATION.countUp (420ms) is canonical
      const utilsSrc = readSrc('src/lib/utils.ts');
      expect(utilsSrc).not.toContain('DEFAULT_COUNT_UP_DURATION_MS');

      // 7. Components receiving resolved motion preferences require boolean (not boolean | null)
      const booleanPropFiles = [
        'src/components/calendar/CalendarDayDetailPanel.tsx',
        'src/components/history/HistorySessionDetail.tsx',
        'src/components/history/HistorySessionsSection.tsx',
        'src/components/history/HistoryMonthlyReportsSection.tsx',
        'src/components/manage/RoutineAssignmentCard.tsx',
        'src/components/session/useSessionCompletion.ts',
      ];
      for (const rel of booleanPropFiles) {
        const src = readSrc(rel);
        expect(src, rel).toContain('shouldReduceMotion: boolean;');
        expect(src, rel).not.toContain('shouldReduceMotion: boolean | null');
      }

      // 8. Intentional CSS-level motion exceptions in src/index.css are documented and reduced-motion guarded
      const cssSrc = readSrc('src/index.css');
      expect(cssSrc).toContain('.animate-stat-reveal');
      expect(cssSrc).toContain('animation: gainlog-stat-reveal 160ms ease-out both;');
      expect(cssSrc).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.animate-stat-reveal[\s\S]*animation: none;/);
      expect(cssSrc).toContain('.session-active:has(input:focus) nav');
      expect(cssSrc).toContain('transition: transform 0.2s, opacity 0.2s;');
      expect(cssSrc).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.session-active:has\(input:focus\) nav[\s\S]*transition: none;/);

      const designSystemSrc = readSrc('DESIGN_SYSTEM.md');
      for (const componentName of [
        'SessionExerciseCard',
        'HistorySessionDetail',
        'HistorySessionsSection',
        'HistoryMonthlyReportsSection',
        'RoutineAssignmentCard',
        'BackupImportSection',
        'DataMaintenanceSection',
        '.animate-stat-reveal',
        '.session-active:has(input:focus) nav',
      ]) {
        expect(designSystemSrc, componentName).toContain(componentName);
      }
    });

    it('exports MOTION_CONFIG as the canonical preset object without unused entrance or stagger helpers', () => {
      expect(MOTION_CONFIG).toBeDefined();
      expect((MOTION_CONFIG as Record<string, unknown>).entrance).toBeUndefined();
      expect((MOTION_CONFIG as Record<string, unknown>).staggerDelay).toBeUndefined();
      expect(MOTION_CONFIG.viewEntrance).toBeDefined();
      expect(MOTION_CONFIG.dialogSurface).toBeDefined();
      expect(MOTION_CONFIG.tabContent).toEqual({
        initial: { opacity: 0, y: 4 },
        animate: { opacity: 1, y: 0 },
        transition: { duration: DURATION.standard / 1000, ease: 'easeOut' },
      });
      expect(MOTION_CONFIG.toast).toEqual({
        initial: { opacity: 0, y: 4 },
        animate: {
          opacity: 1,
          y: 0,
          transition: { duration: DURATION.standard / 1000, ease: 'easeOut' },
        },
        exit: {
          opacity: 0,
          y: 2,
          transition: { duration: DURATION.fast / 1000, ease: 'easeIn' },
        },
      });
      expect(MOTION_CONFIG.calendarPanel).toBeDefined();
      expect(MOTION_CONFIG.collapse).toBeDefined();
      expect(MOTION_CONFIG.pulseSubtle).toBeDefined();
    });

    it('exports TRANSITION with property-specific utilities and reduced-motion guard', () => {
      expect(TRANSITION.colors).toContain('motion-reduce:transition-none');
      expect(TRANSITION.interactive).toContain('motion-reduce:transition-none');
      expect(TRANSITION.button).toContain('motion-reduce:transition-none');
    });

    it('enforces transition tokens do not collide with INTERACTIVE state tokens during cn() merging', () => {
      // INTERACTIVE.hover and INTERACTIVE.active must not contain transition-property utilities
      expect(INTERACTIVE.hover).not.toContain('transition-');
      expect(INTERACTIVE.active).not.toContain('transition-');
      expect(INTERACTIVE.hover).toBe('hover:bg-zinc-800/60 hover:text-white');
      expect(INTERACTIVE.active).toBe('active:scale-[0.98]');

      // Combined button classes must preserve TRANSITION.button without dropping its multi-property definition
      const mergedButton = cn(TRANSITION.button, INTERACTIVE.hover, INTERACTIVE.active);
      expect(mergedButton).toContain('transition-[background-color,border-color,color,transform,scale]');
      expect(mergedButton).toContain('duration-[120ms]');
      expect(mergedButton).toContain('motion-reduce:transition-none');
      expect(mergedButton).toContain('hover:bg-zinc-800/60');
      expect(mergedButton).toContain('hover:text-white');
      expect(mergedButton).toContain('active:scale-[0.98]');
      expect(TRANSITION.statReveal).toContain('transition-[opacity,transform,translate]');
      expect(TRANSITION.statReveal).toContain('duration-[160ms]');
      expect(TRANSITION.statReveal).toContain('motion-reduce:transition-none');

      // Interactive rows and cards combining TRANSITION.interactive and INTERACTIVE.hover
      const mergedInteractive = cn(TRANSITION.interactive, INTERACTIVE.hover);
      expect(mergedInteractive).toContain('transition-[background-color,border-color,color]');
      expect(mergedInteractive).toContain('duration-[160ms]');
      expect(mergedInteractive).toContain('motion-reduce:transition-none');
      expect(mergedInteractive).toContain('hover:bg-zinc-800/60');
    });

    it('uses TRANSITION.colors for set-completion flash and property-specific feedback on the Done check icon', () => {
      const sessionSetRowSrc = fs.readFileSync(
        path.join(rootDir, 'src/components/session/SessionSetRow.tsx'),
        'utf8'
      );
      expect(sessionSetRowSrc).toContain('TRANSITION.colors');
      expect(sessionSetRowSrc).not.toContain('duration-500');
      expect(sessionSetRowSrc).toContain('isFlashing ? "bg-emerald-500/10" : "bg-transparent"');
      expect(sessionSetRowSrc).toContain('transition-[scale,opacity] duration-[120ms] ease-out motion-reduce:transition-none');
      expect(sessionSetRowSrc).toContain('s.done ? "scale-100 opacity-100" : "scale-[0.96] opacity-75"');
    });

    it('verifies DESIGN_SYSTEM.md exists in root and is wired into AGENTS.md reading order and prohibited actions', () => {
      const designSystemPath = path.join(rootDir, 'DESIGN_SYSTEM.md');
      expect(fs.existsSync(designSystemPath)).toBe(true);

      const agentsPath = path.join(rootDir, 'AGENTS.md');
      const agentsContent = fs.readFileSync(agentsPath, 'utf8');
      expect(agentsContent).toContain('DESIGN_SYSTEM.md');
      expect(agentsContent).toContain('Violating Design System Equivalents');
    });
  });

  describe('7. Canonical Control Height & Touch Target Scale', () => {
    it('defines canonical control height tokens with exact min-h boundaries', () => {
      expect(CONTROL_HEIGHT.sm).toBe('min-h-[32px] h-8');
      expect(CONTROL_HEIGHT.md).toBe('min-h-[40px] h-10');
      expect(CONTROL_HEIGHT.lg).toBe('min-h-[48px] h-12');
      expect(CONTROL_HEIGHT.touchTarget).toBe('min-h-[44px] min-w-[44px]');
    });
  });

  describe('8. Readable Typography Floors by Role', () => {
    function extractSub9pxArbitraryFonts(text: string): { match: string; px: number }[] {
      const regex = /text-\[([0-9.]+)(px|rem)\]/g;
      const findings: { match: string; px: number }[] = [];
      let m: RegExpExecArray | null;
      while ((m = regex.exec(text)) !== null) {
        const val = parseFloat(m[1]);
        const unit = m[2];
        const px = unit === 'rem' ? val * 16 : val;
        if (px < 9) {
          findings.push({ match: m[0], px });
        }
      }
      return findings;
    }

    it('enforces that no token in TYPOGRAPHY resolves to below 9px via unit parser', () => {
      const violations: string[] = [];
      Object.entries(TYPOGRAPHY).forEach(([key, value]) => {
        const findings = extractSub9pxArbitraryFonts(value);
        if (findings.length > 0) {
          violations.push(`${key}: ${findings.map(f => `${f.match} (${f.px}px)`).join(', ')}`);
        }
      });
      expect(violations, `Found typography tokens below 9px readable floor: ${violations.join(', ')}`).toEqual([]);
    });

    it('scans all UI source files to ensure no arbitrary font-size utility falls below 9px', () => {
      function getAllUiFiles(dir: string): string[] {
        let results: string[] = [];
        const list = fs.readdirSync(dir);
        list.forEach((file) => {
          const fullPath = path.join(dir, file);
          const stat = fs.statSync(fullPath);
          if (stat && stat.isDirectory()) {
            results = results.concat(getAllUiFiles(fullPath));
          } else if (file.endsWith('.tsx') || file.endsWith('.ts')) {
            results.push(fullPath);
          }
        });
        return results;
      }

      const uiFiles = [...getAllUiFiles(path.join(rootDir, 'src/components')), path.join(rootDir, 'src/App.tsx')];
      const violations: { file: string; match: string; px: number }[] = [];

      uiFiles.forEach((file) => {
        const content = fs.readFileSync(file, 'utf8');
        const findings = extractSub9pxArbitraryFonts(content);
        findings.forEach(f => {
          violations.push({
            file: path.relative(rootDir, file).replace(/\\/g, '/'),
            match: f.match,
            px: f.px,
          });
        });
      });

      expect(violations, `Found inline arbitrary font-size below 9px in UI files: ${JSON.stringify(violations, null, 2)}`).toEqual([]);
    });

    it('enforces minimum 9px floor for micro-badges and 10px floor for metadata', () => {
      expect(TYPOGRAPHY.micro).toContain('text-[9px]');
      expect(TYPOGRAPHY.badgeSm).toContain('text-[9px]');
      expect(TYPOGRAPHY.eyebrow).toContain('text-[10px]');
      expect(TYPOGRAPHY.label).toContain('text-[10px]');
      expect(TYPOGRAPHY.caption).toContain('text-[10px]');
      expect(TYPOGRAPHY.metadata).toContain('text-[10px]');
      expect(TYPOGRAPHY.navLabel).toContain('text-[10px]');
    });
  });

  describe('9. Card Surface Discipline & Elevation Isolation', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('renders standard card without default shadow elevation', () => {
      act(() => {
        root.render(React.createElement(Card, { variant: 'standard' }, 'Test Card'));
      });
      const cardEl = container.firstElementChild as HTMLElement;
      expect(cardEl).toBeTruthy();
      expect(cardEl.className).not.toContain(SHADOW.elevation);
      expect(cardEl.className).not.toContain('shadow-md');
    });

    it('renders elevated card with explicit shadow elevation', () => {
      act(() => {
        root.render(React.createElement(Card, { variant: 'elevated' }, 'Elevated Card'));
      });
      const cardEl = container.firstElementChild as HTMLElement;
      expect(cardEl).toBeTruthy();
      expect(cardEl.className).toContain(SHADOW.elevation);
    });
  });

  describe('10. Accessible SegmentedControl & Motion Guards', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('renders with role="group" and aria-pressed attributes on options', () => {
      const options = [
        { value: 'tab1', label: 'Tab 1' },
        { value: 'tab2', label: 'Tab 2' },
      ];

      act(() => {
        root.render(
          React.createElement(SegmentedControl, {
            options,
            value: 'tab1',
            onChange: () => {},
            label: 'Workout Filter',
          })
        );
      });

      const groupEl = container.querySelector('[role="group"]');
      expect(groupEl).toBeTruthy();
      expect(groupEl?.getAttribute('aria-label')).toBe('Workout Filter');

      const buttons = container.querySelectorAll('button');
      expect(buttons.length).toBe(2);
      expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
      expect(buttons[1].getAttribute('aria-pressed')).toBe('false');
    });
  });

  describe('11. Elimination of Decorative Looping Effects', () => {
    function getAllUiSourceFiles(): string[] {
      let results: string[] = [];
      function walkDir(dir: string) {
        const list = fs.readdirSync(dir);
        list.forEach((file) => {
          const fullPath = path.join(dir, file);
          const stat = fs.statSync(fullPath);
          if (stat && stat.isDirectory()) {
            walkDir(fullPath);
          } else if (file.endsWith('.tsx') || file.endsWith('.ts')) {
            results.push(fullPath);
          }
        });
      }
      walkDir(path.join(rootDir, 'src/components'));
      results.push(path.join(rootDir, 'src/App.tsx'));
      return results;
    }

    const uiSourceFiles = getAllUiSourceFiles();

    it('verifies no component or UI file uses decorative animate-ping', () => {
      const pingViolations: string[] = [];
      uiSourceFiles.forEach((file) => {
        const content = fs.readFileSync(file, 'utf8');
        if (content.includes('animate-ping')) {
          pingViolations.push(path.relative(rootDir, file));
        }
      });
      expect(pingViolations, `Found decorative animate-ping in: ${pingViolations.join(', ')}`).toEqual([]);
    });

    it('verifies dead AmbientBackground component has been removed', () => {
      const ambientPath = path.join(rootDir, 'src/components/ui/AmbientBackground.tsx');
      expect(fs.existsSync(ambientPath)).toBe(false);
    });

    it('verifies status dots across Layout, App, and AccountSection do not use continuous animate-pulse', () => {
      const layoutContent = fs.readFileSync(path.join(rootDir, 'src/components/Layout.tsx'), 'utf8');
      const appContent = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
      const accountContent = fs.readFileSync(path.join(rootDir, 'src/components/manage/AccountSection.tsx'), 'utf8');

      expect(layoutContent).not.toMatch(/syncing.*animate-pulse/);
      expect(appContent).not.toMatch(/dotColor:.*animate-pulse/);
      expect(accountContent).not.toMatch(/syncStatus === 'syncing'.*animate-pulse/);
    });

    it('verifies spinners in App and Button use motion-safe:animate-spin', () => {
      const appContent = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
      const buttonContent = fs.readFileSync(path.join(rootDir, 'src/components/ui/Button.tsx'), 'utf8');

      expect(appContent).toContain('motion-safe:animate-spin');
      expect(buttonContent).toContain('motion-safe:animate-spin');
    });
  });

  describe('12. Dialog Accessible Naming Contract', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('forwards ariaLabel directly to the element with role="dialog" without aria-labelledby', () => {
      act(() => {
        root.render(
          React.createElement(Dialog, { isOpen: true, ariaLabel: 'System Protocol Confirmation' }, 'Dialog Content')
        );
      });

      const dialogEl = document.body.querySelector('[role="dialog"]');
      expect(dialogEl).toBeTruthy();
      expect(dialogEl?.getAttribute('aria-label')).toBe('System Protocol Confirmation');
      expect(dialogEl?.getAttribute('aria-labelledby')).toBeNull();
      expect(dialogEl?.getAttribute('aria-modal')).toBe('true');
      expect(container.querySelector('[role="dialog"]')).toBeNull();
    });

    it('sets aria-labelledby pointing to existing element when ariaLabelledBy is passed', () => {
      const heading = document.createElement('h2');
      heading.id = 'external-heading-id';
      heading.textContent = 'External Heading';
      document.body.appendChild(heading);

      act(() => {
        root.render(
          React.createElement(Dialog, { isOpen: true, ariaLabelledBy: 'external-heading-id' }, 'Dialog Content')
        );
      });

      const dialogEl = document.body.querySelector('[role="dialog"]');
      expect(dialogEl).toBeTruthy();
      expect(dialogEl?.getAttribute('aria-labelledby')).toBe('external-heading-id');
      expect(document.getElementById('external-heading-id')).toBeTruthy();
      heading.remove();
    });

    it('connects DialogHeader title to dialog via aria-labelledby when ariaLabel is not passed', () => {
      act(() => {
        root.render(
          React.createElement(
            Dialog,
            { isOpen: true },
            React.createElement(DialogHeader, { title: 'Purge Archive Logs' })
          )
        );
      });

      const dialogEl = document.body.querySelector('[role="dialog"]');
      expect(dialogEl).toBeTruthy();
      const labelledBy = dialogEl?.getAttribute('aria-labelledby');
      expect(labelledBy).toBeTruthy();

      const titleEl = document.body.querySelector(`#${labelledBy}`);
      expect(titleEl).toBeTruthy();
      expect(titleEl?.textContent).toBe('Purge Archive Logs');
    });

    it('provides accessible name fallback and does not silently render invalid aria-labelledby in no-title/no-label case', () => {
      act(() => {
        root.render(
          React.createElement(
            Dialog,
            { isOpen: true },
            React.createElement('div', null, 'Dialog with no title or label')
          )
        );
      });

      const dialogEl = document.body.querySelector('[role="dialog"]');
      expect(dialogEl).toBeTruthy();
      // Must NOT render a dangling aria-labelledby pointing to non-existent element
      const labelledBy = dialogEl?.getAttribute('aria-labelledby');
      expect(labelledBy).toBeNull();
      // Must still have a valid accessible name fallback
      const ariaLabel = dialogEl?.getAttribute('aria-label');
      expect(ariaLabel).toBe('Dialog');
    });
  });

  describe('13. Banner Styling & Non-Elevation Contract', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('renders Banner without default shadow elevation or background gradient', () => {
      act(() => {
        root.render(React.createElement(Banner, { variant: 'warning', title: 'Test Alert' }));
      });

      const cardEl = container.firstElementChild as HTMLElement;
      expect(cardEl).toBeTruthy();
      expect(cardEl.className).not.toContain(SHADOW.elevation);
      expect(cardEl.className).not.toContain('shadow-md');
      expect(cardEl.className).not.toContain('bg-gradient-to-r');
      expect(cardEl.className).not.toContain('from-amber-500');
    });

    it('distinguishes all 5 banner variants with distinct semantic container classes', () => {
      const bannerSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/Banner.tsx'), 'utf8');
      expect(bannerSrc).not.toContain('bgGradient');
      expect(bannerSrc).not.toContain('pingColor');

      const variants = ['warning', 'success', 'destructive', 'info', 'achievement'] as const;
      const classMap = new Set<string>();

      variants.forEach((v) => {
        act(() => {
          root.render(React.createElement(Banner, { variant: v, title: `Alert ${v}` }));
        });
        const cardEl = container.firstElementChild as HTMLElement;
        expect(cardEl).toBeTruthy();
        classMap.add(cardEl.className);
      });

      // All 5 variants must produce distinct class styling
      expect(classMap.size).toBe(5);
    });
  });

  describe('14. Canvas Synchronization & Native Status Bar Invariant', () => {
    it('synchronizes web canvas token, CSS custom property, and native status bar color', () => {
      expect(CANVAS_HEX).toBe('#09090e');
      expect(SURFACE.canvas).toBe('bg-[#09090e]');

      const cssContent = fs.readFileSync(path.join(rootDir, 'src/index.css'), 'utf8');
      expect(cssContent).toContain('--canvas-color: #09090e;');
      expect(cssContent).toContain('background-color: var(--canvas-color);');
      expect(cssContent).not.toContain('body::before');

      const appContent = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
      expect(appContent).toContain('StatusBar.setBackgroundColor({ color: CANVAS_HEX })');
    });
  });

  describe('15. Touch-Target & Focus Accessibility Contracts', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('enforces Button size="icon" matches touchTarget (minimum 44x44px) in source contract', () => {
      expect(CONTROL_HEIGHT.touchTarget).toBe('min-h-[44px] min-w-[44px]');

      const buttonSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/Button.tsx'), 'utf8');
      expect(buttonSrc).toContain("icon: cn(CONTROL_HEIGHT.touchTarget, 'p-2.5 justify-center')");
    });

    it('renders Button size="icon" with DOM classes guaranteeing 44x44px touch target and accessibility', () => {
      act(() => {
        root.render(
          React.createElement(
            Button,
            { size: 'icon', 'aria-label': 'Settings action' },
            React.createElement('span', null, 'Icon')
          )
        );
      });

      const buttonEl = container.querySelector('button') as HTMLButtonElement;
      expect(buttonEl).toBeTruthy();

      // Verified computed class token contract: min 44x44px hit boundary
      expect(buttonEl.classList.contains('min-h-[44px]')).toBe(true);
      expect(buttonEl.classList.contains('min-w-[44px]')).toBe(true);
      expect(buttonEl.classList.contains('justify-center')).toBe(true);

      // Accessible name contract
      expect(buttonEl.getAttribute('aria-label')).toBe('Settings action');

      // Zero sub-44px overriding classes
      const sub44Overrides = ['h-5', 'h-6', 'h-7', 'h-8', 'w-5', 'w-6', 'w-7', 'w-8'];
      sub44Overrides.forEach((cls) => {
        expect(buttonEl.classList.contains(cls)).toBe(false);
      });
    });

    it('renders standard Button size variants (sm, md, lg) with exact CONTROL_HEIGHT tokens', () => {
      // sm: min-h-[32px] h-8
      act(() => {
        root.render(React.createElement(Button, { size: 'sm' }, 'Small'));
      });
      let btn = container.querySelector('button') as HTMLButtonElement;
      expect(btn.classList.contains('min-h-[32px]')).toBe(true);
      expect(btn.classList.contains('h-8')).toBe(true);

      // md: min-h-[40px] h-10
      act(() => {
        root.render(React.createElement(Button, { size: 'md' }, 'Medium'));
      });
      btn = container.querySelector('button') as HTMLButtonElement;
      expect(btn.classList.contains('min-h-[40px]')).toBe(true);
      expect(btn.classList.contains('h-10')).toBe(true);

      // lg: min-h-[48px] h-12
      act(() => {
        root.render(React.createElement(Button, { size: 'lg' }, 'Large'));
      });
      btn = container.querySelector('button') as HTMLButtonElement;
      expect(btn.classList.contains('min-h-[48px]')).toBe(true);
      expect(btn.classList.contains('h-12')).toBe(true);
    });

    it('verifies generated CSS rules for min-h-[44px] and min-w-[44px] touch targets in production stylesheet', () => {
      // In Tailwind v4, arbitrary utility classes compile to exact CSS declarations
      expect(CONTROL_HEIGHT.touchTarget).toBe('min-h-[44px] min-w-[44px]');

      // Inspect compiled production CSS if present on disk
      const distAssetsDir = path.join(rootDir, 'dist/assets');
      if (fs.existsSync(distAssetsDir)) {
        const cssFiles = fs.readdirSync(distAssetsDir).filter(f => f.endsWith('.css'));
        if (cssFiles.length > 0) {
          const compiledCss = fs.readFileSync(path.join(distAssetsDir, cssFiles[0]), 'utf8');
          expect(compiledCss).toContain('min-height:44px');
          expect(compiledCss).toContain('min-width:44px');
        }
      }
    });

    it('verifies Calendar date buttons and WorkoutEditor expand/collapse buttons enforce 44x44px touch-target tokens', () => {
      const calendarSrc = fs.readFileSync(path.join(rootDir, 'src/components/Calendar.tsx'), 'utf8');
      expect(calendarSrc).toContain('CONTROL_HEIGHT.touchTarget');

      const workoutEditorSrc = [
        'src/components/manage/WorkoutEditor.tsx',
        'src/components/manage/RoutineAssignmentCard.tsx',
        'src/components/manage/RoutineMetaCard.tsx',
        'src/components/manage/RestDayProtocolCard.tsx',
        'src/components/manage/AddExercisePanel.tsx',
      ].map((p) => fs.readFileSync(path.join(rootDir, p), 'utf8')).join('\n');
      expect(workoutEditorSrc).toContain('size="icon"');
      expect(workoutEditorSrc).toMatch(/aria-label=\{isExpanded \? ['"]Collapse exercise details['"] : ['"]Expand exercise details['"]\}/);
    });

    it('documents that headless JSDOM does not calculate live CSS pixel layout geometry and distinguishes token contract from real-browser layout', () => {
      act(() => {
        root.render(React.createElement(Button, { size: 'icon', 'aria-label': 'Test button' }, 'Icon'));
      });
      const btn = container.querySelector('button') as HTMLButtonElement;
      expect(btn).toBeTruthy();

      // In JSDOM, getBoundingClientRect() returns 0x0 because JSDOM lacks a layout box calculation engine
      const rect = btn.getBoundingClientRect();
      expect(rect.width).toBe(0);
      expect(rect.height).toBe(0);

      // Testing reality: JSDOM checks CSS token contracts; real Chromium layout geometry and
      // 44px/48dp bounding boxes are verified in e2e/design-quality.spec.ts via npm run design:check.
    });

    it('enforces FOCUS.visible on navigation items in Layout.tsx', () => {
      const layoutSrc = fs.readFileSync(path.join(rootDir, 'src/components/Layout.tsx'), 'utf8');
      expect(layoutSrc).toContain('FOCUS.visible');
      expect(layoutSrc).not.toContain('drop-shadow-[0_0_8px_rgba(249,115,22,0.45)]');
    });

    it('verifies caller controls do not have sub-44px touch target overrides', () => {
      const toastSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/Toast.tsx'), 'utf8');
      expect(toastSrc).not.toContain('h-5 w-5 p-0');

      const historySrc = fs.readFileSync(path.join(rootDir, 'src/components/HistoryView.tsx'), 'utf8');
      expect(historySrc).not.toContain('h-6 w-6 p-0 text-zinc-400');
      expect(historySrc).not.toContain('w-7 h-7 p-0 hover:text-red-400');

      const dashboardSrc = fs.readFileSync(path.join(rootDir, 'src/components/Dashboard.tsx'), 'utf8');
      expect(dashboardSrc).not.toContain('w-6 h-6 p-0 text-zinc-600');

      const calendarSrc = fs.readFileSync(path.join(rootDir, 'src/components/Calendar.tsx'), 'utf8');
      expect(calendarSrc).not.toContain('w-7 h-7 p-0 rounded-full');

      const workoutEditorSrc = fs.readFileSync(path.join(rootDir, 'src/components/manage/WorkoutEditor.tsx'), 'utf8');
      expect(workoutEditorSrc).not.toContain('w-8 h-8 p-0');

      const exerciseEditorSrc = fs.readFileSync(path.join(rootDir, 'src/components/manage/ExerciseEditor.tsx'), 'utf8');
      expect(exerciseEditorSrc).not.toContain('w-10 h-10 p-0');
    });

    it('verifies user status avatar and navigation items in Layout.tsx enforce CONTROL_HEIGHT.touchTarget and correct ARIA semantics', () => {
      const layoutSrc = fs.readFileSync(path.join(rootDir, 'src/components/Layout.tsx'), 'utf8');

      // 1. Shared design token usage (no hardcoded dimensions)
      expect(layoutSrc).toContain('CONTROL_HEIGHT.touchTarget');
      expect(layoutSrc).not.toContain('min-h-[44px] min-w-[44px]');
      expect(layoutSrc).not.toContain('min-w-[44px]');

      // 2. Removal of misleading menu/dialog ARIA semantics & conditional aria-controls
      expect(layoutSrc).not.toContain('aria-haspopup');
      expect(layoutSrc).toContain('aria-controls={showTooltip ? "cloud-status-popover" : undefined}');
      expect(layoutSrc).toContain('aria-expanded={showTooltip}');
      expect(layoutSrc).toContain('role="status"');

      // 3. Rendered DOM contract & behavior verification
      const mockFitnessContextValue: Partial<FitnessContextType> = {
        user: null,
        syncStatus: 'idle',
        syncError: null,
      };

      act(() => {
        root.render(
          React.createElement(
            FitnessContext.Provider,
            { value: mockFitnessContextValue as any },
            React.createElement(Layout, { activeTab: 'dashboard', onTabChange: () => {} }, 'Test Content')
          )
        );
      });

      // Status button contract: enforces touch target classes, controls popover conditionally, no menu popup declared
      const statusBtn = container.querySelector('button.group\\/sync') as HTMLButtonElement;
      expect(statusBtn).toBeTruthy();
      expect(statusBtn.classList.contains('min-h-[44px]')).toBe(true);
      expect(statusBtn.classList.contains('min-w-[44px]')).toBe(true);
      expect(statusBtn.getAttribute('aria-haspopup')).toBeNull();

      // Closed state: assert aria-expanded="false" and that aria-controls is absent
      expect(statusBtn.getAttribute('aria-expanded')).toBe('false');
      expect(statusBtn.hasAttribute('aria-controls')).toBe(false);
      expect(statusBtn.getAttribute('aria-controls')).toBeNull();

      // Navigation item contract: enforces touch target classes and accessible label
      const navBtn = container.querySelector('#nav-item-dashboard') as HTMLButtonElement;
      expect(navBtn).toBeTruthy();
      expect(navBtn.classList.contains('min-h-[44px]')).toBe(true);
      expect(navBtn.classList.contains('min-w-[44px]')).toBe(true);

      // Status popover expansion behavior: assert aria-expanded="true", aria-controls matches popover ID, and role="status"
      act(() => {
        statusBtn.click();
      });
      expect(statusBtn.getAttribute('aria-expanded')).toBe('true');
      expect(statusBtn.getAttribute('aria-controls')).toBe('cloud-status-popover');
      const popover = container.querySelector('#cloud-status-popover');
      expect(popover).toBeTruthy();
      expect(popover?.getAttribute('role')).toBe('status');

      // Keyboard dismissal (Escape key closes popover): assert collapsed state and absence of dangling reference
      act(() => {
        statusBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(statusBtn.getAttribute('aria-expanded')).toBe('false');
      expect(statusBtn.hasAttribute('aria-controls')).toBe(false);
      expect(statusBtn.getAttribute('aria-controls')).toBeNull();

      // Verification boundary note: These assertions verify the computed CSS class contracts
      // and ARIA DOM state in JSDOM, without claiming to measure real-browser pixel layout box
      // geometry or native Android touch hardware boundaries.
    });

    it('verifies WorkoutEditor.tsx and ManageView.tsx respect reduced motion and accessibility contracts', () => {
      const workoutEditorSrc = [
        'src/components/manage/WorkoutEditor.tsx',
        'src/components/manage/RoutineAssignmentCard.tsx',
        'src/components/manage/RoutineMetaCard.tsx',
        'src/components/manage/RestDayProtocolCard.tsx',
        'src/components/manage/AddExercisePanel.tsx',
      ].map((p) => fs.readFileSync(path.join(rootDir, p), 'utf8')).join('\n');
      expect(workoutEditorSrc).toContain('aria-label="Edit routine title"');
      expect(workoutEditorSrc).toContain('aria-label="Delete rest note"');
      expect(workoutEditorSrc).toContain('MOTION_CONFIG.collapse.initial');
      expect(workoutEditorSrc).toContain('TRANSITION.interactive');

      const manageSrc = fs.readFileSync(path.join(rootDir, 'src/components/ManageView.tsx'), 'utf8');
      expect(manageSrc).toContain("shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.viewEntrance.transition");
    });

    it('verifies Android hardware back button registration and session protection contract in App.tsx', () => {
      const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
      expect(appSrc).toContain("CapApp.addListener('backButton'");
      expect(appSrc).toContain("leaveSessionRef.current('dashboard')");
      expect(appSrc).toContain("CapApp.minimizeApp()");
    });
  });

  describe('16. Token Discipline, Interactive Contracts & Accessibility Enforcement', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    /**
     * Recursively retrieves all production source files under the given directory,
     * explicitly excluding test directories, mocks, fixtures, and node_modules.
     */
    const EXCLUDED_SCANNER_DIRS = new Set([
      'node_modules',
      'dist',
      'dist-server',
      'test',
      '__tests__',
      '__mocks__',
      'fixtures',
      'coverage',
      '.git',
    ]);

    function getAllProductionSourceFiles(dir: string): string[] {
      let results: string[] = [];
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!EXCLUDED_SCANNER_DIRS.has(entry.name)) {
            results = results.concat(getAllProductionSourceFiles(fullPath));
          }
        } else if (
          (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts') || entry.name.endsWith('.css')) &&
          !entry.name.includes('.test.') &&
          !entry.name.includes('.spec.')
        ) {
          results.push(fullPath);
        }
      }
      return results;
    }

    it('verifies zero transition-all in all production UI source and stylesheets', () => {
      const prodFiles = getAllProductionSourceFiles(path.join(rootDir, 'src'));
      const violations: string[] = [];

      prodFiles.forEach((file) => {
        const content = fs.readFileSync(file, 'utf8');
        if (content.includes('transition-all')) {
          violations.push(path.relative(rootDir, file));
        }
      });

      expect(violations, `Found forbidden transition-all in: ${violations.join(', ')}`).toEqual([]);
    });

    it('verifies zero zinc-850 references across all production source files and stylesheets', () => {
      const prodFiles = getAllProductionSourceFiles(path.join(rootDir, 'src'));
      const violations: string[] = [];

      prodFiles.forEach((file) => {
        const content = fs.readFileSync(file, 'utf8');
        if (content.includes('zinc-850')) {
          violations.push(path.relative(rootDir, file));
        }
      });

      expect(violations, `Found deprecated zinc-850 in: ${violations.join(', ')}`).toEqual([]);
    });

    it('verifies zero raw pixel typography utilities (text-[10px], text-[11px]) outside tokens.ts in components', () => {
      const componentFiles = getAllProductionSourceFiles(path.join(rootDir, 'src/components'));
      const violations: string[] = [];

      componentFiles.forEach((file) => {
        const content = fs.readFileSync(file, 'utf8');
        if (/text-\[1[01]px\]/.test(content)) {
          violations.push(path.relative(rootDir, file));
        }
      });

      expect(violations, `Found raw typography utilities in components: ${violations.join(', ')}`).toEqual([]);
    });

    it('verifies zero hard-coded 44px touch-target utilities in component source files', () => {
      const componentFiles = getAllProductionSourceFiles(path.join(rootDir, 'src/components'));
      const violations: string[] = [];

      componentFiles.forEach((file) => {
        const content = fs.readFileSync(file, 'utf8');
        if (content.includes('min-h-[44px]') || content.includes('min-w-[44px]')) {
          violations.push(path.relative(rootDir, file));
        }
      });

      expect(violations, `Found hard-coded touch-target utilities in: ${violations.join(', ')}. Use CONTROL_HEIGHT.touchTarget or Button size="icon" instead.`).toEqual([]);
    });

    it('verifies Card keyboard-event contract: Enter on keydown, Space on keyup, preventDefault, and role scoping', () => {
      let callCount = 0;
      let receivedArg: any = 'INITIAL_STATE';
      let consumerKeyDownFired = false;
      let consumerKeyUpFired = false;

      const handleClick = (e?: React.MouseEvent<HTMLDivElement>) => {
        callCount++;
        receivedArg = e;
      };

      const handleCustomKeyDown = () => {
        consumerKeyDownFired = true;
      };
      const handleCustomKeyUp = () => {
        consumerKeyUpFired = true;
      };

      // 1. Actionable Card with consumer handlers and custom data props
      act(() => {
        root.render(
          React.createElement(
            Card,
            {
              onClick: handleClick,
              onKeyDown: handleCustomKeyDown,
              onKeyUp: handleCustomKeyUp,
              'data-testid': 'custom-card',
              className: 'custom-class'
            },
            React.createElement('span', null, 'Clickable Card')
          )
        );
      });

      const cardEl = container.firstElementChild as HTMLDivElement;
      expect(cardEl).toBeTruthy();
      expect(cardEl.getAttribute('role')).toBe('button');
      expect(cardEl.getAttribute('tabindex')).toBe('0');
      expect(cardEl.getAttribute('data-testid')).toBe('custom-card');
      expect(cardEl.classList.contains('custom-class')).toBe(true);

      // Enter key activation: activates on keydown, no fake React.MouseEvent passed
      act(() => {
        cardEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(callCount).toBe(1);
      expect(consumerKeyDownFired).toBe(true);
      expect(receivedArg).toBeUndefined();

      // Enter key repeat: native button behavior triggers repeat clicks when Enter is held
      act(() => {
        cardEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
      });
      expect(callCount).toBe(2);

      // Space keydown: prevents scroll, forwards consumer onKeyDown, does NOT activate immediately
      consumerKeyDownFired = false;
      receivedArg = 'INITIAL_STATE';
      let defaultPrevented = false;
      act(() => {
        const ev = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
        cardEl.dispatchEvent(ev);
        defaultPrevented = ev.defaultPrevented;
      });
      expect(defaultPrevented).toBe(true); // Space keydown prevented default page scroll
      expect(consumerKeyDownFired).toBe(true);
      expect(callCount).toBe(2); // No activation on Space keydown

      // Space key repeat: holding Space does NOT activate
      act(() => {
        cardEl.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true }));
      });
      expect(callCount).toBe(2);

      // Space keyup: activates on keyup, forwards consumer onKeyUp, calls onClick without fabricated event
      act(() => {
        cardEl.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(3);
      expect(consumerKeyUpFired).toBe(true);
      expect(receivedArg).toBeUndefined();

      // Native mouse click: passes the real MouseEvent
      act(() => {
        cardEl.click();
      });
      expect(callCount).toBe(4);
      expect(receivedArg).toBeDefined();

      // Consumer event cancellation on Enter keydown: calling preventDefault cancels activation
      const cancellingKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        e.preventDefault();
      };
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick, onKeyDown: cancellingKeyDown },
            'Cancelled Card'
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // Consumer event cancellation on Space keyup: calling preventDefault cancels activation
      const cancellingKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
        e.preventDefault();
      };
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick, onKeyUp: cancellingKeyUp },
            'Cancelled Space Card'
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // After Space keyup cancellation, verify a fresh Space press/release activates cleanly (proves no stale state)
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick },
            'Fresh Space Card'
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(1);

      // Focus loss (blur/focusout) cancels pending Space activation
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick },
            'Blur Cancel Card'
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        container.firstElementChild?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // Same-mounted-instance dynamic role transition:
      // Space keydown -> change role to region -> keyup -> restore button role -> fresh Space press.
      // Only the fresh press activates!
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick },
            'Dynamic Role Card'
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      });
      expect(callCount).toBe(0);
      // Change role to region on the same mounted element
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick, role: 'region' },
            'Dynamic Role Card'
          )
        );
      });
      // Keyup fires while role is region: must not activate and must clear stale space state
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);
      // Restore button role
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick },
            'Dynamic Role Card'
          )
        );
      });
      expect(callCount).toBe(0);
      // Fresh Space press: activates cleanly
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(1);

      // Same-mounted-instance dynamic actionability transition:
      // Space keydown -> remove onClick -> keyup -> restore onClick -> fresh Space press.
      // Only the fresh press activates!
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick },
            'Dynamic Actionable Card'
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      });
      expect(callCount).toBe(0);
      // Remove onClick on the same mounted element
      act(() => {
        root.render(
          React.createElement(
            Card,
            null,
            'Dynamic Actionable Card'
          )
        );
      });
      // Keyup fires while not actionable: must not activate and must clear stale space state
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);
      // Restore onClick
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick },
            'Dynamic Actionable Card'
          )
        );
      });
      expect(callCount).toBe(0);
      // Fresh Space press: activates cleanly
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(1);

      // Non-button custom role does NOT inherit button keyboard activation
      act(() => {
        root.render(
          React.createElement(
            Card,
            { onClick: handleClick, role: 'region' },
            'Region Card'
          )
        );
      });
      callCount = 0;
      const regionCard = container.firstElementChild as HTMLDivElement;
      expect(regionCard.getAttribute('role')).toBe('region');
      act(() => {
        regionCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        regionCard.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        regionCard.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // Non-actionable Card: no role="button", no tabIndex by default
      act(() => {
        root.render(
          React.createElement(
            Card,
            { variant: 'standard' },
            'Static Card'
          )
        );
      });
      const staticCard = container.firstElementChild as HTMLDivElement;
      expect(staticCard.getAttribute('role')).toBeNull();
      expect(staticCard.getAttribute('tabindex')).toBeNull();

      // Card selection semantics: variant="selected" does NOT automatically emit aria-selected
      act(() => {
        root.render(
          React.createElement(
            Card,
            { variant: 'selected' },
            'Visually Selected Static Card'
          )
        );
      });
      const selectedStaticCard = container.firstElementChild as HTMLDivElement;
      expect(selectedStaticCard.getAttribute('aria-selected')).toBeNull();
      expect(selectedStaticCard.getAttribute('role')).toBeNull();

      // Card with valid selectable role and explicit aria-selected
      act(() => {
        root.render(
          React.createElement(
            Card,
            { role: 'tab', 'aria-selected': true, tabIndex: 0 },
            'Tab Card'
          )
        );
      });
      const tabCard = container.firstElementChild as HTMLDivElement;
      expect(tabCard.getAttribute('role')).toBe('tab');
      expect(tabCard.getAttribute('aria-selected')).toBe('true');
    });

    it('verifies unused glow and warning shadow APIs are removed while Card retains left/top accents', () => {
      expect((SHADOW as Record<string, unknown>).accentGlowStyle).toBeUndefined();
      expect((SHADOW as Record<string, unknown>).emeraldGlow).toBeUndefined();
      expect((SHADOW as Record<string, unknown>).amberWarning).toBeUndefined();

      const cardSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/Card.tsx'), 'utf8');
      expect(cardSrc).not.toContain('accentGlowStyle');
      expect(cardSrc).not.toContain("'glow'");

      const analyticsSrc = fs.readFileSync(path.join(rootDir, 'src/components/AnalyticsView.tsx'), 'utf8');
      expect(analyticsSrc).not.toContain('accentGlowStyle');
      const analyticsDir = path.join(rootDir, 'src/components/analytics');
      for (const file of fs.readdirSync(analyticsDir)) {
        if (!file.endsWith('.tsx')) continue;
        const src = fs.readFileSync(path.join(analyticsDir, file), 'utf8');
        expect(src, `${file} must not use accentGlowStyle`).not.toContain('accentGlowStyle');
      }

      act(() => {
        root.render(
          React.createElement(
            Card,
            { accent: 'orange', accentVariant: 'left' },
            React.createElement('span', null, 'Left Accent Card')
          )
        );
      });
      const cardEl = container.firstElementChild as HTMLDivElement;
      expect(cardEl).toBeTruthy();
      expect(cardEl.className).toContain('border-l-4');
      expect(cardEl.style.boxShadow).toBe('');
    });

    it('verifies ListRow keyboard operability and accessible semantics', () => {
      let callCount = 0;
      let consumerKeyDownFired = false;
      let consumerKeyUpFired = false;
      const handleClick = () => { callCount++; };
      const handleKeyDown = () => { consumerKeyDownFired = true; };
      const handleKeyUp = () => { consumerKeyUpFired = true; };

      // 1. Normal clickable ListRow: role="button", tabIndex=0, does NOT emit aria-selected or aria-pressed
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick, onKeyDown: handleKeyDown, onKeyUp: handleKeyUp },
            React.createElement('span', null, 'Normal Clickable Row')
          )
        );
      });

      const rowEl = container.firstElementChild as HTMLDivElement;
      expect(rowEl).toBeTruthy();
      expect(rowEl.getAttribute('role')).toBe('button');
      expect(rowEl.getAttribute('tabindex')).toBe('0');
      expect(rowEl.getAttribute('aria-selected')).toBeNull();
      expect(rowEl.getAttribute('aria-pressed')).toBeNull();

      // Enter key activation: activates on keydown
      act(() => {
        rowEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(callCount).toBe(1);
      expect(consumerKeyDownFired).toBe(true);

      // Enter key repeat: native button behavior triggers repeat clicks when Enter is held
      act(() => {
        rowEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
      });
      expect(callCount).toBe(2);

      // Space keydown: prevents scroll on keydown, does NOT activate immediately
      consumerKeyDownFired = false;
      let defaultPrevented = false;
      act(() => {
        const ev = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
        rowEl.dispatchEvent(ev);
        defaultPrevented = ev.defaultPrevented;
      });
      expect(defaultPrevented).toBe(true); // Space keydown prevented default page scroll
      expect(consumerKeyDownFired).toBe(true);
      expect(callCount).toBe(2); // No activation on Space keydown

      // Space key repeat: holding Space does NOT activate
      act(() => {
        rowEl.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true }));
      });
      expect(callCount).toBe(2);

      // Space keyup: activates on keyup
      act(() => {
        rowEl.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(3);
      expect(consumerKeyUpFired).toBe(true);

      // Consumer event cancellation on Enter keydown: calling preventDefault cancels activation
      const cancellingKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        e.preventDefault();
      };
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick, onKeyDown: cancellingKeyDown },
            React.createElement('span', null, 'Cancelled Row')
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // Consumer event cancellation on Space keydown: calling preventDefault cancels activation on keyup
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick, onKeyDown: cancellingKeyDown },
            React.createElement('span', null, 'Cancelled Space Down Row')
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // Consumer event cancellation on Space keyup: calling preventDefault cancels activation
      const cancellingKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
        e.preventDefault();
      };
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick, onKeyUp: cancellingKeyUp },
            React.createElement('span', null, 'Cancelled Space Row')
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // After Space keyup cancellation, verify a fresh Space press/release activates cleanly (proves no stale state)
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick },
            React.createElement('span', null, 'Fresh Space Row')
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(1);

      // Focus loss (blur/focusout) cancels pending Space activation
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick },
            React.createElement('span', null, 'Blur Cancel Row')
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        container.firstElementChild?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // Same-mounted-instance dynamic role transition:
      // Space keydown -> change role to region -> keyup -> restore button role -> fresh Space press.
      // Only the fresh press activates!
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick },
            React.createElement('span', null, 'Dynamic Role Row')
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      });
      expect(callCount).toBe(0);
      // Change role to region on the same mounted element
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick, role: 'region' },
            React.createElement('span', null, 'Dynamic Role Row')
          )
        );
      });
      // Keyup fires while role is region: must not activate and must clear stale space state
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);
      // Restore button role
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick },
            React.createElement('span', null, 'Dynamic Role Row')
          )
        );
      });
      expect(callCount).toBe(0);
      // Fresh Space press: activates cleanly
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(1);

      // Same-mounted-instance dynamic actionability transition:
      // Space keydown -> remove onClick -> keyup -> restore onClick -> fresh Space press.
      // Only the fresh press activates!
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick },
            React.createElement('span', null, 'Dynamic Actionable Row')
          )
        );
      });
      callCount = 0;
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      });
      expect(callCount).toBe(0);
      // Remove onClick on the same mounted element
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            null,
            React.createElement('span', null, 'Dynamic Actionable Row')
          )
        );
      });
      // Keyup fires while not actionable: must not activate and must clear stale space state
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);
      // Restore onClick
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick },
            React.createElement('span', null, 'Dynamic Actionable Row')
          )
        );
      });
      expect(callCount).toBe(0);
      // Fresh Space press: activates cleanly
      act(() => {
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        container.firstElementChild?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(1);

      // Non-button custom role does NOT inherit button keyboard activation
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick, role: 'region' },
            React.createElement('span', null, 'Region Row')
          )
        );
      });
      callCount = 0;
      const regionRow = container.firstElementChild as HTMLDivElement;
      expect(regionRow.getAttribute('role')).toBe('region');
      act(() => {
        regionRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        regionRow.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        regionRow.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(callCount).toBe(0);

      // 2. Toggle-style ListRow: exposes aria-pressed without aria-selected
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: handleClick, 'aria-pressed': true },
            React.createElement('span', null, 'Toggled Row')
          )
        );
      });
      const toggledRow = container.firstElementChild as HTMLDivElement;
      expect(toggledRow.getAttribute('role')).toBe('button');
      expect(toggledRow.getAttribute('aria-pressed')).toBe('true');
      expect(toggledRow.getAttribute('aria-selected')).toBeNull();

      // 3. Selectable ListRow: role="option" with selected={true} exposes aria-selected="true" without aria-pressed
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { role: 'option', selected: true, onClick: handleClick },
            React.createElement('span', null, 'Option Row')
          )
        );
      });
      const optionRow = container.firstElementChild as HTMLDivElement;
      expect(optionRow.getAttribute('role')).toBe('option');
      expect(optionRow.getAttribute('aria-selected')).toBe('true');
      expect(optionRow.getAttribute('aria-pressed')).toBeNull();

      // 4. Non-actionable ListRow: no role, no tabIndex, no aria-selected, no aria-pressed
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            null,
            React.createElement('span', null, 'Static Row')
          )
        );
      });
      const staticRow = container.firstElementChild as HTMLDivElement;
      expect(staticRow.getAttribute('role')).toBeNull();
      expect(staticRow.getAttribute('tabindex')).toBeNull();
      expect(staticRow.getAttribute('aria-selected')).toBeNull();
      expect(staticRow.getAttribute('aria-pressed')).toBeNull();
    });

    it('verifies actual component transition compositions across Card and ListRow variants', () => {
      // 1. Standard actionable Card: cursor-pointer and focus visible, but no hover/active scale transitions
      act(() => {
        root.render(
          React.createElement(
            Card,
            { variant: 'standard', onClick: () => {} },
            'Standard Actionable Card'
          )
        );
      });
      const stdCard = container.firstElementChild as HTMLDivElement;
      expect(stdCard.className).toContain('cursor-pointer');
      expect(stdCard.className).toContain('focus-visible:ring-2');
      expect(stdCard.className).not.toContain('transition-');
      expect(stdCard.className).not.toContain('active:scale-');

      // 2. Interactive Card (actionable): hover colors and TRANSITION.interactive without press-scaling
      act(() => {
        root.render(
          React.createElement(
            Card,
            { variant: 'interactive', onClick: () => {} },
            'Interactive Card'
          )
        );
      });
      const interactiveCard = container.firstElementChild as HTMLDivElement;
      expect(interactiveCard.className).toContain('transition-[background-color,border-color,color]');
      expect(interactiveCard.className).not.toContain('transition-[background-color,border-color,color,transform]');
      expect(interactiveCard.className).toContain('duration-[160ms]');
      expect(interactiveCard.className).toContain('motion-reduce:transition-none');
      expect(interactiveCard.className).toContain('hover:bg-zinc-800/60');
      expect(interactiveCard.className).toContain('hover:text-white');
      expect(interactiveCard.className).not.toContain('active:scale-');

      // 3. Interactive + hoverable Card: TRANSITION.interactive without press-scaling
      act(() => {
        root.render(
          React.createElement(
            Card,
            { variant: 'interactive', hoverable: true, onClick: () => {} },
            'Interactive Hoverable Card'
          )
        );
      });
      const interactiveHoverableCard = container.firstElementChild as HTMLDivElement;
      expect(interactiveHoverableCard.className).toContain('transition-[background-color,border-color,color]');
      expect(interactiveHoverableCard.className).toContain('duration-[160ms]');
      expect(interactiveHoverableCard.className).toContain('motion-reduce:transition-none');
      expect(interactiveHoverableCard.className).toContain('hover:bg-zinc-800/60');
      expect(interactiveHoverableCard.className).toContain('hover:text-white');
      expect(interactiveHoverableCard.className).not.toContain('active:scale-');

      // 4. Clickable ListRow: TRANSITION.interactive and hover states without press-scaling
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            { onClick: () => {} },
            React.createElement('span', null, 'Clickable Row')
          )
        );
      });
      const clickableRow = container.firstElementChild as HTMLDivElement;
      expect(clickableRow.className).toContain('transition-[background-color,border-color,color]');
      expect(clickableRow.className).not.toContain('transition-[background-color,border-color,color,transform]');
      expect(clickableRow.className).toContain('duration-[160ms]');
      expect(clickableRow.className).toContain('motion-reduce:transition-none');
      expect(clickableRow.className).toContain('hover:bg-zinc-800/60');
      expect(clickableRow.className).toContain('hover:text-white');
      expect(clickableRow.className).not.toContain('active:scale-');
      expect(clickableRow.className).toContain('cursor-pointer');

      // 5. Non-clickable ListRow: TRANSITION.interactive, no active scale, no cursor-pointer
      act(() => {
        root.render(
          React.createElement(
            ListRow,
            null,
            React.createElement('span', null, 'Non-clickable Row')
          )
        );
      });
      const nonClickableRow = container.firstElementChild as HTMLDivElement;
      expect(nonClickableRow.className).toContain('transition-[background-color,border-color,color]');
      expect(nonClickableRow.className).not.toContain('transition-[background-color,border-color,color,transform]');
      expect(nonClickableRow.className).toContain('duration-[160ms]');
      expect(nonClickableRow.className).toContain('motion-reduce:transition-none');
      expect(nonClickableRow.className).not.toContain('active:scale-');
      expect(nonClickableRow.className).not.toContain('cursor-pointer');
    });

    it('verifies Calendar rendered behavior: accessible labels, today state, disabled adjacent dates, and visible focus', () => {
      const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);
      // Create a mock log with completed sets to test status label in aria-label
      const mockLog: SessionLog = makeTestSessionLog({
        id: 'test-log-today',
        date: format(new Date(), 'yyyy-MM-dd'),
        routineId: 'push-a',
        routineSnapshot: { name: 'Push A', type: 'push' },
        complete: true,
        durationMinutes: 45,
        sets: {
          'bench-press': [{ id: 's1', reps: '8', weight: '80', done: true }]
        }
      });
      const mockIndex = buildFitnessIndex([mockLog], defsMap);

      act(() => {
        root.render(
          React.createElement(
            FitnessContext.Provider,
            { value: { routines: [], activeProgram: null } as any },
            React.createElement(
              FitnessDerivedContext.Provider,
              {
                value: {
                  index: mockIndex,
                  routineMap: new Map(),
                  workoutMap: new Map(),
                  coreWorkoutByCycleDayMap: new Map(),
                  getCycleDayForDate: () => 1,
                  resolveExerciseMeta: () => null,
                } as any,
              },
              React.createElement(Calendar, null)
            )
          )
        );
      });

      // Query only calendar day buttons (excluding navigation buttons)
      const dayButtons = Array.from(container.querySelectorAll('button[data-testid^="calendar-day-"]')) as HTMLButtonElement[];
      expect(dayButtons.length).toBeGreaterThanOrEqual(28);

      // 1. Assert rendered calendar contains at least one adjacent-month cell and ALL such cells are disabled with opacity-20
      const disabledDateCells = Array.from(container.querySelectorAll('button[data-testid^="calendar-day-"]:disabled')) as HTMLButtonElement[];
      expect(disabledDateCells.length).toBeGreaterThan(0);
      disabledDateCells.forEach((cell) => {
        expect(cell.disabled).toBe(true);
        expect(cell.classList.contains('opacity-20')).toBe(true);
        expect(cell.classList.contains('pointer-events-none')).toBe(true);
      });

      // 2. Accessible label contract: each date label contains full date format ("MMMM d, yyyy")
      // and includes status label when one exists
      dayButtons.forEach((btn) => {
        const ariaLabel = btn.getAttribute('aria-label');
        expect(ariaLabel).toBeTruthy();
        expect(ariaLabel).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}/);
      });

      // Verify that today's date cell includes full date and the status label (from mockLog)
      const todayBtn = container.querySelector('button[aria-current="date"]') as HTMLButtonElement;
      expect(todayBtn).toBeTruthy();
      expect(todayBtn.getAttribute('aria-label')).toBe(`${format(new Date(), 'MMMM d, yyyy')}, push`);

      // 3. Assert today and selected states independently:
      // When initially rendered: today is NOT selected
      expect(todayBtn.getAttribute('aria-current')).toBe('date');
      expect(todayBtn.getAttribute('aria-pressed')).toBe('false');

      // When another date is selected:
      const nonTodayActiveBtn = dayButtons.find((btn) => !btn.disabled && btn !== todayBtn);
      expect(nonTodayActiveBtn).toBeTruthy();
      if (nonTodayActiveBtn) {
        act(() => {
          nonTodayActiveBtn.click();
        });
        expect(nonTodayActiveBtn.getAttribute('aria-pressed')).toBe('true');
        expect(nonTodayActiveBtn.getAttribute('aria-current')).toBeNull();
        expect(todayBtn.getAttribute('aria-current')).toBe('date');
        expect(todayBtn.getAttribute('aria-pressed')).toBe('false');
      }

      // When today is also selected:
      act(() => {
        todayBtn.click();
      });
      expect(todayBtn.getAttribute('aria-current')).toBe('date');
      expect(todayBtn.getAttribute('aria-pressed')).toBe('true');

      // 4. Contract guards for touch targets and focus tokens (documenting JSDOM test bounds)
      // Note: JSDOM verifies applied class tokens but cannot measure physical display pixels, focus-ring geometry, or native Android touch targets.
      dayButtons.forEach((btn) => {
        expect(btn.classList.contains('min-h-[44px]')).toBe(true);
        expect(btn.classList.contains('min-w-[44px]')).toBe(true);
        expect(btn.classList.contains('focus-visible:ring-2')).toBe(true);
      });

      // Future month navigation button is disabled
      const nextMonthBtn = container.querySelector('button[aria-label="Cannot browse future months"]') as HTMLButtonElement;
      expect(nextMonthBtn).toBeTruthy();
      expect(nextMonthBtn.disabled).toBe(true);
    });

    it('verifies real SessionView and HistoryView input regions preserve numeric entry, callbacks, and narrow set grid', async () => {
      const mockWorkout: Routine = makeTestRoutine({
        id: 'push-a',
        name: 'Push Protocol Alpha',
        badge: 'PUSH A',
        type: 'push',
        exerciseAssignments: [
          makeTestRoutineExercise({
            id: 'bench-press',
            prescribedSets: 3,
            prescribedReps: '5-8',
            exerciseDefinitionId: 'bench-press',
          }),
        ],
      });

      const testDefs = [
        makeTestExercise({ id: 'bench-press', name: 'Barbell Bench Press', target: 'Chest' }),
        ...INITIAL_EXERCISE_DEFINITIONS,
      ];
      const defsMap = createExerciseDefinitionMap(testDefs);
      const mockIndex = buildFitnessIndex([], defsMap);

      const mockFitnessContextValue = {
        routines: [mockWorkout],
        activeProgram: null,
        exerciseDefinitions: testDefs,
        appState: makeTestAppState({ cycleStart: '2026-10-25' }),
        addLog: vi.fn(),
        updateCycleStart: vi.fn(),
        activeSession: null,
        startActiveSession: vi.fn(),
        updateActiveSessionSets: vi.fn(),
        clearActiveSession: vi.fn(),
        user: null,
      };

      await act(async () => {
        root.render(
          React.createElement(
            FitnessContext.Provider,
            { value: mockFitnessContextValue as any },
            React.createElement(
              FitnessDerivedContext.Provider,
              {
                value: {
                  index: mockIndex,
                  getLatestForExercise: () => null,
                  getLatestForAssignment: () => null,
                  getWeightPRForExercise: () => null,
                  getE1RMPRForExercise: () => null,
                  getHistoryForExercise: () => [],
                } as any,
              },
              React.createElement(
                ConfirmContext.Provider,
                { value: { confirm: vi.fn().mockResolvedValue(true) } as any },
                React.createElement(SessionView, { routineId: 'push-a', onExit: vi.fn() })
              )
            )
          )
        );
      });

      // 1. Real SessionView inputs verification
      const inputs = Array.from(container.querySelectorAll('input[type="number"]')) as HTMLInputElement[];
      expect(inputs.length).toBeGreaterThanOrEqual(2);

      const weightInput = inputs[0];
      const repsInput = inputs[1];

      // Verify accessible labels and placeholder
      expect(weightInput.getAttribute('aria-label')).toBe('Set 1 weight');
      expect(weightInput.placeholder).toBe('kg');
      expect(weightInput.getAttribute('inputmode')).toBe('decimal');

      expect(repsInput.getAttribute('aria-label')).toBe('Set 1 reps');
      expect(repsInput.placeholder).toBe('reps');
      expect(repsInput.getAttribute('inputmode')).toBe('numeric');

      // Verify narrow set-entry grid structure
      const gridContainer = weightInput.closest('.grid');
      expect(gridContainer).toBeTruthy();
      expect(gridContainer?.className).toContain('grid-cols-[40px_1fr_1fr_60px_45px]');

      // Exercise numeric value change callback in the real SessionView
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(weightInput, '85');
        weightInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(weightInput.value).toBe('85');
      // Assert actual callback propagation to updateActiveSessionSets
      const latestCallWeight = mockFitnessContextValue.updateActiveSessionSets.mock.calls.at(-1)?.[0];
      expect(latestCallWeight).toBeDefined();
      expect(latestCallWeight['bench-press'][0].weight).toBe('85');
      // Standard input does not have extreme warning classes
      expect(weightInput.className).not.toContain('border-amber-500/80');
      expect(weightInput.className).not.toContain('text-amber-400');

      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(repsInput, '6');
        repsInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(repsInput.value).toBe('6');
      // Assert actual callback propagation to updateActiveSessionSets
      const latestCallReps = mockFitnessContextValue.updateActiveSessionSets.mock.calls.at(-1)?.[0];
      expect(latestCallReps).toBeDefined();
      expect(latestCallReps['bench-press'][0].reps).toBe('6');
      // Standard input does not have extreme warning classes
      expect(repsInput.className).not.toContain('border-amber-500/80');
      expect(repsInput.className).not.toContain('text-amber-400');

      // Extreme weight value (>500kg) triggers warning classes and propagates state
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(weightInput, '550');
        weightInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(weightInput.value).toBe('550');
      const latestCallExtW = mockFitnessContextValue.updateActiveSessionSets.mock.calls.at(-1)?.[0];
      expect(latestCallExtW['bench-press'][0].weight).toBe('550');
      expect(weightInput.className).toContain('border-amber-500/80');
      expect(weightInput.className).toContain('text-amber-400');

      // Return weight to normal: verify warning state is removed again when value returns to normal
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(weightInput, '90');
        weightInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(weightInput.value).toBe('90');
      const latestCallNormW = mockFitnessContextValue.updateActiveSessionSets.mock.calls.at(-1)?.[0];
      expect(latestCallNormW['bench-press'][0].weight).toBe('90');
      expect(weightInput.className).not.toContain('border-amber-500/80');
      expect(weightInput.className).not.toContain('text-amber-400');

      // Extreme reps value (>100 reps) triggers warning classes and propagates state
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(repsInput, '120');
        repsInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(repsInput.value).toBe('120');
      const latestCallExtR = mockFitnessContextValue.updateActiveSessionSets.mock.calls.at(-1)?.[0];
      expect(latestCallExtR['bench-press'][0].reps).toBe('120');
      expect(repsInput.className).toContain('border-amber-500/80');
      expect(repsInput.className).toContain('text-amber-400');

      // Return reps to normal: verify warning state is removed again when value returns to normal
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(repsInput, '8');
        repsInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(repsInput.value).toBe('8');
      const latestCallNormR = mockFitnessContextValue.updateActiveSessionSets.mock.calls.at(-1)?.[0];
      expect(latestCallNormR['bench-press'][0].reps).toBe('8');
      expect(repsInput.className).not.toContain('border-amber-500/80');
      expect(repsInput.className).not.toContain('text-amber-400');

      // 2. Supplementary source-level contract checks for SessionView and HistoryView
      const sessionSrc = [
        path.join(rootDir, 'src/components/SessionView.tsx'),
        ...fs.readdirSync(path.join(rootDir, 'src/components/session'))
          .filter((f) => f.endsWith('.tsx'))
          .map((f) => path.join(rootDir, 'src/components/session', f)),
      ].map((p) => fs.readFileSync(p, 'utf8')).join('\n');
      expect(sessionSrc).toContain('<Input');
      expect(sessionSrc).not.toContain('placeholder:text-zinc-850');
      expect(sessionSrc).not.toContain('<input\n                          type="number"');

      const historySrc = fs.readFileSync(path.join(rootDir, 'src/components/HistoryView.tsx'), 'utf8');
      expect(historySrc).toContain('<Input');
      expect(historySrc).not.toContain('<input\n                                              type="number"');
    });

    it('renders and verifies real HistoryView editing region inputs, validation, and save callback propagation', async () => {
      const mockWorkout: Routine = makeTestRoutine({
        id: 'push-a',
        name: 'Push Protocol Alpha',
        badge: 'PUSH A',
        type: 'push',
        exerciseAssignments: [
          makeTestRoutineExercise({
            id: 'bench-press',
            prescribedSets: 3,
            prescribedReps: '5-8',
            exerciseDefinitionId: 'bench-press',
          }),
        ],
      });

      const mockHistoricalLog: SessionLog = makeTestSessionLog({
        id: 'history-log-1',
        date: '2026-10-25',
        routineId: 'push-a',
        routineSnapshot: { name: 'Push Protocol Alpha', type: 'push' },
        complete: true,
        durationMinutes: 45,
        sets: {
          'bench-press': [
            { id: 'h-s1', reps: '8', weight: '80', done: true }
          ]
        }
      });

      const mockAddLog = vi.fn().mockResolvedValue({
        success: true,
        localPersisted: true,
        cloudPersisted: false,
        cloudAttempted: false,
      });
      const mockDeleteLog = vi.fn().mockResolvedValue(undefined);

      const historyDefs = [
        makeTestExercise({ id: 'bench-press', name: 'Barbell Bench Press', target: 'Chest' }),
        ...INITIAL_EXERCISE_DEFINITIONS,
      ];

      const mockHistoryFitnessContext = {
        logs: { 'history-log-1': mockHistoricalLog },
        routines: [mockWorkout],
        activeProgram: null,
        exerciseDefinitions: historyDefs,
        appState: makeTestAppState({ cycleStart: '2026-10-25' }),
        addLog: mockAddLog,
        deleteLog: mockDeleteLog,
        updateCycleStart: vi.fn(),
        activeSession: null,
        startActiveSession: vi.fn(),
        updateActiveSessionSets: vi.fn(),
        clearActiveSession: vi.fn(),
        user: null,
      };

      const historyDefsMap = createExerciseDefinitionMap(historyDefs);
      const historyIndex = buildFitnessIndex([mockHistoricalLog], historyDefsMap);

      const mockHistoryDerivedContext = {
        sortedLogs: [mockHistoricalLog],
        routineMap: new Map([[mockWorkout.id, mockWorkout]]),
        workoutMap: new Map([[mockWorkout.id, mockWorkout]]),
        index: historyIndex,
        prEvents: [],
        getStrengthTrendForRange: () => [],
        getVolumeForRange: () => [],
      };

      await act(async () => {
        root.render(
          React.createElement(
            FitnessContext.Provider,
            { value: mockHistoryFitnessContext as any },
            React.createElement(
              FitnessDerivedContext.Provider,
              { value: mockHistoryDerivedContext as any },
              React.createElement(
                ConfirmContext.Provider,
                { value: { confirm: vi.fn().mockResolvedValue(true) } as any },
                React.createElement(HistoryView, { initialDate: '2026-10-25' })
              )
            )
          )
        );
      });

      // 1. Open the session editor by clicking "Edit session logs"
      const editButton = container.querySelector('button[aria-label="Edit session logs"]') as HTMLButtonElement;
      expect(editButton).toBeTruthy();
      await act(async () => {
        editButton.click();
      });

      // 2. Query rendered editing inputs
      const weightInput = container.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
      const repsInput = container.querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
      expect(weightInput).toBeTruthy();
      expect(repsInput).toBeTruthy();
      expect(weightInput.value).toBe('80');
      expect(repsInput.value).toBe('8');

      // 3. Edit weight through the real input and verify controlled rerender
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(weightInput, '85');
        weightInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(weightInput.value).toBe('85');
      expect(weightInput.className).not.toContain('border-amber-500');

      // 4. Edit reps through the real input and verify controlled rerender
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(repsInput, '10');
        repsInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(repsInput.value).toBe('10');
      expect(repsInput.className).not.toContain('border-amber-500');

      // 5. Test extreme weight input (>500kg) triggers extreme warning styling
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(weightInput, '550');
        weightInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(weightInput.value).toBe('550');
      expect(weightInput.className).toContain('border-amber-500');
      expect(weightInput.className).toContain('text-amber-400');

      // Return weight to normal: verify warning styling is removed
      act(() => {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(weightInput, '85');
        weightInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(weightInput.value).toBe('85');
      expect(weightInput.className).not.toContain('border-amber-500');
      expect(weightInput.className).not.toContain('text-amber-400');

      // 6. Test verification checkbox and save propagation
      const verifyCheckbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
      expect(verifyCheckbox).toBeTruthy();
      expect(verifyCheckbox.checked).toBe(false);

      const confirmButton = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Confirm Modifications')
      ) as HTMLButtonElement;
      expect(confirmButton).toBeTruthy();
      expect(confirmButton.disabled).toBe(true);

      // Checking verification enables the save button
      act(() => {
        verifyCheckbox.click();
      });
      expect(verifyCheckbox.checked).toBe(true);
      expect(confirmButton.disabled).toBe(false);

      // Confirm modifications: invokes addLog callback with updated log data
      await act(async () => {
        confirmButton.click();
      });

      expect(mockAddLog).toHaveBeenCalledTimes(1);
      expect(mockAddLog).toHaveBeenCalledWith(
        'history-log-1',
        expect.objectContaining({
          id: 'history-log-1',
          sets: expect.objectContaining({
            'bench-press': [
              expect.objectContaining({
                weight: '85',
                reps: '10',
              }),
            ],
          }),
        })
      );
    });
  });

  describe('17. Refined Screen Accessibility, Hierarchy & Non-Nested Interactive Contracts', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('verifies SessionView Finish button accessible name, native expandable ExerciseCard headers, sibling Coach Tip button, and 44px controls', async () => {
      const mockWorkout: Routine = makeTestRoutine({
        id: 'push-a',
        name: 'Push Protocol Alpha',
        badge: 'PUSH A',
        type: 'push',
        exerciseAssignments: [
          makeTestRoutineExercise({ id: 'bench-press', order: 0, prescribedSets: 2, prescribedReps: '5-8', exerciseDefinitionId: 'bench-press' }),
          makeTestRoutineExercise({ id: 'incline-db-press', order: 1, prescribedSets: 2, prescribedReps: '8-10', exerciseDefinitionId: 'incline-db-press' }),
        ],
      });

      const sessionDefs = [
        makeTestExercise({ id: 'bench-press', name: 'Barbell Bench Press', target: 'Chest' }),
        makeTestExercise({ id: 'incline-db-press', name: 'Incline DB Press', target: 'Upper Chest' }),
        ...INITIAL_EXERCISE_DEFINITIONS,
      ];
      const defsMap = createExerciseDefinitionMap(sessionDefs);
      const mockIndex = buildFitnessIndex([], defsMap);

      await act(async () => {
        root.render(
          React.createElement(
            FitnessContext.Provider,
            {
              value: {
                routines: [mockWorkout],
                activeProgram: null,
                exerciseDefinitions: sessionDefs,
                appState: makeTestAppState({ cycleStart: '2026-10-25' }),
                addLog: vi.fn(),
                updateCycleStart: vi.fn(),
                activeSession: null,
                startActiveSession: vi.fn(),
                updateActiveSessionSets: vi.fn(),
                clearActiveSession: vi.fn(),
                user: null,
              } as any,
            },
            React.createElement(
              FitnessDerivedContext.Provider,
              {
                value: {
                  index: mockIndex,
                  getLatestForExercise: () => null,
                  getLatestForAssignment: () => null,
                  getWeightPRForExercise: () => null,
                  getE1RMPRForExercise: () => null,
                  getHistoryForExercise: () => [],
                } as any,
              },
              React.createElement(
                ConfirmContext.Provider,
                { value: { confirm: vi.fn().mockResolvedValue(true) } as any },
                React.createElement(SessionView, { routineId: 'push-a', onExit: vi.fn() })
              )
            )
          )
        );
      });

      // 1. Finish button exposes explicit accessible name and enforces 44px minimum hit area
      const finishBtn = container.querySelector('button[aria-label="Finish Session"]') as HTMLButtonElement;
      expect(finishBtn).toBeTruthy();
      expect(finishBtn.classList.contains('min-h-[44px]')).toBe(true);
      expect(finishBtn.classList.contains('min-w-[44px]')).toBe(true);

      // 2. Expandable exercise headers are native <button type="button"> elements with aria-expanded & aria-controls
      const expandButtons = Array.from(
        container.querySelectorAll('button[aria-expanded][aria-controls^="exercise-panel-"]')
      ) as HTMLButtonElement[];
      expect(expandButtons.length).toBe(2);

      // First exercise auto-expanded; second collapsed
      const firstToggle = expandButtons[0];
      const secondToggle = expandButtons[1];
      expect(firstToggle.getAttribute('aria-expanded')).toBe('true');
      expect(secondToggle.getAttribute('aria-expanded')).toBe('false');
      expect(container.querySelector(`#${firstToggle.getAttribute('aria-controls')}`)).toBeTruthy();
      expect(container.querySelector(`#${secondToggle.getAttribute('aria-controls')}`)).toBeNull();

      // Clicking second toggle expands it, connects aria-controls, and collapses the first (allow 160ms exit to finish)
      await act(async () => {
        secondToggle.click();
      });
      expect(firstToggle.getAttribute('aria-expanded')).toBe('false');
      expect(secondToggle.getAttribute('aria-expanded')).toBe('true');
      expect(container.querySelector(`#${secondToggle.getAttribute('aria-controls')}`)).toBeTruthy();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 260));
      });
      expect(container.querySelector(`#${firstToggle.getAttribute('aria-controls')}`)).toBeNull();

      // 3. Coach tip button lives strictly inside the expanded card (never on collapsed cards, never nested inside expandable button) and is >= 44px
      const coachTipButtons = Array.from(
        container.querySelectorAll('button[aria-label="Get Coach tip"]')
      ) as HTMLButtonElement[];
      expect(coachTipButtons.length).toBe(1);
      coachTipButtons.forEach((btn) => {
        expect(btn.closest('button[aria-expanded]')).toBeNull();
        expect(btn.closest(`#${secondToggle.getAttribute('aria-controls')}`)).toBeTruthy();
        expect(btn.classList.contains('min-h-[44px]')).toBe(true);
        expect(btn.classList.contains('min-w-[44px]')).toBe(true);
      });
      expandButtons.forEach((toggleBtn) => {
        expect(toggleBtn.querySelector('button')).toBeNull();
        expect(toggleBtn.classList.contains('min-h-[44px]')).toBe(true);
      });

      // 4. Set completion & delete buttons enforce 44x44px hit targets
      const setDoneBtn = container.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
      const setDelBtn = container.querySelector('button[aria-label="Delete this set"]') as HTMLButtonElement;
      expect(setDoneBtn?.classList.contains('min-h-[44px]')).toBe(true);
      expect(setDoneBtn?.classList.contains('min-w-[44px]')).toBe(true);
      expect(setDelBtn?.classList.contains('min-h-[44px]')).toBe(true);
      expect(setDelBtn?.classList.contains('min-w-[44px]')).toBe(true);
    });

    it('verifies HistoryView native expandable rows, non-nested Edit/Purge buttons, flat card surface, and subsection title', async () => {
      const mockWorkout: Routine = makeTestRoutine({
        id: 'push-a',
        name: 'Push Protocol Alpha',
        badge: 'PUSH A',
        type: 'push',
        exerciseAssignments: [
          makeTestRoutineExercise({ id: 'bench-press', prescribedSets: 1, prescribedReps: '8', exerciseDefinitionId: 'bench-press' }),
        ],
      });

      const mockHistoricalLog: SessionLog = makeTestSessionLog({
        id: 'history-row-1',
        date: '2026-10-25',
        routineId: 'push-a',
        routineSnapshot: { name: 'Push Protocol Alpha', type: 'push' },
        complete: true,
        durationMinutes: 45,
        sets: {
          'bench-press': [{ id: 'h-s1', reps: '8', weight: '80', done: true }],
        },
      });

      const historyDefs = [
        makeTestExercise({ id: 'bench-press', name: 'Barbell Bench Press', target: 'Chest' }),
        ...INITIAL_EXERCISE_DEFINITIONS,
      ];
      const defsMap = createExerciseDefinitionMap(historyDefs);
      const historyIndex = buildFitnessIndex([mockHistoricalLog], defsMap);

      await act(async () => {
        root.render(
          React.createElement(
            FitnessContext.Provider,
            {
              value: {
                logs: { 'history-row-1': mockHistoricalLog },
                routines: [mockWorkout],
                activeProgram: null,
                exerciseDefinitions: historyDefs,
                appState: makeTestAppState({ cycleStart: '2026-10-25' }),
                addLog: vi.fn().mockResolvedValue(undefined),
                deleteLog: vi.fn().mockResolvedValue(undefined),
                updateCycleStart: vi.fn(),
                activeSession: null,
                startActiveSession: vi.fn(),
                updateActiveSessionSets: vi.fn(),
                clearActiveSession: vi.fn(),
                user: null,
              } as any,
            },
            React.createElement(
              FitnessDerivedContext.Provider,
              {
                value: {
                  sortedLogs: [mockHistoricalLog],
                  routineMap: new Map([[mockWorkout.id, mockWorkout]]),
                  workoutMap: new Map([[mockWorkout.id, mockWorkout]]),
                  index: historyIndex,
                  prEvents: [],
                  getStrengthTrendForRange: () => [],
                  getVolumeForRange: () => [],
                } as any,
              },
              React.createElement(
                ConfirmContext.Provider,
                { value: { confirm: vi.fn().mockResolvedValue(true) } as any },
                React.createElement(HistoryView, { initialDate: '2026-10-25' })
              )
            )
          )
        );
      });

      const toggleBtn = container.querySelector(
        'button[aria-expanded][aria-controls^="history-session-panel-"]'
      ) as HTMLButtonElement;
      expect(toggleBtn).toBeTruthy();
      expect(toggleBtn.tagName).toBe('BUTTON');
      expect(toggleBtn.querySelector('button')).toBeNull();
      expect(toggleBtn.classList.contains('min-h-[44px]')).toBe(true);

      const editBtn = container.querySelector('button[aria-label="Edit session logs"]') as HTMLButtonElement;
      const purgeBtn = container.querySelector('button[aria-label="Purge session"]') as HTMLButtonElement;
      expect(editBtn).toBeTruthy();
      expect(purgeBtn).toBeTruthy();
      expect(editBtn.closest('button[aria-expanded]')).toBeNull();
      expect(purgeBtn.closest('button[aria-expanded]')).toBeNull();
      expect(editBtn.classList.contains('min-h-[44px]')).toBe(true);
      expect(purgeBtn.classList.contains('min-h-[44px]')).toBe(true);

      // Repeated session heading uses TYPOGRAPHY.titleSubsection (text-lg), not titleSection (text-2xl)
      const sessionHeading = toggleBtn.querySelector('h3');
      expect(sessionHeading?.className).toContain('text-lg');
      expect(sessionHeading?.className).not.toContain('text-2xl');

      // Card surface remains flat (no shadow-md elevation)
      const cardWrapper = toggleBtn.closest('[class*="rounded-2xl"]') as HTMLElement;
      expect(cardWrapper?.className).not.toContain(SHADOW.elevation);

      // Toggle collapses and re-expands panel with matching aria-controls ID (initialDate auto-expands)
      const panelId = toggleBtn.getAttribute('aria-controls')!;
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
      expect(container.querySelector(`#${panelId}`)).toBeTruthy();
      await act(async () => {
        toggleBtn.click();
      });
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
      await act(async () => {
        toggleBtn.click();
      });
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
      expect(container.querySelector(`#${panelId}`)).toBeTruthy();
    });

    it('verifies Calendar embedded heading hierarchy uses section-level sizing and neutral eyebrow', () => {
      const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);
      const mockIndex = buildFitnessIndex([], defsMap);

      act(() => {
        root.render(
          React.createElement(
            FitnessContext.Provider,
            { value: { routines: [], activeProgram: null } as any },
            React.createElement(
              FitnessDerivedContext.Provider,
              {
                value: {
                  index: mockIndex,
                  routineMap: new Map(),
                  workoutMap: new Map(),
                  coreWorkoutByCycleDayMap: new Map(),
                  getCycleDayForDate: () => 1,
                  resolveExerciseMeta: () => null,
                } as any,
              },
              React.createElement(Calendar, null)
            )
          )
        );
      });

      const heading = container.querySelector('h2');
      expect(heading?.textContent).toBe('Calendar');
      expect(heading?.className).toContain('text-2xl');
      expect(heading?.className).not.toContain('text-3xl');
      expect(container.textContent).toContain('Schedule');
    });

    it('verifies WorkoutEditor and ExerciseEditor expose accessible native toggle buttons with aria-pressed and non-nested headers', () => {
      const editorDefs = [
        makeTestExercise({ id: 'bench-press', name: 'Barbell Bench Press', target: 'Chest', tags: ['compound'] }),
        ...INITIAL_EXERCISE_DEFINITIONS,
      ];
      const assignment = makeTestRoutineExercise({
        id: 'we-1',
        exerciseDefinitionId: 'bench-press',
        prescribedSets: 3,
        prescribedReps: '5-8',
        restSeconds: 120,
        tags: ['priority'],
      });
      const mockRoutine: Routine = makeTestRoutine({
        id: 'push-a',
        name: 'Push Protocol Alpha',
        badge: 'PUSH A',
        type: 'push',
        exerciseAssignments: [assignment],
      });

      act(() => {
        root.render(
          React.createElement(
            FitnessContext.Provider,
            {
              value: {
                routines: [mockRoutine],
                exerciseDefinitions: editorDefs,
                appState: makeTestAppState(),
                addExerciseDefinition: vi.fn(),
              } as any,
            },
            React.createElement(
              ConfirmContext.Provider,
              { value: { confirm: vi.fn().mockResolvedValue(true) } as any },
              React.createElement(WorkoutEditor, {
                routine: mockRoutine,
                allRoutines: [mockRoutine],
                onSaveRoutine: vi.fn(),
                onOpenExerciseEditor: vi.fn(),
                onBack: vi.fn(),
              })
            )
          )
        );
      });

      const expandHeaderBtn = container.querySelector('button[aria-expanded][aria-controls^="workout-ex-panel-"]') as HTMLButtonElement;
      expect(expandHeaderBtn).toBeTruthy();
      expect(expandHeaderBtn.querySelector('button')).toBeNull();
      expect(expandHeaderBtn.classList.contains('min-h-[44px]')).toBe(true);

      // Expand exercise details to inspect priority & daily toggle buttons
      act(() => {
        expandHeaderBtn.click();
      });
      const panelId = expandHeaderBtn.getAttribute('aria-controls')!;
      const panel = container.querySelector(`#${panelId}`);
      expect(panel).toBeTruthy();

      const pressedButtons = Array.from(panel!.querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[];
      expect(pressedButtons.length).toBeGreaterThanOrEqual(2);
      pressedButtons.forEach((btn) => {
        expect(btn.classList.contains('min-h-[44px]')).toBe(true);
      });

      const decBtn = panel!.querySelector('button[aria-label="Decrease sets"]') as HTMLButtonElement;
      const incBtn = panel!.querySelector('button[aria-label="Increase sets"]') as HTMLButtonElement;
      expect(decBtn?.querySelector('svg')).toBeTruthy();
      expect(incBtn?.querySelector('svg')).toBeTruthy();

      // Render ExerciseEditor and confirm tag toggle buttons expose aria-pressed and touch targets
      act(() => {
        root.render(
          React.createElement(
            ConfirmContext.Provider,
            { value: { confirm: vi.fn().mockResolvedValue(true) } as any },
            React.createElement(ExerciseEditor, {
              definition: editorDefs[0],
              assignment,
              routine: mockRoutine,
              allDefinitions: editorDefs,
              routines: [mockRoutine],
              onSaveDefinition: vi.fn(),
              onSaveAssignment: vi.fn(),
              onCancel: vi.fn(),
            })
          )
        );
      });

      const exDecBtn = container.querySelector('button[aria-label="Decrease sets"]') as HTMLButtonElement;
      const exIncBtn = container.querySelector('button[aria-label="Increase sets"]') as HTMLButtonElement;
      expect(exDecBtn?.querySelector('svg')).toBeTruthy();
      expect(exIncBtn?.querySelector('svg')).toBeTruthy();

      // Switch to Definition tab and confirm tag toggle buttons expose aria-pressed and touch targets
      const defTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Exercise Definition')
      ) as HTMLButtonElement;
      act(() => {
        defTabBtn?.click();
      });

      const tagToggleButtons = Array.from(container.querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[];
      expect(tagToggleButtons.length).toBeGreaterThanOrEqual(6);
      const compoundToggle = tagToggleButtons.find((b) => b.textContent?.includes('compound'));
      expect(compoundToggle?.getAttribute('aria-pressed')).toBe('true');
      tagToggleButtons.forEach((btn) => {
        expect(btn.classList.contains('min-h-[44px]')).toBe(true);
      });
    });

    it('verifies ExerciseCard does not treat empty sets as completed and AchievementCard renders flat without decorative glow', () => {
      act(() => {
        root.render(
          React.createElement(ExerciseCard, {
            ex: {
              id: 'bench-press',
              exerciseDefinitionId: 'bench-press',
              name: 'Barbell Bench Press',
              target: 'Chest',
              sets: 3,
              reps: '8',
            },
            workoutType: 'push',
            isLoadingAdvice: false,
            sets: [],
            getAiAdvice: vi.fn(),
            updateSet: vi.fn(),
            addSet: vi.fn(),
            deleteSet: vi.fn(),
            isExpanded: false,
            onToggleExpand: vi.fn(),
          })
        );
      });

      const cardRoot = container.firstElementChild as HTMLElement;
      expect(cardRoot.className).not.toContain('border-emerald-500/30');
      expect(container.textContent).toContain('0/3 Done');

      act(() => {
        root.render(
          React.createElement(AchievementCard, {
            title: 'Biggest Week Ever',
            value: '12.4k kg',
            subtitle: 'Week of Oct 19',
          })
        );
      });

      const achCard = container.firstElementChild as HTMLElement;
      expect(achCard.innerHTML).not.toContain('blur-3xl');
      expect(achCard.style.boxShadow).toBe('');
      expect(achCard.className).not.toContain(SHADOW.elevation);
    });
  });

  describe('18. Semantic Token Allowlist & Arbitrary Utility Enforcement', () => {
    const tokenScales: Record<string, Record<string, string>> = {
      SURFACE,
      BORDER,
      RADIUS,
      SPACING,
      SHADOW,
      TYPOGRAPHY,
      CONTROL_HEIGHT,
      TRANSITION,
      INTERACTIVE,
      FOCUS,
      GAP,
      STACK_SPACING,
      SEMANTIC_COLORS,
    };

    function getProductionSourceFiles(dir: string): string[] {
      const excluded = new Set(['node_modules', 'dist', 'dist-server', 'test', '__tests__', '__mocks__', 'fixtures']);
      let results: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!excluded.has(entry.name)) {
            results = results.concat(getProductionSourceFiles(fullPath));
          }
        } else if ((entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) && !entry.name.includes('.test.') && !entry.name.includes('.spec.')) {
          results.push(fullPath);
        }
      }
      return results;
    }

    it('verifies every DOCUMENTED_SEMANTIC_TOKEN_ALLOWLIST entry matches runtime values, has production consumers, and covers all duplicate token values', () => {
      const prodFiles = getProductionSourceFiles(path.join(rootDir, 'src')).filter(
        (f) => !f.replace(/\\/g, '/').endsWith('src/styles/tokens.ts')
      );
      const prodSources = prodFiles.map((f) => fs.readFileSync(f, 'utf8'));

      const allowlistKeys = Object.keys(DOCUMENTED_SEMANTIC_TOKEN_ALLOWLIST);
      expect(allowlistKeys.length).toBeGreaterThan(0);

      const allowedPairs = new Set<string>();

      for (const pairKey of allowlistKeys) {
        const [lhsRaw, rhsRaw] = pairKey.split('===').map((s) => s.trim());
        expect(lhsRaw).toBeTruthy();
        expect(rhsRaw).toBeTruthy();

        const [lhsScale, lhsProp] = lhsRaw.split('.');
        const [rhsScale, rhsProp] = rhsRaw.split('.');
        expect(tokenScales[lhsScale]?.[lhsProp]).toBeDefined();
        expect(tokenScales[rhsScale]?.[rhsProp]).toBeDefined();
        expect(tokenScales[lhsScale][lhsProp]).toBe(tokenScales[rhsScale][rhsProp]);

        // Both tokens must have real production consumers outside tokens.ts
        expect(prodSources.some((src) => src.includes(lhsRaw)), `No production consumer for ${lhsRaw}`).toBe(true);
        expect(prodSources.some((src) => src.includes(rhsRaw)), `No production consumer for ${rhsRaw}`).toBe(true);

        allowedPairs.add([lhsRaw, rhsRaw].sort().join(' === '));
      }

      // Scan every token scale for any un-allowlisted exact value duplicates
      const unallowlistedDuplicates: string[] = [];
      for (const [scaleName, scaleObj] of Object.entries(tokenScales)) {
        const valueToTokens = new Map<string, string[]>();
        for (const [key, value] of Object.entries(scaleObj)) {
          const list = valueToTokens.get(value) || [];
          list.push(`${scaleName}.${key}`);
          valueToTokens.set(value, list);
        }
        for (const [, tokensWithSameValue] of valueToTokens.entries()) {
          if (tokensWithSameValue.length > 1) {
            for (let i = 0; i < tokensWithSameValue.length; i++) {
              for (let j = i + 1; j < tokensWithSameValue.length; j++) {
                const pairSig = [tokensWithSameValue[i], tokensWithSameValue[j]].sort().join(' === ');
                if (!allowedPairs.has(pairSig)) {
                  unallowlistedDuplicates.push(pairSig);
                }
              }
            }
          }
        }
      }

      expect(
        unallowlistedDuplicates,
        `Found un-allowlisted duplicate token values: ${unallowlistedDuplicates.join(', ')}`
      ).toEqual([]);
    });

    it('rejects unapproved arbitrary radius, spacing, typography, and raw semantic color utilities in UI components', () => {
      const uiFiles = [
        ...getProductionSourceFiles(path.join(rootDir, 'src/components')),
        path.join(rootDir, 'src/App.tsx'),
      ];

      // Narrow documented safe-area spacing exception only
      const spacingExceptions: Record<string, string[]> = {
        'src/components/Layout.tsx': ['pb-[calc(6rem+env(safe-area-inset-bottom,0px))]'],
      };

      const arbitraryRadiusViolations: string[] = [];
      const arbitrarySpacingViolations: string[] = [];
      const arbitraryTypographyViolations: string[] = [];
      const arbitraryColorViolations: string[] = [];

      const radiusRegex = /\brounded(?:-[tlbr]{1,2})?-\[[^\]]+\]/g;
      const spacingRegex = /(?:^|[\s"'`])(-?(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y|space-x|space-y)-\[[^\]]+\])/g;
      const typographyRegex = /\btext-\[[^\]]*(?:px|rem|em)[^\]]*\]/g;
      const arbitraryColorRegex = /\b(?:bg|text|border|ring|stroke|fill)-\[(?:#[0-9a-fA-F]+|rgb[^\]]*|hsl[^\]]*)\]/g;

      for (const file of uiFiles) {
        const rel = path.relative(rootDir, file).replace(/\\/g, '/');
        const content = fs.readFileSync(file, 'utf8');

        for (const m of content.match(radiusRegex) || []) {
          arbitraryRadiusViolations.push(`${rel}: ${m}`);
        }
        let spMatch: RegExpExecArray | null;
        while ((spMatch = spacingRegex.exec(content)) !== null) {
          const token = spMatch[1];
          if (!(spacingExceptions[rel] || []).includes(token)) {
            arbitrarySpacingViolations.push(`${rel}: ${token}`);
          }
        }
        for (const m of content.match(typographyRegex) || []) {
          arbitraryTypographyViolations.push(`${rel}: ${m}`);
        }
        for (const m of content.match(arbitraryColorRegex) || []) {
          arbitraryColorViolations.push(`${rel}: ${m}`);
        }
      }

      expect(arbitraryRadiusViolations).toEqual([]);
      expect(arbitrarySpacingViolations).toEqual([]);
      expect(arbitraryTypographyViolations).toEqual([]);
      expect(arbitraryColorViolations).toEqual([]);
    });
  });

  describe('19. Shared Primitive Nested Interactive Guards & Accessibility Audit', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    it('prevents Enter and Space keyboard events on nested interactive descendants from activating clickable Card or ListRow', () => {
      let cardClicks = 0;
      let rowClicks = 0;

      act(() => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(
              Card,
              { onClick: () => { cardClicks++; } },
              React.createElement('button', { type: 'button', 'data-testid': 'card-btn' }, 'Nested Btn'),
              React.createElement('input', { type: 'text', 'data-testid': 'card-input' }),
              React.createElement('select', { 'data-testid': 'card-select' }, React.createElement('option', { value: 'a' }, 'A')),
              React.createElement('textarea', { 'data-testid': 'card-textarea' }),
              React.createElement('a', { href: '#x', 'data-testid': 'card-link' }, 'Link'),
              React.createElement('div', { role: 'button', tabIndex: 0, 'data-testid': 'card-role-btn' }, 'Role Btn'),
              React.createElement('span', { role: 'link', tabIndex: 0, 'data-testid': 'card-role-link' }, 'Role Link'),
              React.createElement('div', { contentEditable: true, suppressContentEditableWarning: true, 'data-testid': 'card-editable' }, 'Editable'),
              React.createElement('span', { 'data-testid': 'card-plain-child' }, 'Plain label')
            ),
            React.createElement(
              ListRow,
              { onClick: () => { rowClicks++; } },
              React.createElement('button', { type: 'button', 'data-testid': 'row-btn' }, 'Row Btn'),
              React.createElement('input', { type: 'text', 'data-testid': 'row-input' }),
              React.createElement('a', { href: '#y', 'data-testid': 'row-link' }, 'Row Link'),
              React.createElement('span', { role: 'button', tabIndex: 0, 'data-testid': 'row-role-btn' }, 'Row Role Btn'),
              React.createElement('span', { 'data-testid': 'row-plain-child' }, 'Plain row label')
            )
          )
        );
      });

      const cardNestedIds = [
        'card-btn',
        'card-input',
        'card-select',
        'card-textarea',
        'card-link',
        'card-role-btn',
        'card-role-link',
        'card-editable',
      ];
      for (const testId of cardNestedIds) {
        const el = container.querySelector(`[data-testid="${testId}"]`) as HTMLElement;
        expect(el).toBeTruthy();
        act(() => {
          const enterEv = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
          const spaceDown = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
          const spaceUp = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
          el.dispatchEvent(enterEv);
          el.dispatchEvent(spaceDown);
          el.dispatchEvent(spaceUp);
          // Must not suppress typing Space inside inputs/textareas/contenteditable
          expect(spaceDown.defaultPrevented).toBe(false);
        });
      }
      expect(cardClicks).toBe(0);

      // Plain non-interactive child inside Card STILL activates Card normally
      const plainCardChild = container.querySelector('[data-testid="card-plain-child"]') as HTMLElement;
      act(() => {
        plainCardChild.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
      expect(cardClicks).toBe(1);

      const rowNestedIds = ['row-btn', 'row-input', 'row-link', 'row-role-btn'];
      for (const testId of rowNestedIds) {
        const el = container.querySelector(`[data-testid="${testId}"]`) as HTMLElement;
        expect(el).toBeTruthy();
        act(() => {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
          el.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }));
        });
      }
      expect(rowClicks).toBe(0);

      const plainRowChild = container.querySelector('[data-testid="row-plain-child"]') as HTMLElement;
      act(() => {
        plainRowChild.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
        plainRowChild.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }));
      });
      expect(rowClicks).toBe(1);
    });

    it('guards disabled ListRow and Button from focus/activation, aligns Textarea/Input error semantics, and scopes SegmentedControl instances', () => {
      let disabledRowClicks = 0;
      let disabledBtnClicks = 0;

      act(() => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(
              ListRow,
              { disabled: true, tabIndex: 0, onClick: () => { disabledRowClicks++; } },
              'Disabled Row'
            ),
            React.createElement(
              Button,
              { disabled: true, onClick: () => { disabledBtnClicks++; } },
              'Disabled Btn'
            ),
            React.createElement(Input, { label: 'Weight', error: 'Invalid weight' }),
            React.createElement(Textarea, { label: 'Notes', error: 'Notes required' }),
            React.createElement(SegmentedControl, {
              options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }],
              value: 'a',
              onChange: () => {},
              label: 'Group One',
            }),
            React.createElement(SegmentedControl, {
              options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }],
              value: 'b',
              onChange: () => {},
              label: 'Group Two',
            }),
            React.createElement(Banner, { variant: 'info', title: 'Info Notice' })
          )
        );
      });

      const listRow = container.querySelector('[aria-disabled="true"]') as HTMLElement;
      expect(listRow).toBeTruthy();
      expect(listRow.getAttribute('tabindex')).toBeNull();
      act(() => {
        listRow.click();
        listRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        listRow.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        listRow.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(disabledRowClicks).toBe(0);

      const btn = container.querySelector('button[disabled]') as HTMLButtonElement;
      expect(btn).toBeTruthy();
      act(() => {
        btn.click();
      });
      expect(disabledBtnClicks).toBe(0);

      const input = container.querySelector('input') as HTMLInputElement;
      const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(textarea.getAttribute('aria-invalid')).toBe('true');
      expect(container.querySelectorAll('[role="alert"]').length).toBe(2);

      const groups = container.querySelectorAll('[role="group"]');
      expect(groups.length).toBe(2);
      expect(groups[0].getAttribute('aria-label')).toBe('Group One');
      expect(groups[1].getAttribute('aria-label')).toBe('Group Two');
    });
  });

  // =========================================================================
  // 20. Intentional Motion, Opt-In CSS StatCard Value Reveal & Android 48dp Hit Targets
  // =========================================================================
  describe('20. Intentional Motion, Opt-In CSS StatCard Value Reveal & Android 48dp Hit Targets', () => {
    it('enables animateValue on Dashboard exclusively for Streak and Strength Progress, keeping other KPIs, History, and Analytics static', () => {
      const dashboardSrc = fs.readFileSync(path.join(rootDir, 'src/components/Dashboard.tsx'), 'utf8');
      const historySrc = fs.readFileSync(path.join(rootDir, 'src/components/HistoryView.tsx'), 'utf8');
      const analyticsSrc = fs.readFileSync(path.join(rootDir, 'src/components/AnalyticsView.tsx'), 'utf8');
      const sessionSrc = [
        path.join(rootDir, 'src/components/SessionView.tsx'),
        ...fs.readdirSync(path.join(rootDir, 'src/components/session'))
          .filter((f) => f.endsWith('.tsx'))
          .map((f) => path.join(rootDir, 'src/components/session', f)),
      ].map((p) => fs.readFileSync(p, 'utf8')).join('\n');

      const dashboardAnimatedMatches = dashboardSrc.match(/<StatCard[\s\S]*?\/>/g) || [];
      const animatedLabels = dashboardAnimatedMatches
        .filter((block) => /\banimateValue\b/.test(block))
        .map((block) => block.match(/label="([^"]+)"/)?.[1]);
      expect(animatedLabels).toEqual(['Scheduled Streak', 'Strength Progress']);

      expect(historySrc).not.toMatch(/\banimateValue\b/);
      expect(analyticsSrc).not.toMatch(/\banimateValue\b/);
      const analyticsDir = path.join(rootDir, 'src/components/analytics');
      for (const file of fs.readdirSync(analyticsDir)) {
        if (!file.endsWith('.tsx')) continue;
        const subSrc = fs.readFileSync(path.join(analyticsDir, file), 'utf8');
        expect(subSrc, `${file} must not enable animateValue`).not.toMatch(/\banimateValue\b/);
      }
      // Session completion hero Total Volume remains animated
      const sessionCards = sessionSrc.match(/<StatCard[\s\S]*?\/>/g) || [];
      const sessionAnimated = sessionCards
        .filter((b) => /\banimateValue\b/.test(b))
        .map((b) => b.match(/label="([^"]+)"/)?.[1]);
      expect(sessionAnimated).toEqual(['Total Volume']);
    });

    it('keeps App.tsx main tabs free of opacity route-fade wrappers so inline Dialogs stay layered above z-50 navigation', () => {
      const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
      expect(appSrc).not.toContain('data-testid="tab-content-transition"');
      expect(appSrc).not.toContain('opacity: 0.92');
      expect(appSrc).not.toContain('mode="wait"');
      expect(appSrc).not.toContain('pointer-events-none');
      expect(appSrc).toContain("activeTab === 'session' ?");
    });

    it('verifies Layout mobile bottom nav & header sync button and SessionView controls include 48dp touch hit areas', () => {
      const layoutSrc = fs.readFileSync(path.join(rootDir, 'src/components/Layout.tsx'), 'utf8');
      const sessionSrc = [
        path.join(rootDir, 'src/components/SessionView.tsx'),
        ...fs.readdirSync(path.join(rootDir, 'src/components/session'))
          .filter((f) => f.endsWith('.tsx'))
          .map((f) => path.join(rootDir, 'src/components/session', f)),
      ].map((p) => fs.readFileSync(p, 'utf8')).join('\n');
      const workoutEditorSrc = [
        'src/components/manage/WorkoutEditor.tsx',
        'src/components/manage/RoutineAssignmentCard.tsx',
        'src/components/manage/RoutineMetaCard.tsx',
        'src/components/manage/RestDayProtocolCard.tsx',
        'src/components/manage/AddExercisePanel.tsx',
      ].map((p) => fs.readFileSync(path.join(rootDir, p), 'utf8')).join('\n');

      expect(layoutSrc).toContain('"flex items-center justify-center relative select-none rounded-full h-12"');
      expect(layoutSrc).toContain('h-12 w-12');
      expect(sessionSrc).toContain('after:-inset-0.5');
      expect(sessionSrc).toContain('after:-inset-y-1');
      expect(workoutEditorSrc).toContain('after:-inset-y-0.5');
    });
  });

  // =========================================================================
  // 21. Global UI Refinement Contracts (Button Loading, Checkbox, CSS SegmentedControl, Card Featured)
  // =========================================================================
  describe('21. Global UI Refinement Contracts', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
      vi.useRealTimers();
    });

    it('preserves Button width and sets aria-busy when loading is true', () => {
      const onClick = vi.fn();
      act(() => {
        root.render(
          React.createElement(Button, { loading: true, onClick }, 'Confirm Save')
        );
      });

      const btn = container.querySelector('button') as HTMLButtonElement;
      expect(btn).toBeTruthy();
      expect(btn.getAttribute('aria-busy')).toBe('true');
      expect(btn.disabled).toBe(true);
      const hiddenLabelWrap = btn.querySelector('.invisible');
      expect(hiddenLabelWrap?.textContent).toContain('Confirm Save');
      expect(btn.querySelector('[class*="animate-spin"]')).toBeTruthy();

      act(() => {
        btn.click();
      });
      expect(onClick).not.toHaveBeenCalled();
    });

    it('renders Checkbox with accessible label, token styling, and toggled state', () => {
      const onChange = vi.fn();
      act(() => {
        root.render(
          React.createElement(Checkbox, {
            checked: false,
            onChange,
            label: 'Confirm edits',
          })
        );
      });

      const input = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
      const label = container.querySelector('label') as HTMLLabelElement;
      expect(input).toBeTruthy();
      expect(label).toBeTruthy();
      expect(label.getAttribute('for')).toBe(input.id);
      expect(input.checked).toBe(false);

      act(() => {
        input.click();
      });
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('renders SegmentedControl with CSS opacity indicator and zero layoutId motion dependency', () => {
      const segSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/SegmentedControl.tsx'), 'utf8');
      expect(segSrc).not.toContain('layoutId');
      expect(segSrc).not.toContain('motion/react');

      act(() => {
        root.render(
          React.createElement(SegmentedControl, {
            options: [
              { value: 'a', label: 'Alpha' },
              { value: 'b', label: 'Beta' },
            ],
            value: 'a',
            onChange: () => {},
          })
        );
      });

      const buttons = container.querySelectorAll('button');
      expect(buttons[0].querySelector('[aria-hidden="true"]')?.className).toContain('opacity-100');
      expect(buttons[1].querySelector('[aria-hidden="true"]')?.className).toContain('opacity-0');
    });

    it('supports Card variant="featured" using SURFACE.featured and removes backdrop-blur globally', () => {
      act(() => {
        root.render(
          React.createElement(Card, { variant: 'featured' }, 'PR Summary')
        );
      });
      const featuredCard = container.firstElementChild as HTMLDivElement;
      expect(featuredCard.className).toContain(SURFACE.featured);
      expect(featuredCard.className).toContain(SEMANTIC_PALETTE.orange.borderSubtle);

      const tokensSrc = fs.readFileSync(path.join(rootDir, 'src/styles/tokens.ts'), 'utf8');
      expect(tokensSrc).not.toContain('backdrop-blur');
    });
  });

  // =========================================================================
  // 22. UI Consolidation & Primitive Quality Contracts
  // =========================================================================
  describe('22. UI Consolidation & Primitive Quality Contracts', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
      vi.useRealTimers();
    });

    it('scales Section header bottom margin by padding variant', () => {
      const checkVariant = (padding: 'compact' | 'standard' | 'section' | 'hero' | 'none', expectedClass: string) => {
        act(() => {
          root.render(
            React.createElement(Section, { title: 'Test Section', padding }, React.createElement('div', null, 'Body'))
          );
        });
        const header = container.querySelector('h2')?.closest('div')?.parentElement as HTMLElement;
        expect(header).toBeTruthy();
        expect(header.className).toContain(expectedClass);
      };

      checkVariant('compact', 'mb-3');
      checkVariant('standard', 'mb-4');
      checkVariant('section', 'mb-6');
      checkVariant('hero', 'mb-6');
      checkVariant('none', 'mb-6');
    });

    it('enforces 44px touch targets on Checkbox in both unlabelled and labelled modes while preserving 20x20 visual box', () => {
      act(() => {
        root.render(React.createElement(Checkbox, { 'aria-label': 'Standalone check' }));
      });
      const unlabelledInput = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
      const unlabelledWrapper = unlabelledInput.parentElement as HTMLElement;
      expect(unlabelledWrapper.className).toContain(CONTROL_HEIGHT.touchTarget);
      expect(unlabelledInput.className).toContain('inset-0 w-full h-full');
      const unlabelledBox = unlabelledWrapper.querySelector('span[aria-hidden="true"]') as HTMLElement;
      expect(unlabelledBox.className).toContain('w-5 h-5');

      act(() => {
        root.render(React.createElement(Checkbox, { label: 'Labelled check' }));
      });
      const labelEl = container.querySelector('label') as HTMLLabelElement;
      expect(labelEl.className).toContain(CONTROL_HEIGHT.touchTarget);
      const labelledBox = labelEl.querySelector('span[aria-hidden="true"]') as HTMLElement;
      expect(labelledBox.className).toContain('w-5 h-5');
    });

    it('enforces Error > Success > Helper precedence, placeholder-zinc-400, and deduplicated aria-describedby in Input and Textarea', () => {
      // 1. Helper fallback when neither error nor success is present
      act(() => {
        root.render(
          React.createElement(Input, {
            id: 'metric-input',
            helperText: 'Helper hint',
            'aria-describedby': 'custom-note custom-note',
          })
        );
      });
      let input = container.querySelector('input') as HTMLInputElement;
      expect(input.className).toContain('placeholder-zinc-400');
      expect(input.getAttribute('aria-invalid')).toBeNull();
      let describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/);
      expect(describedBy).toEqual(['custom-note', 'metric-input-helper']);
      expect(container.querySelector('#metric-input-helper')?.textContent).toBe('Helper hint');

      // 2. Simultaneous error + string success + helper: Error wins unconditionally
      act(() => {
        root.render(
          React.createElement(Input, {
            id: 'metric-input',
            helperText: 'Helper hint',
            success: 'Saved',
            error: 'Invalid weight',
            'aria-describedby': 'custom-note',
          })
        );
      });
      input = container.querySelector('input') as HTMLInputElement;
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.className).toContain('border-red-500/70');
      expect(input.className).not.toContain('border-emerald-500/70');
      describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/);
      expect(describedBy).toContain('custom-note');
      expect(describedBy).toContain('metric-input-error');
      expect(describedBy).not.toContain('metric-input-success');
      expect(describedBy).not.toContain('metric-input-helper');
      expect(container.querySelector('#metric-input-error')?.textContent).toBe('Invalid weight');
      expect(container.querySelector('#metric-input-success')).toBeNull();
      expect(container.querySelector('#metric-input-helper')).toBeNull();

      // 3. Boolean error + string success: still suppresses success message, styling, and success ID
      act(() => {
        root.render(
          React.createElement(Input, {
            id: 'metric-input',
            helperText: 'Helper hint',
            success: 'Saved',
            error: true,
            'aria-describedby': 'custom-note',
          })
        );
      });
      input = container.querySelector('input') as HTMLInputElement;
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.className).not.toContain('border-emerald-500/70');
      describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/);
      expect(describedBy).toEqual(['custom-note']);
      expect(container.querySelector('#metric-input-success')).toBeNull();

      // 4. Error -> Success transition removes error and enables success while keeping helper suppressed
      act(() => {
        root.render(
          React.createElement(Input, {
            id: 'metric-input',
            helperText: 'Helper hint',
            success: 'Saved',
            'aria-describedby': 'custom-note',
          })
        );
      });
      input = container.querySelector('input') as HTMLInputElement;
      expect(input.getAttribute('aria-invalid')).toBeNull();
      expect(input.className).toContain('border-emerald-500/70');
      describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/);
      expect(describedBy).toContain('custom-note');
      expect(describedBy).toContain('metric-input-success');
      expect(describedBy).not.toContain('metric-input-error');
      expect(describedBy).not.toContain('metric-input-helper');
      expect(container.querySelector('#metric-input-success')?.textContent).toBe('Saved');

      // 5. Success -> Error transition leaves zero stale success ID in aria-describedby or DOM
      act(() => {
        root.render(
          React.createElement(Input, {
            id: 'metric-input',
            helperText: 'Helper hint',
            success: 'Saved',
            error: 'Out of bounds',
            'aria-describedby': 'custom-note',
          })
        );
      });
      input = container.querySelector('input') as HTMLInputElement;
      describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/);
      expect(describedBy).toContain('custom-note');
      expect(describedBy).toContain('metric-input-error');
      expect(describedBy).not.toContain('metric-input-success');
      expect(container.querySelector('#metric-input-success')).toBeNull();

      // 6. Textarea placeholder contrast and helper/error aria-describedby
      act(() => {
        root.render(
          React.createElement(Textarea, {
            id: 'notes-ta',
            helperText: 'Notes',
            'aria-describedby': 'ta-custom',
          })
        );
      });
      const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
      expect(textarea.className).toContain('placeholder-zinc-400');
      const taDesc = (textarea.getAttribute('aria-describedby') || '').split(/\s+/);
      expect(taDesc).toEqual(['ta-custom', 'notes-ta-helper']);
    });

    it('renders rightIcon and iconPosition="right" in Button size="icon"', () => {
      act(() => {
        root.render(
          React.createElement(Button, {
            size: 'icon',
            'aria-label': 'Next',
            rightIcon: React.createElement('span', { 'data-testid': 'right-icon-glyph' }, '>'),
          })
        );
      });
      expect(container.querySelector('[data-testid="right-icon-glyph"]')).toBeTruthy();

      act(() => {
        root.render(
          React.createElement(Button, {
            size: 'icon',
            'aria-label': 'Moved',
            icon: React.createElement('span', { 'data-testid': 'pos-right-glyph' }, '+'),
            iconPosition: 'right',
          })
        );
      });
      expect(container.querySelector('[data-testid="pos-right-glyph"]')).toBeTruthy();
    });

    it('computes WCAG luminance contrast >= 4.5:1 on solid Badge across all semantic and workout colors', () => {
      const allBgColors = [
        ...Object.values(SEMANTIC_COLORS),
        ...Object.values(WORKOUT_COLORS),
      ];

      for (const bgHex of allBgColors) {
        act(() => {
          root.render(React.createElement(Badge, { label: 'Tag', variant: 'solid', colorOverride: bgHex }));
        });
        const badgeEl = container.firstElementChild as HTMLElement;
        const textColor = badgeEl.style.color === 'rgb(0, 0, 0)' ? '#000000' : '#ffffff';
        expect(getContrastRatioFromHex(bgHex, textColor)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('supports keyboard type-ahead in DropdownSelect without hijacking Enter or leaking timers', () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      act(() => {
        root.render(
          React.createElement(DropdownSelect, {
            value: 'all',
            onChange,
            ariaLabel: 'Select workout',
            options: [
              { value: 'all', label: 'All Types' },
              { value: 'push', label: 'Push' },
              { value: 'pull', label: 'Pull' },
              { value: 'push-heavy', label: 'Push Heavy' },
            ],
          })
        );
      });

      const trigger = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
      act(() => {
        trigger.click();
      });

      const listbox = document.querySelector('[role="listbox"]') as HTMLElement;
      expect(listbox).toBeTruthy();

      // Single letter jumps to first 'P' option ('Push'), repeating 'p' cycles to 'Pull'
      act(() => {
        listbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
      });
      expect(document.activeElement?.textContent).toContain('Push');

      act(() => {
        listbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
      });
      expect(document.activeElement?.textContent).toContain('Pull');

      // Wait for type-ahead reset (500ms), then type multi-character prefix with Space ('push h')
      act(() => {
        vi.advanceTimersByTime(550);
      });
      for (const ch of ['p', 'u', 's', 'h', ' ', 'h']) {
        act(() => {
          listbox.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
        });
      }
      expect(document.activeElement?.textContent).toContain('Push Heavy');

      // Enter confirms the highlighted option even with active typeahead query
      act(() => {
        listbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(onChange).toHaveBeenCalledWith('push-heavy');
    });

    it('removes dead Tooltip/useCountUp files, unused Banner accent, Toast animate-stat-reveal, nested MuscleStimulusSummary Cards, and invalid Card padding="md"', () => {
      expect(fs.existsSync(path.join(rootDir, 'src/components/ui/Tooltip.tsx'))).toBe(false);
      expect(fs.existsSync(path.join(rootDir, 'src/hooks/useCountUp.ts'))).toBe(false);

      const bannerSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/Banner.tsx'), 'utf8');
      expect(bannerSrc).not.toContain('accent:');

      const toastSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/Toast.tsx'), 'utf8');
      expect(toastSrc).not.toContain('animate-stat-reveal');

      act(() => {
        root.render(React.createElement(ToastContainer));
      });
      act(() => {
        showToast({ message: 'Queue test', tone: 'info' });
      });
      expect(container.querySelector('.animate-stat-reveal')).toBeNull();

      const muscleSummarySrc = fs.readFileSync(path.join(rootDir, 'src/components/analytics/MuscleStimulusSummary.tsx'), 'utf8');
      expect(muscleSummarySrc).not.toContain('<Card');

      const sessionSrc = [
        path.join(rootDir, 'src/components/SessionView.tsx'),
        ...fs.readdirSync(path.join(rootDir, 'src/components/session'))
          .filter((f) => f.endsWith('.tsx'))
          .map((f) => path.join(rootDir, 'src/components/session', f)),
      ].map((p) => fs.readFileSync(p, 'utf8')).join('\n');
      expect(sessionSrc).not.toContain('padding="md"');

      const historySrc = fs.readFileSync(path.join(rootDir, 'src/components/HistoryView.tsx'), 'utf8');
      expect(historySrc).not.toContain('hoverable={isSelected}');
    });

    it('protects Card variant="selected" orange styles against neutral hoverable overrides while preserving interactive hover & keyboard activation', () => {
      const onSelect = vi.fn();
      act(() => {
        root.render(
          React.createElement(
            Card,
            {
              variant: 'selected',
              hoverable: true,
              'aria-pressed': true,
              onClick: onSelect,
            },
            '2026-10'
          )
        );
      });

      const selectedCard = container.firstElementChild as HTMLElement;
      expect(selectedCard.getAttribute('role')).toBe('button');
      expect(selectedCard.getAttribute('aria-pressed')).toBe('true');
      expect(selectedCard.className).toContain('border-orange-500');
      expect(selectedCard.className).toContain('bg-orange-500/10');
      expect(selectedCard.className).toContain('text-white');
      expect(selectedCard.className).not.toContain('hover:bg-zinc-800/60');
      expect(selectedCard.className).not.toContain('hover:border-zinc-700');

      act(() => {
        selectedCard.click();
      });
      act(() => {
        selectedCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      act(() => {
        selectedCard.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        selectedCard.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      });
      expect(onSelect).toHaveBeenCalledTimes(3);

      act(() => {
        root.render(
          React.createElement(
            Card,
            {
              variant: 'interactive',
              'aria-pressed': false,
              onClick: onSelect,
            },
            '2026-09'
          )
        );
      });
      const interactiveCard = container.firstElementChild as HTMLElement;
      expect(interactiveCard.getAttribute('aria-pressed')).toBe('false');
      expect(interactiveCard.className).toContain('hover:bg-zinc-800/60');
      expect(interactiveCard.className).toContain('hover:border-zinc-700');
    });

    it('applies CONTROL_HEIGHT.touchTarget on mobile while preserving compact desktop heights on EmptyState and PrivacyPolicyModal actions', () => {
      const onAction = vi.fn();
      act(() => {
        root.render(
          React.createElement(EmptyState, {
            title: 'No Matches',
            action: { label: 'Reset', onClick: onAction },
          })
        );
      });
      const defaultBtn = container.querySelector('button') as HTMLButtonElement;
      expect(defaultBtn.className).toContain(CONTROL_HEIGHT.touchTarget);
      expect(defaultBtn.className).toContain('sm:min-h-[32px]');
      expect(defaultBtn.className).toContain('sm:h-8');

      act(() => {
        root.render(
          React.createElement(EmptyState, {
            size: 'hero',
            title: 'No Logs',
            action: { label: 'Start', onClick: onAction },
          })
        );
      });
      const heroBtn = container.querySelector('button') as HTMLButtonElement;
      expect(heroBtn.className).toContain(CONTROL_HEIGHT.touchTarget);
      expect(heroBtn.className).toContain('sm:min-h-[40px]');
      expect(heroBtn.className).toContain('sm:h-10');

      act(() => {
        root.render(React.createElement(PrivacyPolicyModal, { isOpen: true, onClose: onAction }));
      });
      const gotItBtn = Array.from(document.querySelectorAll('[role="dialog"] button')).find(
        (b) => b.textContent?.trim() === 'Got It'
      ) as HTMLButtonElement;
      expect(gotItBtn).toBeTruthy();
      expect(gotItBtn.className).toContain(CONTROL_HEIGHT.touchTarget);
      expect(gotItBtn.className).toContain('sm:min-h-[32px]');
      expect(gotItBtn.className).toContain('sm:h-8');
    });
  });
});
