import { format, parseISO, subDays, differenceInCalendarDays, isValid } from 'date-fns';
import { ExerciseDefinition, ExerciseSnapshot, MuscleGroup } from '../types/fitness';

export type { MuscleGroup };

// -------------------------------------------------------------
// 15 CANONICAL ANATOMICAL GROUPS
// -------------------------------------------------------------

export const ALL_MUSCLE_GROUPS: readonly MuscleGroup[] = [
  'chest',
  'front_delts',
  'side_delts',
  'rear_delts',
  'lats',
  'upper_back',
  'lower_back',
  'biceps',
  'triceps',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'core',
] as const;

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, string> = {
  chest: 'Chest',
  front_delts: 'Front Delts',
  side_delts: 'Side Delts',
  rear_delts: 'Rear Delts',
  lats: 'Lats',
  upper_back: 'Upper Back',
  lower_back: 'Lower Back',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  quads: 'Quads',
  hamstrings: 'Hamstrings',
  glutes: 'Glutes',
  calves: 'Calves',
  core: 'Core',
};

// -------------------------------------------------------------
// THREE-TIER ROLE-TO-WEIGHT MAPPING
// -------------------------------------------------------------

export type MuscleInvolvementRole = 'primary' | 'secondary_strong' | 'secondary_moderate';

export interface MuscleInvolvement {
  muscle: MuscleGroup;
  role: MuscleInvolvementRole;
}

export const ROLE_WEIGHTS: Record<MuscleInvolvementRole, number> = {
  primary: 1.0,
  secondary_strong: 0.5,
  secondary_moderate: 0.25,
};

export function getRoleWeight(role: MuscleInvolvementRole): number {
  return ROLE_WEIGHTS[role] ?? 0;
}

// -------------------------------------------------------------
// ATTRIBUTION SOURCE & PROFILE CONTRACT
// -------------------------------------------------------------

export type AttributionSource = 'curated' | 'user_structured' | 'inferred' | 'unclassified';

export interface ExerciseMuscleProfile {
  source: AttributionSource;
  involvements: MuscleInvolvement[];
  targetFingerprint?: string;
}

export interface AttributionCoverageCounts {
  curatedSets: number;
  userStructuredSets: number;
  inferredSets: number;
  unclassifiedSets: number;
  totalEligibleSets: number;
}

/**
 * Normalizes an exercise target string into a lowercase, whitespace-collapsed fingerprint.
 */
export function normalizeTargetFingerprint(target: string | null | undefined): string {
  if (!target || typeof target !== 'string') return '';
  return target.trim().toLowerCase().replace(/\s+/g, ' ');
}

// -------------------------------------------------------------
// CURATED EXERCISE PROFILES REGISTRY (BUILT-IN e1 TO e41)
// With Fingerprint Guard to prevent silent misattribution
// Stabilizer-audited: only dynamic primary/secondary contributors
// -------------------------------------------------------------

interface CuratedProfileDefinition {
  targetFingerprint: string;
  involvements: MuscleInvolvement[];
}

