# DESIGN_SYSTEM.md — GAINLOG Visual Language & UI Contract

> **Status:** Active operating contract with automated invariant checks (rules are enforced incrementally across test suites and code reviews)  
> **Audience:** AI coding agents and contributors  
> **Scope:** `src/styles/tokens.ts`, `src/components/ui/`, and visual/layout code in screen components  
> **Product intent:** A compact, fast, data-driven strength-training tool. The interface should make planning, logging, analysis, and progress easier—not compete for attention.

---

## 1. Visual direction & product principle: clarity over decoration

- **Product:** A precise progressive-overload training log and analysis system for serious lifters.
- **Character:** Technical, controlled, understated.
- **World:** A dark training instrument / performance logbook, not a neon gym or generic dashboard.
- **Visual moments:** Strength progression and the 8-day training protocol.
- **Signature:** The 8-day cycle marker and restrained workout-identity indicator.

GAINLOG is a training tool, not a generic lifestyle or gamification app. Its visual language should feel restrained, precise, compact, and consistent.

Use this decision order:

1. **Comprehension:** Can the lifter understand the information or action immediately?
2. **Hierarchy:** Is the most important number, state, or action visually obvious?
3. **Density:** Can the screen show the information needed without wasteful padding or repeated cards?
4. **Consistency:** Can an existing token or primitive express it?
5. **Decoration:** Add visual treatment only when it communicates meaning.

### Default visual behavior

- Use a dark, neutral canvas; subtle surface separation; restrained borders; and a small semantic accent palette.
- Prefer typography, alignment, spacing, and a clear information hierarchy over gradients, shadows, glow, large icons, and decorative containers.
- Treat data as the visual focus. Use tabular numerals for comparable numeric values and align related values consistently.
- Keep routine logging fast: avoid unnecessary transitions, confirmations, labels, cards, and taps.
- Do not repeat the same metric in multiple places unless each occurrence serves a distinct workflow.
- Avoid “dashboard inflation”: more cards or colors do not automatically make information clearer.
- Preserve established interaction patterns and data behavior when making visual changes.

**Aesthetic test:** If removing an effect, container, icon, or animation does not reduce comprehension, state recognition, or usability, prefer removing it.

---

## 2. Source of truth and change discipline

Before adding a token, color, component, style value, or visual pattern:

1. Search this document.
2. Inspect `src/styles/tokens.ts` and `src/components/ui/`.
3. Find existing usages and confirm the token's real meaning.
4. Reuse or extend an existing token when the semantic role is the same.
5. Propose a new token or primitive only when a real, distinct need remains.

Do not create same-value aliases, parallel component systems, or one-off utility combinations just to make a local change easier. Conversely, do not force unrelated meanings into one token merely because their current values happen to match.

This document describes the **intended contract**, not proof that every existing component currently complies. When documenting implementation facts, verify them in source. When a conflict is found, report it instead of silently claiming the code already follows the rule.

For UI work, follow `AGENTS.md`'s mandatory reading order: `AGENTS.md` → relevant `ARCHITECTURE.md` sections → relevant `DATA_MODEL.md` sections → relevant `PRD.md` sections → relevant implementation and tests. Read `security_spec.md` when the task touches data, authentication, or sync. Follow the project's stop-and-approve gate for high-risk work.

---

## 3. Color

### 3.1 Semantic colors

Use semantic colors for meaning, not decoration. Resolve semantic colors through `getAccentColor()` or the relevant exported token when the API supports it. For Tailwind styles, use the approved semantic classes already used by the token system. For SVG/chart APIs that require raw values, use `CHART_THEME` or `SEMANTIC_COLORS`; do not retype hex values in components.

| Semantic token | Current source value | Meaning | Typical use |
|---|---|---|---|
| `orange` | `#f97316` | Brand, primary action, achievement | Primary actions, selected state, PRs and milestones |
| `emerald` | `#10b981` | Success and approved data visualization | Success feedback, analytics where this color has a defined role |
| `amber` | `#f59e0b` | Warning, caution, partial state | Warnings and incomplete states |
| `red` | `#ef4444` | Destructive, error, failure, missed state | Destructive actions and error states |
| `indigo` | `#6366f1` | Training intelligence and strength-trend analysis | Narrowly scoped intelligence/strength-trend visuals |
| `zinc` | `#71717a` | Neutral, unclassified, placeholder | Neutral indicators and supporting structure |