export const CURATED_EXERCISE_PROFILES: Record<string, CuratedProfileDefinition> = {
  // e1: Incline DB Press ('Upper Chest')
  e1: {
    targetFingerprint: 'upper chest',
    involvements: [
      { muscle: 'chest', role: 'primary' },
      { muscle: 'front_delts', role: 'secondary_strong' },
      { muscle: 'triceps', role: 'secondary_strong' },
    ],
  },
  // e2: DB Shoulder Press ('Shoulders Overall')
  e2: {
    targetFingerprint: 'shoulders overall',
    involvements: [
      { muscle: 'front_delts', role: 'primary' },
      { muscle: 'triceps', role: 'secondary_strong' },
      { muscle: 'side_delts', role: 'secondary_moderate' },
    ],
  },
  // e3: Flat Machine Press ('Mid Chest')
  e3: {
    targetFingerprint: 'mid chest',
    involvements: [
      { muscle: 'chest', role: 'primary' },
      { muscle: 'triceps', role: 'secondary_strong' },
      { muscle: 'front_delts', role: 'secondary_moderate' },
    ],
  },
  // e4: Cable Lateral Raise ('Side Delts') - isolation
  e4: {
    targetFingerprint: 'side delts',
    involvements: [
      { muscle: 'side_delts', role: 'primary' },
    ],
  },
  // e5: V-Bar Pushdown ('Triceps')
  e5: {
    targetFingerprint: 'triceps',
    involvements: [
      { muscle: 'triceps', role: 'primary' },
    ],
  },
  // e6: Barbell Wrist Curl ('Inner Forearm')
  e6: {
    targetFingerprint: 'inner forearm',
    involvements: [
      { muscle: 'forearms', role: 'primary' },
    ],
  },
  // e7: Lat Pulldown (Wide) ('Lats Width') - biceps are secondary_strong; upper_back is secondary_moderate
  e7: {
    targetFingerprint: 'lats width',
    involvements: [
      { muscle: 'lats', role: 'primary' },
      { muscle: 'biceps', role: 'secondary_strong' },
      { muscle: 'upper_back', role: 'secondary_moderate' },
    ],
  },
  // e8: Seated Cable Row ('Mid-Back') - biceps are secondary_moderate in mid-back rows
  e8: {
    targetFingerprint: 'mid-back',
    involvements: [
      { muscle: 'upper_back', role: 'primary' },
      { muscle: 'lats', role: 'secondary_strong' },
      { muscle: 'rear_delts', role: 'secondary_moderate' },
      { muscle: 'biceps', role: 'secondary_moderate' },
    ],
  },
  // e9: Face Pulls ('Rear Delts') - posterior deltoid primary with upper back (rhomboids/traps) dynamic synergist
  e9: {
    targetFingerprint: 'rear delts',
    involvements: [
      { muscle: 'rear_delts', role: 'primary' },
      { muscle: 'upper_back', role: 'secondary_strong' },
    ],
  },
  // e10: Straight-Arm Pulldown ('Lats/V-Taper') - pure shoulder extension; triceps acts isometrically and is excluded
  e10: {
    targetFingerprint: 'lats/v-taper',
    involvements: [
      { muscle: 'lats', role: 'primary' },
      { muscle: 'upper_back', role: 'secondary_moderate' },
    ],
  },
  // e11: Hammer Curls ('Forearm/Bicep')
  e11: {
    targetFingerprint: 'forearm/bicep',
    involvements: [
      { muscle: 'biceps', role: 'primary' },
      { muscle: 'forearms', role: 'secondary_strong' },
    ],
  },
  // e12: Pec Deck Fly ('Inner Chest')
  e12: {
    targetFingerprint: 'inner chest',
    involvements: [
      { muscle: 'chest', role: 'primary' },
      { muscle: 'front_delts', role: 'secondary_moderate' },
    ],
  },
  // e13: Cable Crossover ('Chest Stretch')
  e13: {
    targetFingerprint: 'chest stretch',
    involvements: [
      { muscle: 'chest', role: 'primary' },
      { muscle: 'front_delts', role: 'secondary_moderate' },
    ],
  },
  // e14: Goblet Squat ('Quads/Glutes')
  e14: {
    targetFingerprint: 'quads/glutes',
    involvements: [
      { muscle: 'quads', role: 'primary' },
      { muscle: 'glutes', role: 'secondary_strong' },
    ],
  },
  // e15: Romanian Deadlift ('Hamstrings/Back')
  // Biomechanical Rationale: Dynamic hip extension powered by hamstrings (primary) and glutes (secondary_strong).
  // Spinal erectors (lower_back) maintain an isometric contraction against spinal flexion under heavy load;
  // attributed as secondary_moderate (0.25 WSE) to account for substantial recovery demand without equating
  // isometric stabilization to dynamic prime hip extension synergists (glutes).
  e15: {
    targetFingerprint: 'hamstrings/back',
    involvements: [
      { muscle: 'hamstrings', role: 'primary' },
      { muscle: 'glutes', role: 'secondary_strong' },
      { muscle: 'lower_back', role: 'secondary_moderate' },
    ],
  },
  // e16: Plate Pinch Holds ('Grip/Forearm')
  e16: {
    targetFingerprint: 'grip/forearm',
    involvements: [
      { muscle: 'forearms', role: 'primary' },
    ],
  },
  // e17: Incline Machine Press ('Upper Chest')
  e17: {
    targetFingerprint: 'upper chest',
    involvements: [
      { muscle: 'chest', role: 'primary' },
      { muscle: 'front_delts', role: 'secondary_strong' },
      { muscle: 'triceps', role: 'secondary_strong' },
    ],
  },
  // e18: Machine Shoulder Press ('Shoulders Mass')
  e18: {
    targetFingerprint: 'shoulders mass',
    involvements: [
      { muscle: 'front_delts', role: 'primary' },
      { muscle: 'triceps', role: 'secondary_strong' },
      { muscle: 'side_delts', role: 'secondary_moderate' },
    ],
  },
  // e19: DB Lateral Raise ('Side Delts')
  e19: {
    targetFingerprint: 'side delts',
    involvements: [
      { muscle: 'side_delts', role: 'primary' },
    ],
  },
  // e20: Reverse Pec Deck ('Rear Delts')
  e20: {
    targetFingerprint: 'rear delts',
    involvements: [
      { muscle: 'rear_delts', role: 'primary' },
      { muscle: 'upper_back', role: 'secondary_strong' },
    ],
  },
  // e21: Overhead Cable Ext. ('Tricep Long Head')
  e21: {
    targetFingerprint: 'tricep long head',
    involvements: [
      { muscle: 'triceps', role: 'primary' },
    ],
  },
  // e22: Reverse BB Curl ('Top Forearm') - pronated grip mechanically disadvantages biceps brachii
  e22: {
    targetFingerprint: 'top forearm',
    involvements: [
      { muscle: 'forearms', role: 'primary' },
      { muscle: 'biceps', role: 'secondary_moderate' },
    ],
  },
  // e23: Chest Supported Row ('Mid-Back') - biceps are secondary_moderate in rows
  e23: {
    targetFingerprint: 'mid-back',
    involvements: [
      { muscle: 'upper_back', role: 'primary' },
      { muscle: 'lats', role: 'secondary_strong' },
      { muscle: 'rear_delts', role: 'secondary_moderate' },
      { muscle: 'biceps', role: 'secondary_moderate' },
    ],
  },
  // e24: Lat Pulldown (Close) ('Lower Lats') - biceps are secondary_strong in close-grip pulldowns
  e24: {
    targetFingerprint: 'lower lats',
    involvements: [
      { muscle: 'lats', role: 'primary' },
      { muscle: 'biceps', role: 'secondary_strong' },
      { muscle: 'upper_back', role: 'secondary_moderate' },
    ],
  },
  // e25: Single-Arm Cable Fly ('Rear Delts')
  // Ambiguity Resolution: Verified against initialData.ts (target: 'Rear Delts', workout: Pull Day B / pull-b,
  // execution note: 'Stand upright; pull cable across body'). This is a single-arm standing reverse cable fly
  // performing horizontal shoulder abduction targeting the posterior deltoid, NOT an anterior chest fly.
  e25: {
    targetFingerprint: 'rear delts',
    involvements: [
      { muscle: 'rear_delts', role: 'primary' },
      { muscle: 'upper_back', role: 'secondary_moderate' },
    ],
  },
  // e26: EZ-Bar Bicep Curls ('Biceps')
  e26: {
    targetFingerprint: 'biceps',
    involvements: [
      { muscle: 'biceps', role: 'primary' },
    ],
  },
  // e27: Wrist Rotations (DB) ('Forearm Rot.')
  e27: {
    targetFingerprint: 'forearm rot.',
    involvements: [
      { muscle: 'forearms', role: 'primary' },
    ],
  },
  // e28: Machine Lat. Raise ('Side Delts')
  e28: {
    targetFingerprint: 'side delts',
    involvements: [
      { muscle: 'side_delts', role: 'primary' },
    ],
  },
  // e29: Leg Press ('Quads/Glutes')
  e29: {
    targetFingerprint: 'quads/glutes',
    involvements: [
      { muscle: 'quads', role: 'primary' },
      { muscle: 'glutes', role: 'secondary_strong' },
    ],
  },
  // e30: Glute Kickback ('Glutes')
  e30: {
    targetFingerprint: 'glutes',
    involvements: [
      { muscle: 'glutes', role: 'primary' },
      { muscle: 'hamstrings', role: 'secondary_moderate' },
    ],
  },
  // e31: Seated Calf Raise ('Calves')
  e31: {
    targetFingerprint: 'calves',
    involvements: [
      { muscle: 'calves', role: 'primary' },
    ],
  },
  // e32: Hanging Leg Raises ('Abs/Core')
  e32: {
    targetFingerprint: 'abs/core',
    involvements: [
      { muscle: 'core', role: 'primary' },
    ],
  },
  // e33: Behind-Back Curls ('Inner Forearm') - behind-the-back barbell wrist curls (wrist flexion only)
  e33: {
    targetFingerprint: 'inner forearm',
    involvements: [
      { muscle: 'forearms', role: 'primary' },
    ],
  },
  // e34: Cable Curl (Rope) ('Biceps/Peak')
  e34: {
    targetFingerprint: 'biceps/peak',
    involvements: [
      { muscle: 'biceps', role: 'primary' },
      { muscle: 'forearms', role: 'secondary_strong' },
    ],
  },
  // e35: Incline Barbell Press ('Upper Chest')
  e35: {
    targetFingerprint: 'upper chest',
    involvements: [
      { muscle: 'chest', role: 'primary' },
      { muscle: 'front_delts', role: 'secondary_strong' },
      { muscle: 'triceps', role: 'secondary_strong' },
    ],
  },
  // e36: Flat DB Press ('Mid Chest')
  e36: {
    targetFingerprint: 'mid chest',
    involvements: [
      { muscle: 'chest', role: 'primary' },
      { muscle: 'triceps', role: 'secondary_strong' },
      { muscle: 'front_delts', role: 'secondary_moderate' },
    ],
  },
  // e37: Weighted Pull-Up ('Lats/Back Width')
  e37: {
    targetFingerprint: 'lats/back width',
    involvements: [
      { muscle: 'lats', role: 'primary' },
      { muscle: 'upper_back', role: 'secondary_strong' },
      { muscle: 'biceps', role: 'secondary_strong' },
    ],
  },
  // e38: Close-Grip Bench Press ('Triceps')
  e38: {
    targetFingerprint: 'triceps',
    involvements: [
      { muscle: 'triceps', role: 'primary' },
      { muscle: 'chest', role: 'secondary_strong' },
    ],
  },
  // e39: Barbell Back Squat ('Quads/Glutes')
  e39: {
    targetFingerprint: 'quads/glutes',
    involvements: [
      { muscle: 'quads', role: 'primary' },
      { muscle: 'glutes', role: 'secondary_strong' },
    ],
  },
  // e40: Lying Leg Curl ('Hamstrings')
  e40: {
    targetFingerprint: 'hamstrings',
    involvements: [
      { muscle: 'hamstrings', role: 'primary' },
    ],
  },
  // e41: Standing Calf Raise ('Calves')
  e41: {
    targetFingerprint: 'calves',
    involvements: [
      { muscle: 'calves', role: 'primary' },
    ],
  },
};