These values are transcribed from `SEMANTIC_COLORS` in `src/styles/tokens.ts`; if source changes, update this table in the same authorized change.

### 3.2 Workout-type colors are a different semantic system

`WORKOUT_COLORS` in `src/utils/fitnessHelpers.ts` represents workout identity. Use it only when a color specifically identifies a workout type (for example, a workout marker or type badge). Do not use workout colors to style unrelated buttons, alerts, charts, or general interface elements.

Current mapping:

| Workout type | Current value |
|---|---|
| `push` | `#facc15` |
| `pull` | `#38bdf8` |
| `hybrid` | `#e879f9` |
| `rest` | `#22c55e` |
| `date` | `#fb7185` |
| `upper` | `#fb923c` |
| `lower` | `#84cc16` |
| `custom` | `#a78bfa` |

Use `WorkoutColorIndicator` where appropriate instead of inventing another workout-type marker. Unknown-type fallbacks resolve consistently to neutral zinc (`#71717a` / `UNKNOWN_WORKOUT_COLOR`), never to amber or push.

### 3.3 Color rules

- Neutral is the default. Accent colors should be infrequent and carry meaning.
- Do not rely on color alone to communicate status; include a label, icon, shape, or other understandable cue where needed.
- Do not use red/green alone to distinguish values or states.
- Avoid introducing new Tailwind hue families for one-off emphasis. Check the semantic palette and workout-type palette first.
- Do not assume every chart needs a different color. Use a restrained, consistent series palette and reserve emphasis for the series or event that matters.
- Gradients and glow are not default surface treatments. Use them only where an existing, explicit state or component contract requires them.
- Avoid arbitrary opacity variants and raw hex literals scattered through components. Exceptions must be narrow, justified by the API, and documented.
- Verify text and interactive-state contrast, especially for small text, muted labels, chart annotations, and translucent surfaces.

**Implementation note:** `getAccentColor()` can resolve both semantic tokens and workout types. That capability does not mean the two palettes are interchangeable; callers must choose the correct semantic domain.

---

## 4. Typography and information hierarchy

Use the canonical entries in `TYPOGRAPHY` from `src/styles/tokens.ts`. Do not copy class strings into components when an existing token already expresses the role.

Current token groups include:

- **Headings:** `eyebrow`, `titlePage`, `titleSection`, `titleSubsection`, `cardTitle`
- **Metrics:** `label`, `unit`, `cardValue`, `statValue`, `statValueHero`
- **Body/support:** `body`, `bodySecondary`, `metadata`, `caption`, `micro`
- **Controls:** `buttonSm`, `button`, `badgeSm`, `badgeMd`, `segmentedSm`, `segmentedMd`, `dialogFooter`, `helperText`, `errorText`, `successText`, `navLabel`
- **Lists and empty states:** `listValue`, `listLabel`, `emptyTitle`

The token names and definitions in source are authoritative. Do not invent names such as `buttonLabel`, `formLabel`, or `bodyTertiary` unless a real semantic gap is demonstrated and approved.

### Readable typography floors by role

To preserve comfort and legibility across high-density mobile screens:
- **Absolute floor (9px):** `TYPOGRAPHY.micro` (`text-[9px]`) and `TYPOGRAPHY.badgeSm` (`text-[9px]`) are the lowest permitted font sizes in the app, strictly reserved for micro-badges, tertiary status tags, and compact category tags. Important state badges (`TODAY`, `TRAINING DAY`, `COMPLETED TODAY`, `COMPLETED SESSION`) use `Badge` `size="md"` (`10px`).
- **Secondary metadata floor (10px):** `eyebrow`, `label`, `caption`, `metadata`, `helperText`, `dialogFooter`, and `navLabel` use `text-[10px]`. Empty state descriptions (`EmptyState`) use `TYPOGRAPHY.bodySecondary` (`12px` sans, normal case).
- **Interactive control floor (11px / 12px):** `buttonSm` (`text-[11px]`), `button` (`text-xs` / 12px), `segmentedSm` (`text-[10px]`), and `segmentedMd` (`text-xs`).
- **Prohibited:** No typography token or inline text may use `text-[8px]` or below.