// -------------------------------------------------------------
// CONSERVATIVE TARGET-TEXT INFERENCE
// Used when an exercise is not in the curated registry or when its
// fingerprint was modified by the user.
// -------------------------------------------------------------

export function inferMuscleProfileFromTarget(targetStr: string | null | undefined): ExerciseMuscleProfile {
  if (!targetStr || typeof targetStr !== 'string') {
    return { source: 'unclassified', involvements: [] };
  }

  const t = targetStr.trim().toLowerCase();
  if (
    !t ||
    t === 'general' ||
    t === 'unknown' ||
    t === 'unlisted' ||
    t === 'other' ||
    t === 'misc' ||
    t === 'miscellaneous' ||
    t === 'full body' ||
    t === 'cardio' ||
    t === 'conditioning' ||
    t === 'warmup' ||
    t === 'warm-up' ||
    t === 'mobility' ||
    t === 'stretching' ||
    t === 'recovery'
  ) {
    return { source: 'unclassified', involvements: [] };
  }

  const involvements: MuscleInvolvement[] = [];
  const addedMuscles = new Set<MuscleGroup>();

  const add = (muscle: MuscleGroup, role: MuscleInvolvementRole = 'primary') => {
    if (!addedMuscles.has(muscle)) {
      addedMuscles.add(muscle);
      involvements.push({ muscle, role });
    }
  };

  // Chest
  if (/\b(chest|pecs?|pectoral)\b/i.test(t)) {
    add('chest', 'primary');
  }

  // Shoulders / Delts
  if (/\b(side delts?|lateral delts?)\b/i.test(t)) {
    add('side_delts', 'primary');
  } else if (/\b(rear delts?|posterior delts?)\b/i.test(t)) {
    add('rear_delts', 'primary');
  } else if (/\b(front delts?|anterior delts?)\b/i.test(t)) {
    add('front_delts', 'primary');
  } else if (/\b(shoulders?|delts?)\b/i.test(t)) {
    add('front_delts', 'primary');
    add('side_delts', 'secondary_strong');
  }

  // Back / Lats / Traps / Erectors
  if (/\b(lats?|latissimus|v-taper)\b/i.test(t)) {
    add('lats', 'primary');
  }
  if (/\b(upper back|rhomboids?|traps?|trapezius)\b/i.test(t)) {
    add('upper_back', 'primary');
  }
  if (/\b(lower back|erectors?|lumbar)\b/i.test(t)) {
    add('lower_back', 'primary');
  }
  // Generic back fallback: ONLY runs if no specific back region was identified
  if (/\b(mid[- ]back|back)\b/i.test(t)) {
    if (!addedMuscles.has('lats') && !addedMuscles.has('upper_back') && !addedMuscles.has('lower_back')) {
      add('upper_back', 'primary');
      add('lats', 'secondary_strong');
    }
  }

  // Arms: Triceps / Biceps / Forearms
  if (/\b(triceps?)\b/i.test(t)) {
    add('triceps', 'primary');
  }
  if (/\b(biceps?)\b/i.test(t)) {
    add('biceps', 'primary');
  }
  if (/\b(forearms?|grip|wrists?)\b/i.test(t)) {
    add('forearms', 'primary');
  }
  if (/\b(arms?)\b/i.test(t) && !/\b(forearms?)\b/i.test(t)) {
    if (!addedMuscles.has('biceps') && !addedMuscles.has('triceps')) {
      add('biceps', 'primary');
    }
  }

  // Legs: Quads / Hamstrings / Glutes / Calves
  if (/\b(quads?|quadriceps)\b/i.test(t)) {
    add('quads', 'primary');
  }
  if (/\b(hamstrings?|hams)\b/i.test(t)) {
    add('hamstrings', 'primary');
  }
  if (/\b(glutes?|gluteus)\b/i.test(t)) {
    add('glutes', 'primary');
  }
  if (/\b(calves|calf)\b/i.test(t)) {
    add('calves', 'primary');
  }
  if (/\b(legs?|thighs?|squats?|adductors?)\b/i.test(t) && !addedMuscles.has('quads') && !addedMuscles.has('hamstrings')) {
    add('quads', 'primary');
    add('glutes', 'secondary_strong');
  }

  // Core
  if (/\b(core|abs?|abdominals?|obliques?|planks?)\b/i.test(t)) {
    add('core', 'primary');
  }

  if (involvements.length === 0) {
    return { source: 'unclassified', involvements: [] };
  }

  return {
    source: 'inferred',
    involvements,
    targetFingerprint: normalizeTargetFingerprint(targetStr),
  };
}