### Typography rules

- Use display typography for hierarchy, not for every label.
- Use monospace where it improves scanning of metrics, timestamps, labels, or aligned values—not as a blanket requirement for all text.
- Use `tabular-nums` for changing or comparable numbers where alignment matters.
- Avoid excessive uppercase and letter spacing in long labels, instructions, helper text, and content users must read continuously.
- Keep supporting text visibly secondary but comfortably readable. Do not shrink important content merely to make a screen look denser.
- Let hierarchy come from a small number of clear levels; do not introduce near-identical styles for every component.
- Text must wrap or truncate intentionally on narrow screens. Do not allow long exercise names, values, or buttons to break layouts.

---

## 5. Spacing, layout, surfaces, and borders

### 5.1 Existing spatial tokens

Use the existing exports in `src/styles/tokens.ts`:

- `SPACING`: intent-based padding utilities aligned to the 4px grid (`none`, `compact` = `py-2 px-3`, `standard`, `section`, `hero`) plus component-specific entries such as badge and segmented-control padding.
- `GAP`: horizontal/grid gap scale (`none`, `micro` = 4px, `xs` = 8px, `sm` = 12px, `md` = 16px, `lg` = 24px, `xl` = 32px, `2xl` = 40px).
- `STACK_SPACING`: vertical rhythm scale with corresponding 4px-aligned size names.
- `RADIUS`: `badge`, `button`, `card`, `panel`, `pill`.
- `CONTROL_HEIGHT`: canonical height contract for interactive controls:
  - `sm`: `min-h-[32px] h-8` (compact inputs, secondary buttons)
  - `md`: `min-h-[40px] h-10` (standard inputs, default buttons)
  - `lg`: `min-h-[48px] h-12` (prominent actions, hero controls)
  - `touchTarget`: `min-h-[44px] min-w-[44px]` (accessible mobile tap boundary)
- `ICON_SIZE`, `NAV`, and `EDITOR_HEADER`: use where their existing scope fits.
- `SURFACE`, `BORDER`, and `SHADOW`: standard surface, border, and elevation choices.

Do not add another spacing or radius scale without proving the current system cannot express the requirement. A token's actual exported name and value in source takes precedence over a paraphrase in this document.

### 5.2 Density rules

- Prefer compact layouts that preserve readability and touch usability.
- Use consistent alignment and spacing within a screen; do not pad every nested container independently.
- Avoid cards inside cards unless the nested surface communicates a real grouping or interaction boundary.
- Use borders and surface contrast before adding shadows or glow.
- Reserve the largest padding and strongest surface treatment for genuinely prominent content, not ordinary metrics or every section.
- Do not add whitespace solely to make a screen feel “premium”; whitespace must support grouping and scanning.
- Use responsive layout changes to preserve hierarchy on mobile, not simply scale a desktop composition down.

### 5.3 Radius and elevation

- Reuse `RADIUS` role tokens rather than inventing arbitrary rounded values.
- **Zero-pill badge & control discipline:** All `Badge` components, metadata chips, and interactive controls use `RADIUS.badge` (`rounded-lg`) or `RADIUS.button` (`rounded-xl`). Reserve `RADIUS.pill` (`rounded-full`) exclusively for truly circular indicators (status dots, circular markers, avatar shapes) and the preserved active mobile bottom-navigation item treatment (`#mobile-nav-item-*` in `Layout.tsx`).
- **Card surface discipline:** Standard cards (`variant="standard"`) do not receive default box shadows (`SHADOW.elevation`). Surfaces are separated by border (`BORDER.standard`) and background (`SURFACE.default` / `SURFACE.subtle`). Restrained featured cards (`variant="featured"`, e.g. post-session PR summary) use `SURFACE.featured` (`bg-orange-500/5`) and `SEMANTIC_PALETTE.orange.borderSubtle`.
- Keep elevation levels limited. Elevation (`SHADOW.elevation`) is reserved for genuinely elevated surfaces (`variant="elevated"`, `Dialog`).
- Do not introduce decorative glows, halos, blur (`backdrop-blur`), or glass effects as card, overlay, header, toast, or input styling (`Card` supports `'left' | 'top'` accent borders only).