const ALL_MUSCLE_GROUP_SET = new Set<string>(ALL_MUSCLE_GROUPS);

function buildStructuredInvolvements(
  primaryMuscles?: readonly string[] | null,
  secondaryMuscles?: readonly string[] | null
): MuscleInvolvement[] {
  const seen = new Set<MuscleGroup>();
  const involvements: MuscleInvolvement[] = [];

  if (Array.isArray(primaryMuscles)) {
    for (const m of primaryMuscles) {
      if (ALL_MUSCLE_GROUP_SET.has(m) && !seen.has(m as MuscleGroup)) {
        const mg = m as MuscleGroup;
        seen.add(mg);
        involvements.push({ muscle: mg, role: 'primary' });
      }
    }
  }

  if (Array.isArray(secondaryMuscles)) {
    for (const m of secondaryMuscles) {
      if (ALL_MUSCLE_GROUP_SET.has(m) && !seen.has(m as MuscleGroup)) {
        const mg = m as MuscleGroup;
        seen.add(mg);
        involvements.push({ muscle: mg, role: 'secondary_strong' });
      }
    }
  }

  return involvements;
}

function structuredMatchesCurated(
  curated: CuratedProfileDefinition,
  primaryMuscles?: readonly string[] | null,
  secondaryMuscles?: readonly string[] | null
): boolean {
  const curatedPrimary = curated.involvements.filter((i) => i.role === 'primary').map((i) => i.muscle).sort();
  const curatedSecondary = curated.involvements.filter((i) => i.role !== 'primary').map((i) => i.muscle).sort();
  const p = Array.isArray(primaryMuscles) ? [...primaryMuscles].sort() : [];
  const s = Array.isArray(secondaryMuscles) ? [...secondaryMuscles].sort() : [];
  return (
    curatedPrimary.length === p.length &&
    curatedSecondary.length === s.length &&
    curatedPrimary.every((val, idx) => val === p[idx]) &&
    curatedSecondary.every((val, idx) => val === s[idx])
  );
}