### 5.4 Touch targets

The canonical `CONTROL_HEIGHT` establishes `min-h-[32px]` (sm), `min-h-[40px]` (md), and `min-h-[48px]` (lg), alongside `CONTROL_HEIGHT.touchTarget` (`min-h-[44px] min-w-[44px]`). On mobile (`< sm`), interactive action buttons, checkboxes, dropdowns, `EmptyState` CTAs, `DataMaintenanceSection` primary action buttons, and dialog/footer controls (`PrivacyPolicyModal`) use `CONTROL_HEIGHT.touchTarget` (typically paired with `sm:min-h-[32px] sm:h-8 sm:min-w-0` or `sm:min-h-[40px] sm:h-10 sm:min-w-0` so desktop density stays unchanged) to enforce a **44 × 44 CSS-pixel minimum interactive target**. Compact visual controls may retain a 32px, 40px, or 44px visual boundary while expanding their invisible hit region via `h-12 w-12` / `h-12` containers or `::after` hit-padding (`StatCard` `detailAction` uses `after:-inset-y-2 after:-inset-x-1` for `>= 44px` vertical reach; mobile bottom navigation items, header sync trigger, `SessionView` set/exit/finish controls, and `WorkoutEditor` row actions maintain `>= 48dp` / non-overlapping horizontal clearance). Deliberate compact exceptions (narrow 7-column `Calendar` day cells below `340px`, and `StatCard` 28px info trigger expanded via `after:-inset-2` to 44px) are explicitly documented and covered by regression tests. Do not reduce touch targets merely to increase density.

---

## 6. Motion and interaction

### 6.1 Use the real motion API

The token module exports `DURATION` (`fast` 120ms, `standard` 160ms, `slow` 220ms, `chart` 360ms, `countUp` 420ms, `completion` 520ms), `TRANSITION`, and `MOTION_CONFIG`. `MOTION_CONFIG` is the sole canonical preset object in `src/styles/tokens.ts` (`viewEntrance`, `dialogSurface`, `tabContent`, `toast`, `calendarPanel`, `collapse`, `pulseSubtle`). `viewEntrance` (`220ms` ease-out, `6px` Y offset) is used for view drill-downs and the Dashboard unfinished-session warning banner. `dialogSurface` uses crisp opacity + `<=4px` vertical displacement without scale bounce and stays exclusive to `Dialog`. `tabContent` uses opacity `0 → 1` and `4px → 0` Y offset over `DURATION.standard` (160ms) ease-out with no exit animation and is exclusive to primary tab content. `toast` uses opacity `0 → 1` and `4px → 0` Y offset over `DURATION.standard` (160ms) ease-out on entry, and opacity `1 → 0` and `0 → 2px` Y offset over `DURATION.fast` (120ms) ease-in on exit. `collapse` (`160ms` ease-out, `height: 0 → 'auto'`, `overflow-hidden`) is the standard preset for progressive disclosure and in-flow expansion (it is not mandatory for every collapsible element). Current production users are `SessionExerciseCard`, `HistorySessionDetail`, `HistorySessionsSection`, `HistoryMonthlyReportsSection`, `RoutineAssignmentCard`, `BackupImportSection`, and `DataMaintenanceSection`. `pulseSubtle` remains limited to meaningful completion feedback.

`TRANSITION` provides property-specific CSS transitions coupled with `motion-reduce:transition-none` (including standalone `scale` on `TRANSITION.button` for `active:scale-[0.98]` and standalone `translate` on `TRANSITION.statReveal` for `translate-y-0.5`); prefer these over untargeted `transition-all`. For Framer Motion components, always resolve reduced-motion preference via `resolveReducedMotion(useReducedMotion())` (from `src/lib/utils.ts`), which returns an explicit boolean without calling `matchMedia` and falls back to `prefersReducedMotion()` only when `null` or `undefined` (safe during SSR or when `matchMedia` is unavailable). Downstream components receiving an already-resolved preference declare `shouldReduceMotion: boolean`.