/**
 * Resolves an exercise definition (or snapshot-like object) to its ExerciseMuscleProfile.
 * - Matches built-in curated WSE profiles when ID and target/structured muscles still align.
 * - Honors explicit structured primaryMuscles / secondaryMuscles whenever present.
 * - Falls back to conservative target-text inference only when structured muscles are absent.
 * - Returns unclassified when metadata is incomplete or unknown (never fabricates muscles).
 */
export function resolveExerciseMuscleProfile(
  def: (Partial<ExerciseDefinition> & { metadataIncomplete?: boolean }) | null | undefined
): ExerciseMuscleProfile {
  if (!def) {
    return { source: 'unclassified', involvements: [] };
  }

  const structuredInvolvements = buildStructuredInvolvements(def.primaryMuscles, def.secondaryMuscles);
  const id = def.id;
  const curated = id ? CURATED_EXERCISE_PROFILES[id] : undefined;
  const currentFp = normalizeTargetFingerprint(def.target);

  if (curated) {
    const hasStructured = structuredInvolvements.length > 0;
    const fpMatches = currentFp === curated.targetFingerprint;
    const structuredAligned = !hasStructured || structuredMatchesCurated(curated, def.primaryMuscles, def.secondaryMuscles);

    if (fpMatches && structuredAligned) {
      return {
        source: 'curated',
        involvements: curated.involvements,
        targetFingerprint: currentFp,
      };
    }

    if (hasStructured) {
      return {
        source: 'user_structured',
        involvements: structuredInvolvements,
        ...(currentFp ? { targetFingerprint: currentFp } : {}),
      };
    }

    return inferMuscleProfileFromTarget(def.target);
  }

  if (structuredInvolvements.length > 0) {
    return {
      source: 'user_structured',
      involvements: structuredInvolvements,
      ...(currentFp ? { targetFingerprint: currentFp } : {}),
    };
  }

  if (def.metadataIncomplete) {
    return inferMuscleProfileFromTarget(def.target);
  }

  return inferMuscleProfileFromTarget(def.target);
}

/**
 * Resolves muscle attribution strictly from an immutable ExerciseSnapshot when present,
 * falling back to the current ExerciseDefinition only for legacy logs lacking a valid snapshot.
 */