Two intentional CSS-level motion exceptions live in `src/index.css` outside Framer Motion:
1. `.animate-stat-reveal` (`@keyframes gainlog-stat-reveal`): `160ms` ease-out opacity/translateY settle aligned with `DURATION.standard`, disabled under `@media (prefers-reduced-motion: reduce)` (`animation: none`).
2. Mobile Session keyboard-occlusion navigation adjustment (`.session-active:has(input:focus) nav` under `@media (max-width: 768px)`): `200ms` `transform`/`opacity` transition (`transition: transform 0.2s, opacity 0.2s`), disabled under `@media (prefers-reduced-motion: reduce)` (`transition: none`).

### 6.2 Motion rules

- Motion must communicate a state change, preserve spatial context, or provide useful interaction feedback.
- No decorative looping motion, idle floating, shimmer, or pulsing just to make a static screen feel alive.
- Prefer subtle, short transitions. Avoid delaying logging, navigation, or feedback for an animation.
- Respect `prefers-reduced-motion`; use `resolveReducedMotion(useReducedMotion())` so all motion-library animations and CSS transitions honor reduced-motion consistently.
- Do not animate large sections on every render or add staggered entrances to ordinary data lists without a clear usability benefit.
- Chart animation should be deliberate and restrained. Disable it where it delays reading, causes repeated visual noise, or harms performance.
- Use the established `MOTION_CONFIG` presets where appropriate rather than adding inline variants with slightly different timings.
- Interaction states must remain clear without motion: hover, pressed, selected, disabled, loading, success, and error should have visible non-animated cues.

- Selective `StatCard` value transition (`animateValue`, opt-in and `false` by default) is enabled only on Dashboard `Scheduled Streak` and `Strength Progress` (one-time per account, tracked in memory for the current application session and never persisted to `localStorage` or Firebase; never replayed after tab navigation), plus `SessionView` completion summary `Total Volume` (once per newly completed workout). Eligible finite, non-zero numeric values count up once per mount over `DURATION.countUp` (420ms) starting at `0` on the first visual frame using Motion's `useMotionValue` + `animate` updating a dedicated `aria-hidden="true"` DOM node (`data-stat-countup="true"`) with zero per-frame React renders, while an `.sr-only` sibling exposes the final formatted value immediately to assistive technology. Prefixes, suffixes, commas, decimals, negative signs, and custom `formatValue` functions are preserved; intermediate custom-formatted count-up frames that round to zero normalize signed zero (`-0.0`/`+0.0` → `0.0`). Zero, unavailable, non-numeric, `NaN`, and `Infinity` values skip count-up and do not consume Dashboard KPI animation permission. Subsequent value updates cancel any in-flight initial count-up and settle cleanly over `DURATION.standard` (160ms) via `TRANSITION.statReveal` without restarting count-up. Reduced-motion resolution preserves `MotionConfigContext` (`reducedMotion === 'always'`) and uses `resolveReducedMotion(useReducedMotion())` to render the final value immediately with no animation.
- Selective chart animations are enabled only on the primary Analytics e1RM `Area` series (`Estimated1RMProgressionSection`) and the History progression `Line` series (`HistoryProgressionChart`) using `isAnimationActive={shouldReduceMotion ? false : 'auto'}`, `animationDuration={DURATION.chart}` (`360ms`), and `animationEasing="ease-out"`, keyed via a compact FNV-1a signature over all rendered point identities and values (plus range, exercise, metric, and unit) and memoized against unrelated rerenders. Tooltips stay instantaneous (`isAnimationActive={false}`, `animationDuration={0}`); weekly bars, muscle targeting bars, pie charts, body-weight sparklines, and the mobile navigation active indicator stay static.
- Session completion feedback in `SessionHeaderBar` synchronizes both the expanding finish ring and the Finish button pulse on `DURATION.completion` (`520ms` ease-out) and disables both immediately under reduced motion.
- Exercise accordions in `SessionExerciseCard` animate open and close with `<AnimatePresence initial={false}>` using `MOTION_CONFIG.collapse` (`overflow-hidden`, 160ms). Exiting panels transfer focus out to the header button before applying `inert`, `aria-hidden="true"`, and `pointer-events-none`, preserving reduced-motion suppression, unsaved set inputs, and rapid toggle stability. The other `MOTION_CONFIG.collapse` users — `HistorySessionDetail`, `HistorySessionsSection`, `HistoryMonthlyReportsSection`, `RoutineAssignmentCard`, `BackupImportSection` (Paste JSON drawer), and `DataMaintenanceSection` (feedback banner) — apply the same `160ms` progressive-disclosure / in-flow expansion preset with reduced-motion suppression.
- Main-tab switches between Dashboard, History, Analytics, and Manage in `Layout.tsx` use `<AnimatePresence initial={false}>` and a keyed `motion.div` with `MOTION_CONFIG.tabContent` (`160ms` opacity + `4px` Y offset, no initial load entrance, no exit delay, no `mode="wait"`, no layout animation, and disabled under `prefers-reduced-motion`). Active `session` views render directly without the tab-content motion wrapper to preserve immediate workout input access. Navigation state updates synchronously independent of animation. `Dialog` renders via React `createPortal` into `document.body` (`fixed inset-0 z-[9999]`), ensuring dialogs opened mid-tab-transition always stack above sticky navigation, bottom navigation, and toast surfaces (`z-[60]`). `Dialog` is the sole owner of modal `Escape` handling, focus trapping, body scroll locking, and opener focus restoration, keeping scroll lock and trapping active until `AnimatePresence` exit completes (or releasing immediately under reduced motion and unmount).