export function resolveSnapshotMuscleProfile(
  snapshot: ExerciseSnapshot | null | undefined,
  fallbackDef?: ExerciseDefinition | null
): ExerciseMuscleProfile {
  if (snapshot) {
    return resolveExerciseMuscleProfile({
      id: snapshot.exerciseDefinitionId,
      target: snapshot.target || '',
      primaryMuscles: snapshot.primaryMuscles,
      secondaryMuscles: snapshot.secondaryMuscles,
      metadataIncomplete: snapshot.metadataIncomplete,
    });
  }
  return resolveExerciseMuscleProfile(fallbackDef);
}

// -------------------------------------------------------------
// PURE SELECTOR RESULTS & TYPES
// -------------------------------------------------------------

export interface MuscleGroupBalance {
  muscle: MuscleGroup;
  label: string;
  wse: number;
  sharePercent: number;
}

export interface AttributionCoverageSummary extends AttributionCoverageCounts {
  coveragePercent: number | null;
}

export interface MuscleBalanceResult {
  /** Top 6 ranked muscle groups */
  groups: MuscleGroupBalance[];
  /** All 15 canonical anatomical groups including 0-exposure groups */
  allGroups: MuscleGroupBalance[];
  totalAttributedWSE: number;
  coverage: AttributionCoverageSummary;
}

export interface MuscleRecoveryItem {
  muscle: MuscleGroup;
  label: string;
  residualStimulus: number;
  recentStimulus: number;
  lastTrainedInWindow: string | null;
  daysAgo: number | null;
  relativeLabel: string;
  lifetimeLastTrainedDate: string | null;
}

export interface MuscleRecoveryResult {
  items: MuscleRecoveryItem[];
  referenceDate: string;
  windowStartDate: string;
  windowEndDate: string;
  maxResidualStimulus: number;
}

/**
 * Strictly validates a YYYY-MM-DD date string for format and calendar validity.
 * Rejects invalid types with TypeError and invalid format/calendar dates with RangeError.
 */