**Current implementation caveat:** The existing token set contains more motion presets than every screen necessarily needs. Their existence is not a requirement to animate every component.

---

## 7. Shared UI primitives

Use and extend existing primitives before creating alternatives. The current `src/components/ui/index.ts` exports include:

| Primitive/helper | Contract |
|---|---|
| `Card` | Shared surface, border, radius, padding, and state/accent styling (`standard`, `elevated`, `interactive`, `recessed`, `selected`, `featured`, `warning`, `destructive` variants; `'left' | 'top'` accent variants; interactive cards highlight without press-scaling; `variant="selected"` preserves its orange border and subtle orange surface even on hover, focus, or pointer interaction rather than accepting neutral `hoverable` hover classes) |
| `Section` | Card-based section composition with optional `SectionHeader` whose bottom spacing (`mb-3`/`mb-4`/`mb-6`) scales with `padding` (`compact`/`standard`/`section`+) |
| `SectionHeader` | Reusable section heading, supporting description, and action |
| `StatCard` | Compact metric presentation with optional `info` explanation modal (`info.details` supports structured component breakdowns), sibling `detailAction` drill-down (`after:-inset-y-2 after:-inset-x-1` invisible `>= 44px` mobile hit padding), and opt-in `animateValue` (one-time 420ms `MotionValue` count-up starting at `0` with signed-zero normalization on intermediate custom-formatted frames and `.sr-only` final value + 160ms update settle; disabled cleanly when `false`, `disableAnimation`, `isUnavailable`, zero/non-numeric/`NaN`/`Infinity`, or reduced-motion); defaults to neutral `'zinc'` accent unless status requires semantic color |
| `AchievementCard` | Achievement/record-specific presentation; keep its role narrow |
| `Badge` | Compact status or category label (workout identity must use `WORKOUT_COLORS`, never a generic emerald `'workout'` tone; `subtle`/`outline` dark-surface text enforces `>= 4.6:1` WCAG contrast; `solid` selects `#000000` or `#ffffff` via WCAG `getRelativeLuminance` contrast ratio) |
| `Button` | Standardized button variants, sizes (`sm`, `md`, `lg`, `icon` at 44px min), `leftIcon`/`rightIcon`/`iconPosition` (supporting both left and right icons inside `size="icon"`), `loading` dimension preservation (`aria-busy`), focus/disabled states, and tactile button-only press scale (`active:scale-[0.98]`) |
| `Input`, `Textarea` | Shared text-entry controls using `placeholder-zinc-400` (`>= 4.5:1` WCAG contrast across standard and filled dark surfaces while keeping entered text visually dominant), semantic focus rings (`focus:ring-red-500/40` error, `focus:ring-emerald-500/40` success), strict `Error > Success > Helper` visual/message precedence (even for boolean `error={true}`), and merged deduplicated `aria-describedby` wired strictly to rendered error/helper/success IDs |
| `Checkbox` | Accessible checkbox primitive (`20×20` visual box, `CONTROL_HEIGHT.touchTarget` `44px` hit boundary in both labelled and unlabelled modes, `peer` focus ring, `Check` indicator, optional `<label>` binding) |
| `DropdownSelect` | Compact anchored dark listbox (`SURFACE.elevated`), Arrow/Home/End/Escape + keyboard type-ahead matching, focus restoration, and viewport clamping |
| `Banner` | Inline notice/alert variants (non-elevated by default; distinct semantic borders & subtle fills; no gradients or ping dots) |
| `Dialog` | Modal dialog surface rendered via `createPortal` into `document.body` (`z-[9999]`) with explicit accessible naming (`ariaLabel` / `aria-labelledby`), sole ownership of `Escape` handling, focus trapping, body scroll locking, and post-exit opener focus restoration (`initialFocusKey` resets focus for queued modals), and crisp 160ms opacity + <=4px vertical entrance |
| `EmptyState` | Shared no-content or no-results treatment (`44px` mobile CTA height via `CONTROL_HEIGHT.touchTarget`, compact `sm:min-h-[32px]` / `sm:min-h-[40px]` desktop override) |
| `SegmentedControl` | Compact choice among a small set of options using pure CSS opacity active indicator (zero Framer Motion `layoutId`) |
| `Grid`, `Stack` | Shared layout composition |
| `ListRow` | Repeated list-row pattern using `TRANSITION.interactive` without press-scaling |
| `ProgressBar` | Accessible `role="progressbar"` meter with clamped 0–100 fill and semantic/custom color support |
| `ToggleChip` | Interactive `aria-pressed` tag/attribute selector button with `44px` mobile hit target (separate from non-interactive `Badge`) |
| `ChartTooltip` | Shared Recharts tooltip styling |
| `WorkoutColorIndicator` | Workout-type color marker |
| `Toast` | Transient notification queue (max 3 visible, FIFO pending queue that promotes on dismiss/expiry and never drops persistent or error toasts, ~4000ms auto-dismiss on noncritical tones, error/persistent toasts remain until dismissed) |
| `ErrorFallback` | Error-boundary fallback |
| `renderIcon` | Shared icon resolution helper |

Confirm the current exports and prop contracts before relying on this list. Do not add a second primitive for the same responsibility.

### 7.1 Component boundaries

- Primitives should own reusable presentation and interaction patterns, not domain calculations.
- Keep training calculations and business rules in their canonical utility/context layers; UI components consume their results.
- Prefer explicit, small variant APIs over arbitrary color overrides and many overlapping variants.
- Avoid creating a primitive for a single one-off use. A repeated pattern in two places is a signal to investigate—not automatic proof that abstraction is needed.
- Do not build a component solely to wrap another component without reducing duplication or clarifying a contract.
- Do not introduce external UI libraries without explicit approval.

### 7.2 Do not assume a primitive is unnecessary

A local-first app may still need loading, error, empty, offline, sync, and pending states. Do not reject a `Skeleton`, `Tabs`, drawer, or other pattern solely because it is absent today or because local reads are synchronous. First establish the real workflow and whether an existing primitive covers it. Add nothing speculatively, but do not forbid a justified requirement in advance.

---

## 8. Accessibility and responsive behavior

- Preserve semantic HTML and correct heading hierarchy.
- Every interactive control must be keyboard-operable, have a visible focus state, and expose an accessible name.
- Icon-only controls require an accessible `aria-label`; do not rely on native `title` hints alone.
- Keep focus visible and never remove outlines without an equivalent replacement.
- Provide non-color cues for selected, error, success, and workout-type states.
- Respect reduced motion and avoid interactions that require hover alone.
- Maintain readable contrast and text sizes, especially for micro-labels and muted text. Compact is not a reason to make essential information illegible.
- Ensure layouts work at narrow mobile widths, browser zoom, and large text settings where feasible.
- Do not use color, animation, or haptics as the only feedback for a meaningful state change.
- Preserve hit areas and spacing for controls used while training, including when users are moving quickly between sets.