function validateDateString(dateInput: string, paramName: string): { parsed: Date; formatted: string } {
  if (typeof dateInput !== 'string') {
    throw new TypeError(`${paramName} must be a string in YYYY-MM-DD format`);
  }
  const trimmed = dateInput.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new RangeError(`Invalid ${paramName} format: "${dateInput}". Expected YYYY-MM-DD.`);
  }
  const parsed = parseISO(trimmed);
  if (!isValid(parsed) || isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid ${paramName}: "${dateInput}".`);
  }
  const formatted = format(parsed, 'yyyy-MM-dd');
  if (formatted !== trimmed) {
    throw new RangeError(`Calendar invalid ${paramName}: "${dateInput}" (resolved to ${formatted}).`);
  }
  return { parsed, formatted };
}

// -------------------------------------------------------------
// PURE SELECTORS
// -------------------------------------------------------------

/**
 * Computes anatomical training distribution across all 15 muscle groups within [startDate, endDate].
 * Preserves zero-exposure groups in allGroups and returns top 6 in groups.
 * If totalEligibleSets === 0, coveragePercent is returned as null.
 * Strictly validates startDate and endDate formats and calendar validity, rejecting inverted ranges.
 */
export function selectMuscleBalanceForRange(
  index: {
    muscleStimulusByDate: Record<string, Record<MuscleGroup, number>>;
    muscleAttributionCoverageByDate: Record<string, AttributionCoverageCounts>;
  },
  startDate: string,
  endDate: string
): MuscleBalanceResult {
  const validStart = validateDateString(startDate, 'startDate');
  const validEnd = validateDateString(endDate, 'endDate');

  if (validStart.formatted > validEnd.formatted) {
    throw new RangeError(
      `Invalid date range: startDate "${startDate}" is after endDate "${endDate}".`
    );
  }

  const startStr = validStart.formatted;
  const endStr = validEnd.formatted;

  const stimulusTotals: Record<MuscleGroup, number> = {} as any;
  ALL_MUSCLE_GROUPS.forEach(m => {
    stimulusTotals[m] = 0;
  });

  let totalCurated = 0;
  let totalUserStructured = 0;
  let totalInferred = 0;
  let totalUnclassified = 0;
  let totalEligible = 0;

  // Aggregate daily records within the requested interval [startStr, endStr]
  const dates = Object.keys(index.muscleStimulusByDate || {}).sort();
  dates.forEach(d => {
    if (d >= startStr && d <= endStr) {
      const dayStim = index.muscleStimulusByDate[d];
      if (dayStim) {
        ALL_MUSCLE_GROUPS.forEach(m => {
          stimulusTotals[m] += dayStim[m] || 0;
        });
      }

      const dayCov = index.muscleAttributionCoverageByDate?.[d];
      if (dayCov) {
        totalCurated += dayCov.curatedSets || 0;
        totalUserStructured += dayCov.userStructuredSets || 0;
        totalInferred += dayCov.inferredSets || 0;
        totalUnclassified += dayCov.unclassifiedSets || 0;
        totalEligible += dayCov.totalEligibleSets || 0;
      }
    }
  });

  let totalAttributedWSE = 0;
  ALL_MUSCLE_GROUPS.forEach(m => {
    stimulusTotals[m] = Math.round(stimulusTotals[m] * 100) / 100;
    totalAttributedWSE += stimulusTotals[m];
  });
  totalAttributedWSE = Math.round(totalAttributedWSE * 100) / 100;

  const allGroups: MuscleGroupBalance[] = ALL_MUSCLE_GROUPS.map(muscle => {
    const wse = stimulusTotals[muscle];
    const sharePercent = totalAttributedWSE > 0
      ? Math.round((wse / totalAttributedWSE) * 1000) / 10
      : 0;
    return {
      muscle,
      label: MUSCLE_GROUP_LABELS[muscle],
      wse,
      sharePercent,
    };
  }).sort((a, b) => b.wse - a.wse || a.label.localeCompare(b.label));

  const coveragePercent = totalEligible > 0
    ? Math.round(((totalCurated + totalUserStructured + totalInferred) / totalEligible) * 1000) / 10
    : null;

  const coverage: AttributionCoverageSummary = {
    curatedSets: totalCurated,
    userStructuredSets: totalUserStructured,
    inferredSets: totalInferred,
    unclassifiedSets: totalUnclassified,
    totalEligibleSets: totalEligible,
    coveragePercent,
  };

  return {
    groups: allGroups.slice(0, 6),
    allGroups,
    totalAttributedWSE,
    coverage,
  };
}

/**
 * Computes 14-day recency-weighted residual stimulus indicator using deterministic reference date.
 * Formula: R_m = sum_{d=0}^{13} dailyWSE_{m,d} * 2^(-d / 2)
 * All daily stimulus is summed per muscle before applying decay. Future dates are excluded.
 * Preserves full internal precision for residualStimulus, maxResidualStimulus, and sorting.
 */
function resolveReferenceDateStrict(referenceDateInput: Date | string): { validRef: Date; refDateStr: string } {
  if (!referenceDateInput) {
    throw new TypeError('selectMuscleRecovery requires an explicit referenceDate (Date instance or YYYY-MM-DD string)');
  }

  if (typeof referenceDateInput === 'string') {
    const validated = validateDateString(referenceDateInput, 'referenceDate');
    return { validRef: validated.parsed, refDateStr: validated.formatted };
  }

  if (referenceDateInput instanceof Date) {
    if (!isValid(referenceDateInput) || isNaN(referenceDateInput.getTime())) {
      throw new RangeError('Invalid Date object provided to selectMuscleRecovery.');
    }
    return { validRef: referenceDateInput, refDateStr: format(referenceDateInput, 'yyyy-MM-dd') };
  }

  throw new TypeError(`Unexpected referenceDate type: ${typeof referenceDateInput}. Expected Date or string.`);
}

export function selectMuscleRecovery(
  index: {
    muscleStimulusByDate: Record<string, Record<MuscleGroup, number>>;
    lifetimeLastTrainedDateByMuscle: Record<MuscleGroup, string | null>;
  },
  referenceDateInput: Date | string
): MuscleRecoveryResult {
  const { validRef, refDateStr } = resolveReferenceDateStrict(referenceDateInput);

  const windowStartDate = format(subDays(validRef, 13), 'yyyy-MM-dd');

  const residualTotals: Record<MuscleGroup, number> = {} as any;
  const recentTotals: Record<MuscleGroup, number> = {} as any;
  const lastTrainedInWindow: Record<MuscleGroup, string | null> = {} as any;

  ALL_MUSCLE_GROUPS.forEach(m => {
    residualTotals[m] = 0;
    recentTotals[m] = 0;
    lastTrainedInWindow[m] = null;
  });

  // Evaluate day 0 (today) down to day 13 (13 days prior)
  for (let ageInDays = 0; ageInDays <= 13; ageInDays++) {
    const curDate = subDays(validRef, ageInDays);
    const dateStr = format(curDate, 'yyyy-MM-dd');
    const dayStimulus = index.muscleStimulusByDate?.[dateStr];

    if (dayStimulus) {
      const decayFactor = Math.pow(2, -ageInDays / 2);

      ALL_MUSCLE_GROUPS.forEach(m => {
        const dailyWse = dayStimulus[m] || 0;
        if (dailyWse > 0) {
          residualTotals[m] += dailyWse * decayFactor;
          recentTotals[m] += dailyWse;
          // Capture the latest training date encountered (since ageInDays ascends from 0 to 13)
          if (!lastTrainedInWindow[m]) {
            lastTrainedInWindow[m] = dateStr;
          }
        }
      });
    }
  }

  let maxResidual = 0;

  const items: MuscleRecoveryItem[] = ALL_MUSCLE_GROUPS.map(muscle => {
    // Preserve full internal precision for sorting and maximum determination
    const residualStimulus = residualTotals[muscle];
    const recentStimulus = recentTotals[muscle];
    if (residualStimulus > maxResidual) maxResidual = residualStimulus;

    const trainedDateStr = lastTrainedInWindow[muscle];
    let daysAgo: number | null = null;
    let relativeLabel = 'No recent history';

    if (trainedDateStr) {
      const parsed = parseISO(trainedDateStr);
      if (isValid(parsed)) {
        daysAgo = differenceInCalendarDays(validRef, parsed);
        if (daysAgo === 0) {
          relativeLabel = 'Today';
        } else if (daysAgo === 1) {
          relativeLabel = 'Yesterday';
        } else {
          relativeLabel = `${daysAgo}d ago`;
        }
      }
    }

    const lifetimeLastTrainedDate = index.lifetimeLastTrainedDateByMuscle?.[muscle] ?? null;

    return {
      muscle,
      label: MUSCLE_GROUP_LABELS[muscle],
      residualStimulus,
      recentStimulus,
      lastTrainedInWindow: trainedDateStr,
      daysAgo,
      relativeLabel,
      lifetimeLastTrainedDate,
    };
  }).sort((a, b) => b.residualStimulus - a.residualStimulus || a.label.localeCompare(b.label));

  return {
    items,
    referenceDate: refDateStr,
    windowStartDate,
    windowEndDate: refDateStr,
    maxResidualStimulus: maxResidual,
  };
}

export type WorkloadContextComparisonStatus =
  | 'valid'
  | 'new_activity'
  | 'no_prior_wse'
  | 'no_wse_recorded';

export interface MuscleWorkloadWindowSummary {
  days: 7 | 14 | 28;
  currentRange: { start: string; end: string };
  previousRange: { start: string; end: string };
  current: MuscleBalanceResult;
  previous: MuscleBalanceResult;
  comparisonStatus: WorkloadContextComparisonStatus;
  changePct: number | null;
  deltaWSE: number;
}

export interface MuscleWorkloadContextResult {
  referenceDate: string;
  window7d: MuscleWorkloadWindowSummary;
  window14d: MuscleWorkloadWindowSummary;
  window28d: MuscleWorkloadWindowSummary;
  residual14d: MuscleRecoveryResult;
}

function buildWorkloadWindowSummary(
  index: {
    muscleStimulusByDate: Record<string, Record<MuscleGroup, number>>;
    muscleAttributionCoverageByDate: Record<string, AttributionCoverageCounts>;
  },
  validRef: Date,
  refDateStr: string,
  days: 7 | 14 | 28
): MuscleWorkloadWindowSummary {
  const curStart = format(subDays(validRef, days - 1), 'yyyy-MM-dd');
  const prevEnd = format(subDays(validRef, days), 'yyyy-MM-dd');
  const prevStart = format(subDays(validRef, (2 * days) - 1), 'yyyy-MM-dd');

  const current = selectMuscleBalanceForRange(index, curStart, refDateStr);
  const previous = selectMuscleBalanceForRange(index, prevStart, prevEnd);

  const curTotal = current.totalAttributedWSE;
  const prevTotal = previous.totalAttributedWSE;
  const deltaWSE = Math.round((curTotal - prevTotal) * 100) / 100;

  let comparisonStatus: WorkloadContextComparisonStatus = 'no_wse_recorded';
  let changePct: number | null = null;

  if (prevTotal > 0) {
    comparisonStatus = 'valid';
    changePct = Math.round(((curTotal - prevTotal) / prevTotal) * 100);
  } else if (curTotal > 0) {
    comparisonStatus = previous.coverage.totalEligibleSets > 0 ? 'no_prior_wse' : 'new_activity';
  }

  return {
    days,
    currentRange: { start: curStart, end: refDateStr },
    previousRange: { start: prevStart, end: prevEnd },
    current,
    previous,
    comparisonStatus,
    changePct,
    deltaWSE,
  };
}

/**
 * Phase D5: Exposes separate raw completed WSE summaries (7d, 14d, 28d) with prior equal-length
 * comparisons and attribution coverage alongside the canonical 14-day residual WSE model.
 * Keeps raw WSE and residual WSE strictly distinct without fabricating readiness or recovery scores.
 */
export function selectMuscleWorkloadContext(
  index: {
    muscleStimulusByDate: Record<string, Record<MuscleGroup, number>>;
    muscleAttributionCoverageByDate: Record<string, AttributionCoverageCounts>;
    lifetimeLastTrainedDateByMuscle: Record<MuscleGroup, string | null>;
  },
  referenceDateInput: Date | string
): MuscleWorkloadContextResult {
  const { validRef, refDateStr } = resolveReferenceDateStrict(referenceDateInput);
  return {
    referenceDate: refDateStr,
    window7d: buildWorkloadWindowSummary(index, validRef, refDateStr, 7),
    window14d: buildWorkloadWindowSummary(index, validRef, refDateStr, 14),
    window28d: buildWorkloadWindowSummary(index, validRef, refDateStr, 28),
    residual14d: selectMuscleRecovery(index, validRef),
  };
}