---

## 9. Data visualization

Charts exist to explain training history and trends, not decorate the dashboard.

- Reuse `CHART_THEME`, `CHART_GRID_PROPS`, `CHART_AXIS_PROPS`, `CHART_TOOLTIP_CURSOR`, and existing `ChartTooltip` patterns.
- Give series colors stable meanings within a chart (`indigo` for Estimated 1RM & exercise strength progression with `CHART_THEME.orange` active point emphasis, `emerald` for muscle targeting bars, weekly training trend bars, and volume heatmap intensity, `WORKOUT_COLORS` with neutral `zinc` fallback for `Session Type Distribution`, neutral `zinc` with optional `orange` latest-point marker for body weight trend without implying weight gain/loss is good or bad).
- Use direct labels, legends, units, `aria-label` descriptions, explicit window scopes, and non-color distinctions (such as dimming partial/in-progress Mon–Sun weeks alongside explicit `'Partial / In-progress week'` labels and distinguishing primary-category tonnage from 15-muscle weighted WSE) when they materially help interpretation.
- Keep gridlines and axes visually subordinate to the data.
- Avoid 3D charts, unnecessary gradients, heavy borders, excessive gridlines, and animation that delays interpretation. The primary Estimated 1RM Progression `AreaChart` uses a flat low-opacity indigo fill (`fillOpacity={0.08}`) without SVG gradients, shadows, or glow.
- Use a clear empty state or explicit insufficient-baseline message (`Building baseline`, `Need 2+ active days in window`) when data is unavailable; do not imply zero when the correct state is unknown or not applicable.
- Ensure charts remain interpretable without color alone and test tooltips/legends on touch devices.
- Do not duplicate or recalculate domain metrics inside chart components. Consume canonical derived values.

---

## 10. Adding or changing tokens and primitives

Before implementation, identify the existing token/component and explain why it is insufficient.

### Add a token only when

- It represents a distinct semantic role or a real, repeated visual need.
- It cannot be expressed cleanly by extending an existing token.
- Its name communicates intent rather than merely its current numeric value.
- It has been checked against existing tokens and documented semantic aliases.
- All relevant consumers and tests are updated.

### Add a primitive only when

1. A real repeated pattern exists or a meaningful shared interaction contract is required.
2. No existing primitive can be extended cleanly.
3. The proposed API remains narrow and semantic.
4. It consumes existing tokens and preserves accessibility.
5. It is exported through `src/components/ui/index.ts`.
6. This document and relevant tests are updated in the same change.
7. Any primitive it fully replaces is removed in the same change.

### For visual refactors

- Avoid unrelated changes to routine progression, workout logging, persistence, sync, muscle attribution, recovery, or analytics calculations.
- Keep changes scoped and reviewable.
- Check all affected callers and screen states, not only the component being edited.
- Do not claim a visual fix is verified without running available checks and inspecting the relevant screens where possible.

---

## 11. Enforcement and review checklist

Before completing UI work, verify:

- [ ] Existing tokens and primitives were searched before adding alternatives.
- [ ] No arbitrary colors, radius values, spacing values, typography styles, or motion presets were introduced without justification.
- [ ] The change improves clarity, hierarchy, density, or usability—not decoration alone.
- [ ] Accent colors and effects are restrained and semantically meaningful.
- [ ] Mobile layout, touch targets, focus states, contrast, and reduced motion were considered.
- [ ] Loading, empty, error, disabled, selected, and success states remain coherent where applicable.
- [ ] Shared components and all relevant consumers use consistent behavior.
- [ ] Data visualization uses canonical derived values and established chart tokens.
- [ ] Tests, lint/type checks, and build were run where available; actual results are reported.
- [ ] Documentation and tests were updated when the contract changed.

**Final standard:** GAINLOG should feel quiet until information or action matters. The interface earns attention through useful data, clear hierarchy, and reliable interaction—not through decoration.
