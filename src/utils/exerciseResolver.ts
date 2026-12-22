import {
  EquipmentCategory,
  ExerciseDefinition,
  ExerciseLaterality,
  ExerciseLoadMode,
  ExerciseSnapshot,
  ExerciseTrackingMode,
  LegacyWorkoutExercise,
  MovementPattern,
  MuscleGroup,
  ResolvedRoutineExercise,
  Routine,
  RoutineExercise,
  SetLog,
} from '../types/fitness';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { generateId } from './generateId';
import {
  normalizeLegacyEquipmentToCategories,
  parseStrictWeight,
  sanitizeExerciseDefinition,
  sanitizeWorkoutSetCount,
} from './fitnessCalculations';
import { MUSCLE_GROUP_LABELS } from './muscleIntelligence';
import { DEFAULT_REST_SECONDS, parseDurationToSeconds } from './unitConversion';

const STANDARD_MUSCLE_CATEGORIES = [
  'Chest',
  'Shoulders',
  'Back',
  'Biceps',
  'Triceps',
  'Forearms',
  'Legs',
  'Core'
] as const;

export const MUSCLE_CATEGORIES = [
  ...STANDARD_MUSCLE_CATEGORIES,
  'Uncategorized'
] as const;

export type MuscleCategory = typeof MUSCLE_CATEGORIES[number];

export const EXERCISE_LOAD_MODES: readonly ExerciseLoadMode[] = [
  'external',
  'bodyweight',
  'added_load',
  'assistance'
] as const;

export const EXERCISE_LOAD_MODE_LABELS: Record<ExerciseLoadMode, string> = {
  external: 'External Load',
  bodyweight: 'Bodyweight Only',
  added_load: 'Bodyweight + Added Load',
  assistance: 'Assisted / Counterweight'
};

export const EXERCISE_TRACKING_MODES: readonly ExerciseTrackingMode[] = [
  'weight_reps',
  'reps_only',
  'duration',
  'distance',
] as const;

export const EXERCISE_TRACKING_MODE_LABELS: Record<ExerciseTrackingMode, string> = {
  weight_reps: 'Weight & Reps',
  reps_only: 'Reps Only',
  duration: 'Duration (sec)',
  distance: 'Distance',
};

export const EXERCISE_LATERALITY_OPTIONS: readonly ExerciseLaterality[] = [
  'bilateral',
  'unilateral',
  'alternating',
  'not_applicable',
] as const;

export const EXERCISE_LATERALITY_LABELS: Record<ExerciseLaterality, string> = {
  bilateral: 'Bilateral',
  unilateral: 'Unilateral',
  alternating: 'Alternating',
  not_applicable: 'Not Applicable',
};

export const EQUIPMENT_CATEGORIES: readonly EquipmentCategory[] = [
  'barbell',
  'dumbbell',
  'cable',
  'machine',
  'kettlebell',
  'bodyweight',
  'band',
  'smith_machine',
  'trap_bar',
  'ez_bar',
  'plate',
  'cardio_machine',
  'other',
] as const;

export const EQUIPMENT_CATEGORY_LABELS: Record<EquipmentCategory, string> = {
  barbell: 'Barbell',
  dumbbell: 'Dumbbell',
  cable: 'Cable',
  machine: 'Machine',
  kettlebell: 'Kettlebell',
  bodyweight: 'Bodyweight',
  band: 'Resistance Band',
  smith_machine: 'Smith Machine',
  trap_bar: 'Trap Bar',
  ez_bar: 'EZ-Bar',
  plate: 'Plate',
  cardio_machine: 'Cardio Machine',
  other: 'Other',
};

export const MOVEMENT_PATTERNS: readonly MovementPattern[] = [
  'horizontal_push',
  'vertical_push',
  'horizontal_pull',
  'vertical_pull',
  'squat',
  'hinge',
  'lunge',
  'carry',
  'core_stability',
  'rotation'
] as const;

export type MovementPatternCategory = MovementPattern | 'unclassified';

export const MOVEMENT_PATTERN_LABELS: Record<MovementPatternCategory, string> = {
  horizontal_push: 'Horizontal Push',
  vertical_push: 'Vertical Push',
  horizontal_pull: 'Horizontal Pull',
  vertical_pull: 'Vertical Pull',
  squat: 'Squat',
  hinge: 'Hinge',
  lunge: 'Lunge',
  carry: 'Carry',
  core_stability: 'Core Stability',
  rotation: 'Rotation',
  unclassified: 'Unclassified'
};

const VALID_LOAD_MODE_SET = new Set<string>(EXERCISE_LOAD_MODES);
const VALID_MOVEMENT_PATTERN_SET = new Set<string>(MOVEMENT_PATTERNS);
const VALID_TRACKING_MODE_SET = new Set<string>(EXERCISE_TRACKING_MODES);
const VALID_EQUIPMENT_SET = new Set<string>(EQUIPMENT_CATEGORIES);

export function isValidExerciseLoadMode(val: unknown): val is ExerciseLoadMode {
  return typeof val === 'string' && VALID_LOAD_MODE_SET.has(val.trim());
}

export function isValidMovementPattern(val: unknown): val is MovementPattern {
  return typeof val === 'string' && VALID_MOVEMENT_PATTERN_SET.has(val.trim());
}

export function isValidTrackingMode(val: unknown): val is ExerciseTrackingMode {
  return typeof val === 'string' && VALID_TRACKING_MODE_SET.has(val.trim());
}

export function isValidEquipmentCategory(val: unknown): val is EquipmentCategory {
  return typeof val === 'string' && VALID_EQUIPMENT_SET.has(val.trim());
}

/**
 * Resolves tracking mode strictly for historical session display/editing:
 * 1. Historical ExerciseSnapshot.trackingMode when present (explicitly invalid or incomplete stays 'unknown').
 * 2. Canonical exercise metadata only for legacy sessions whose snapshot lacks tracking metadata.
 * 3. Otherwise 'unknown' — never infers from changed live definitions.
 */
export function resolveHistoricalTrackingMode(
  snapshot?: Pick<ExerciseSnapshot, 'trackingMode' | 'metadataIncomplete'> | null,
  meta?: Pick<ResolvedExerciseMeta, 'trackingMode' | 'isUnknown' | 'metadataIncomplete'> | null
): ExerciseTrackingMode | 'unknown' {
  if (snapshot) {
    if (snapshot.metadataIncomplete === true) {
      return 'unknown';
    }
    if (snapshot.trackingMode !== undefined) {
      return isValidTrackingMode(snapshot.trackingMode) ? snapshot.trackingMode : 'unknown';
    }
  }
  if (meta && meta.isUnknown !== true && meta.metadataIncomplete !== true && isValidTrackingMode(meta.trackingMode)) {
    return meta.trackingMode;
  }
  return 'unknown';
}

export function formatEquipmentSummary(
  equipment: readonly EquipmentCategory[] | string | undefined | null,
  customEquipment?: string
): string {
  if (typeof equipment === 'string') {
    return equipment.trim();
  }
  const labels = (Array.isArray(equipment) ? equipment : [])
    .filter((eq) => eq !== 'other' || !customEquipment)
    .map((eq) => EQUIPMENT_CATEGORY_LABELS[eq] ?? eq);
  if (customEquipment && customEquipment.trim()) {
    labels.push(customEquipment.trim());
  }
  return labels.join(', ');
}

export type ExerciseLoadCapability = 'weighted' | 'bodyweight_assisted' | 'duration' | 'distance' | 'unknown';

export interface ExerciseLoadClassification {
  loadMode: ExerciseLoadMode | null;
  capability: ExerciseLoadCapability;
  isBodyweight: boolean;
  isAssisted: boolean;
  hasMeaningfulAddedLoad: boolean;
  isExplicitMode: boolean;
  isUnknown?: boolean;
  trackingMode?: ExerciseTrackingMode;
}

export interface ExerciseMetricEligibility {
  loadMode: ExerciseLoadMode | null;
  trackingMode: ExerciseTrackingMode | null;
  isKnown: boolean;
  hasValidMetadata: boolean;
  source: 'snapshot' | 'definition' | 'unknown';
  supportsExternalTonnage: boolean;
  supportsWeightPR: boolean;
  supportsE1RM: boolean;
  supportsRepBandPR: boolean;
  supportsRepTracking: boolean;
  supportsAddedLoad: boolean;
  supportsAssistance: boolean;
}

const UNKNOWN_METRIC_ELIGIBILITY: ExerciseMetricEligibility = {
  loadMode: null,
  trackingMode: null,
  isKnown: false,
  hasValidMetadata: false,
  source: 'unknown',
  supportsExternalTonnage: false,
  supportsWeightPR: false,
  supportsE1RM: false,
  supportsRepBandPR: false,
  supportsRepTracking: false,
  supportsAddedLoad: false,
  supportsAssistance: false,
};

/**
 * Single canonical resolver determining which strength/progression metrics are valid
 * for a given exercise instance.
 *
 * External tonnage, weight PR, e1RM, and rep-band PR strictly require:
 * - Known, valid exercise metadata (never isUnknown, missing definition, or incomplete snapshot).
 * - loadMode === 'external'.
 * - trackingMode === 'weight_reps'.
 *
 * Preserves valid immutable ExerciseSnapshot metadata for historical calculations even
 * after the live ExerciseDefinition is modified or deleted.
 */
export function resolveExerciseMetricEligibility(params: {
  snapshot?: ExerciseSnapshot | null;
  meta?: Pick<ResolvedExerciseMeta, 'loadMode' | 'resolvedLoadMode' | 'trackingMode' | 'isUnknown' | 'metadataIncomplete'> | null;
  rawDef?: Pick<ExerciseDefinition, 'name' | 'equipment' | 'customEquipment' | 'tags' | 'loadMode' | 'trackingMode'> | null;
}): ExerciseMetricEligibility {
  const { snapshot, meta, rawDef } = params;

  let loadMode: ExerciseLoadMode | null = null;
  let trackingMode: ExerciseTrackingMode | null = null;
  let source: 'snapshot' | 'definition' | 'unknown' = 'unknown';

  if (snapshot) {
    // Incomplete snapshots must never be promoted to confirmed external weight/reps metrics.
    if (snapshot.metadataIncomplete === true) {
      return UNKNOWN_METRIC_ELIGIBILITY;
    }

    const snapLoad = isValidExerciseLoadMode(snapshot.loadMode) ? snapshot.loadMode : null;
    const snapTracking = isValidTrackingMode(snapshot.trackingMode) ? snapshot.trackingMode : null;
    if (!snapLoad || !snapTracking) {
      return {
        ...UNKNOWN_METRIC_ELIGIBILITY,
        loadMode: snapLoad,
        trackingMode: snapTracking,
      };
    }

    loadMode = snapLoad;
    trackingMode = snapTracking;
    source = 'snapshot';
  } else if (meta) {
    if (meta.isUnknown === true || meta.metadataIncomplete === true) {
      return UNKNOWN_METRIC_ELIGIBILITY;
    }

    const metaLoad = isValidExerciseLoadMode(meta.resolvedLoadMode)
      ? meta.resolvedLoadMode
      : (isValidExerciseLoadMode(meta.loadMode) ? meta.loadMode : null);
    const metaTracking = isValidTrackingMode(meta.trackingMode) ? meta.trackingMode : null;
    if (!metaLoad || !metaTracking) {
      return {
        ...UNKNOWN_METRIC_ELIGIBILITY,
        loadMode: metaLoad,
        trackingMode: metaTracking,
      };
    }

    loadMode = metaLoad;
    trackingMode = metaTracking;
    source = 'definition';
  } else if (rawDef) {
    const defLoad = isValidExerciseLoadMode(rawDef.loadMode)
      ? rawDef.loadMode
      : resolveExerciseLoadMode(rawDef);
    const defTracking = isValidTrackingMode(rawDef.trackingMode) ? rawDef.trackingMode : null;
    if (!defLoad || !defTracking) {
      return {
        ...UNKNOWN_METRIC_ELIGIBILITY,
        loadMode: defLoad,
        trackingMode: defTracking,
      };
    }

    loadMode = defLoad;
    trackingMode = defTracking;
    source = 'definition';
  } else {
    return UNKNOWN_METRIC_ELIGIBILITY;
  }

  const isExternalWeightReps = loadMode === 'external' && trackingMode === 'weight_reps';
  return {
    loadMode,
    trackingMode,
    isKnown: true,
    hasValidMetadata: true,
    source,
    supportsExternalTonnage: isExternalWeightReps,
    supportsWeightPR: isExternalWeightReps,
    supportsE1RM: isExternalWeightReps,
    supportsRepBandPR: isExternalWeightReps,
    supportsRepTracking: trackingMode === 'weight_reps' || trackingMode === 'reps_only',
    supportsAddedLoad: loadMode === 'added_load' && trackingMode === 'weight_reps',
    supportsAssistance: loadMode === 'assistance' && trackingMode === 'weight_reps',
  };
}

const EXTERNAL_LOAD_EQUIPMENT_RE = /\b(barbell|dumbbell|dumbbells|db|cable|kettlebell|smith|ez[- ]?bar|trap[- ]?bar|plate)\b/i;
const BODYWEIGHT_EQUIPMENT_RE = /\b(bodyweight|body[- ]?weight|calisthenic|calisthenics|none|pull[- ]?up bar|dip bar|dip station)\b/i;
const BODYWEIGHT_NAME_RE =
  /\b(pull[- ]?ups?|chin[- ]?ups?|push[- ]?ups?|muscle[- ]?ups?|dips?|hanging leg raises?|leg raises?|toes[- ]?to[- ]?bar|planks?|side planks?|crunches?|sit[- ]?ups?|russian twists?|ab wheels?|inverted rows?|pistol squats?|nordic curls?|hollow holds?|l[- ]?sits?|dead hangs?)\b/i;
const ASSISTED_RE = /\bassisted\b/i;

export interface ExerciseSessionLikeForCapability {
  date?: string;
  doneSetsCount: number;
  sets: SetLog[];
}

function hasCompletedPositiveWeight(
  entry?: { sessions: ExerciseSessionLikeForCapability[] } | null,
  todayStr?: string
): boolean {
  if (!entry || !Array.isArray(entry.sessions)) return false;
  const cutoffToday = todayStr && /^\d{4}-\d{2}-\d{2}$/.test(todayStr) ? todayStr : null;
  for (const s of entry.sessions) {
    if (s.doneSetsCount <= 0) continue;
    if (cutoffToday && s.date && s.date > cutoffToday) continue;
    for (const set of s.sets) {
      if (!set.done) continue;
      if (parseStrictWeight(set.weight, 0.0001, 5000) !== null) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Canonical exercise load-mode classifier.
 * Honors explicit ExerciseDefinition.loadMode when set, and preserves conservative legacy fallback
 * when loadMode is undefined.
 */
export function classifyExerciseCapability(
  meta: {
    name?: string;
    equipment?: EquipmentCategory[] | string;
    customEquipment?: string;
    tags?: string[];
    loadMode?: ExerciseLoadMode;
    trackingMode?: ExerciseTrackingMode;
    isUnknown?: boolean;
    metadataIncomplete?: boolean;
  },
  entry?: { sessions: ExerciseSessionLikeForCapability[] } | null,
  todayStr?: string
): ExerciseLoadClassification {
  const validTrackingMode = isValidTrackingMode(meta.trackingMode) ? meta.trackingMode : undefined;

  if (meta.isUnknown === true || meta.metadataIncomplete === true) {
    return {
      loadMode: null,
      capability: 'unknown',
      isBodyweight: false,
      isAssisted: false,
      hasMeaningfulAddedLoad: false,
      isExplicitMode: false,
      isUnknown: true,
      ...(validTrackingMode ? { trackingMode: validTrackingMode } : {}),
    };
  }

  if (validTrackingMode === 'duration') {
    return {
      loadMode: isValidExerciseLoadMode(meta.loadMode) ? meta.loadMode : null,
      capability: 'duration',
      isBodyweight: false,
      isAssisted: false,
      hasMeaningfulAddedLoad: false,
      isExplicitMode: isValidExerciseLoadMode(meta.loadMode),
      trackingMode: 'duration',
    };
  }

  if (validTrackingMode === 'distance') {
    return {
      loadMode: isValidExerciseLoadMode(meta.loadMode) ? meta.loadMode : null,
      capability: 'distance',
      isBodyweight: false,
      isAssisted: false,
      hasMeaningfulAddedLoad: false,
      isExplicitMode: isValidExerciseLoadMode(meta.loadMode),
      trackingMode: 'distance',
    };
  }

  if (validTrackingMode === 'reps_only') {
    const explicitMode = isValidExerciseLoadMode(meta.loadMode) ? meta.loadMode : null;
    return {
      loadMode: explicitMode,
      capability: 'bodyweight_assisted',
      isBodyweight: explicitMode === 'bodyweight' || explicitMode === 'added_load',
      isAssisted: explicitMode === 'assistance',
      hasMeaningfulAddedLoad: false,
      isExplicitMode: explicitMode !== null,
      trackingMode: 'reps_only',
    };
  }

  if (isValidExerciseLoadMode(meta.loadMode)) {
    const mode = meta.loadMode;
    if (mode === 'external') {
      return {
        loadMode: 'external',
        capability: 'weighted',
        isBodyweight: false,
        isAssisted: false,
        hasMeaningfulAddedLoad: false,
        isExplicitMode: true,
        ...(validTrackingMode ? { trackingMode: validTrackingMode } : {}),
      };
    }
    if (mode === 'bodyweight') {
      return {
        loadMode: 'bodyweight',
        capability: 'bodyweight_assisted',
        isBodyweight: true,
        isAssisted: false,
        hasMeaningfulAddedLoad: false,
        isExplicitMode: true,
        ...(validTrackingMode ? { trackingMode: validTrackingMode } : {}),
      };
    }
    if (mode === 'assistance') {
      return {
        loadMode: 'assistance',
        capability: 'bodyweight_assisted',
        isBodyweight: false,
        isAssisted: true,
        hasMeaningfulAddedLoad: false,
        isExplicitMode: true,
        ...(validTrackingMode ? { trackingMode: validTrackingMode } : {}),
      };
    }
    return {
      loadMode: 'added_load',
      capability: 'bodyweight_assisted',
      isBodyweight: true,
      isAssisted: false,
      hasMeaningfulAddedLoad: entry ? hasCompletedPositiveWeight(entry, todayStr) : true,
      isExplicitMode: true,
      ...(validTrackingMode ? { trackingMode: validTrackingMode } : {}),
    };
  }

  const name = meta.name || '';
  const equipmentStr = formatEquipmentSummary(meta.equipment, meta.customEquipment);
  const tags = meta.tags || [];

  const isAssisted =
    ASSISTED_RE.test(name) ||
    ASSISTED_RE.test(equipmentStr) ||
    tags.some((t) => ASSISTED_RE.test(t));

  let isBodyweight = false;
  if (isAssisted) {
    isBodyweight = false;
  } else if (
    BODYWEIGHT_EQUIPMENT_RE.test(equipmentStr) ||
    tags.some((t) => /^(bodyweight|calisthenics)$/i.test(t.trim()))
  ) {
    isBodyweight = true;
  } else if (
    !EXTERNAL_LOAD_EQUIPMENT_RE.test(equipmentStr) &&
    !/\bmachine\b/i.test(equipmentStr) &&
    !EXTERNAL_LOAD_EQUIPMENT_RE.test(name) &&
    !/\bmachine\b/i.test(name) &&
    BODYWEIGHT_NAME_RE.test(name)
  ) {
    isBodyweight = true;
  }

  const capability: ExerciseLoadCapability =
    isAssisted || isBodyweight ? 'bodyweight_assisted' : 'weighted';

  const hasMeaningfulAddedLoad =
    capability === 'bodyweight_assisted' && !isAssisted
      ? hasCompletedPositiveWeight(entry, todayStr)
      : false;

  const loadMode: ExerciseLoadMode = isAssisted
    ? 'assistance'
    : isBodyweight
      ? (hasMeaningfulAddedLoad ? 'added_load' : 'bodyweight')
      : 'external';

  return {
    loadMode,
    capability,
    isBodyweight,
    isAssisted,
    hasMeaningfulAddedLoad,
    isExplicitMode: false
  };
}

export function resolveExerciseLoadMode(
  def?: Pick<ExerciseDefinition, 'name' | 'equipment' | 'customEquipment' | 'tags' | 'loadMode'> | null
): ExerciseLoadMode {
  if (!def) return 'external';
  if (isValidExerciseLoadMode(def.loadMode)) {
    return def.loadMode;
  }
  const cls = classifyExerciseCapability({
    name: def.name || '',
    equipment: def.equipment,
    customEquipment: def.customEquipment,
    tags: def.tags || [],
    loadMode: def.loadMode
  });
  if (cls.isBodyweight && /\bweighted\b/i.test(def.name || '')) {
    return 'added_load';
  }
  return cls.loadMode;
}

export function resolveMovementPattern(
  def?: (Pick<ExerciseDefinition, 'movementPattern' | 'tags'> & Partial<Pick<ExerciseDefinition, 'id' | 'name' | 'target'>>) | null
): MovementPatternCategory {
  if (!def) return 'unclassified';
  if (isValidMovementPattern(def.movementPattern)) {
    return def.movementPattern.trim() as MovementPattern;
  }
  if (Array.isArray(def.tags)) {
    for (const tag of def.tags) {
      const normalized = typeof tag === 'string' ? tag.trim().toLowerCase() : '';
      if (isValidMovementPattern(normalized)) {
        return normalized;
      }
    }
  }
  if (def.id && def.name && def.target) {
    const defaulted = applyBuiltInExerciseDefaults(sanitizeExerciseDefinition(def, def.id)).def;
    if (isValidMovementPattern(defaulted.movementPattern)) {
      return defaulted.movementPattern;
    }
  }
  return 'unclassified';
}

const MUSCLE_TO_LEGACY_CATEGORY: Record<MuscleGroup, MuscleCategory> = {
  chest: 'Chest',
  front_delts: 'Shoulders',
  side_delts: 'Shoulders',
  rear_delts: 'Shoulders',
  lats: 'Back',
  upper_back: 'Back',
  lower_back: 'Back',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  quads: 'Legs',
  hamstrings: 'Legs',
  glutes: 'Legs',
  calves: 'Legs',
  core: 'Core',
};

export function mapTargetToCategory(
  targetStr: string | null | undefined,
  primaryMuscles?: readonly MuscleGroup[] | null
): MuscleCategory {
  if (Array.isArray(primaryMuscles) && primaryMuscles.length > 0) {
    const cat = MUSCLE_TO_LEGACY_CATEGORY[primaryMuscles[0]];
    if (cat) return cat;
  }
  if (!targetStr || typeof targetStr !== 'string') return 'Uncategorized';
  const t = targetStr.trim().toLowerCase();
  if (!t || t === 'general' || t === 'unknown' || t === 'unlisted') return 'Uncategorized';

  if (t.includes('tricep')) return 'Triceps';
  if (t.includes('bicep')) return 'Biceps';
  if (t.includes('forearm') || t.includes('grip') || t.includes('wrist')) return 'Forearms';
  if (t.includes('arm')) return 'Biceps';

  if (t.includes('chest') || t.includes('pec')) return 'Chest';
  if (t.includes('shoulder') || t.includes('delt') || t.includes('trap')) return 'Shoulders';
  if (t.includes('back') || t.includes('lat') || t.includes('rhomboid') || t.includes('erector') || t.includes('spine')) return 'Back';
  if (t.includes('quad') || t.includes('hamstring') || t.includes('glute') || t.includes('calf') || t.includes('calves') || t.includes('leg') || t.includes('thigh') || t.includes('adductor')) return 'Legs';
  if (t.includes('core') || t.includes('ab') || t.includes('oblique') || t.includes('plank')) return 'Core';

  return 'Uncategorized';
}

export interface ResolvedExerciseMeta {
  id: string;
  name: string;
  aliases: string[];
  target: string;
  category: MuscleCategory;
  primaryMuscles: MuscleGroup[];
  secondaryMuscles: MuscleGroup[];
  tags: string[];
  equipment: string; // Formatted summary string for backwards-friendly display
  equipmentCategories: EquipmentCategory[];
  customEquipment?: string;
  instructions: string;
  loadMode?: ExerciseLoadMode;
  trackingMode: ExerciseTrackingMode;
  laterality?: ExerciseLaterality;
  movementPattern?: MovementPattern;
  resolvedLoadMode: ExerciseLoadMode;
  resolvedMovementPattern: MovementPatternCategory;
  archivedAt?: number;
  isUnknown?: boolean;
  metadataIncomplete?: boolean;
}

export function createExerciseDefinitionMap(defs: ExerciseDefinition[] | undefined | null): Map<string, ExerciseDefinition> {
  const map = new Map<string, ExerciseDefinition>();
  if (Array.isArray(defs)) {
    defs.forEach(def => {
      if (def && def.id) {
        map.set(def.id, def);
      }
    });
  }
  return map;
}

export const EMPTY_RESOLVED_EXERCISE: ResolvedExerciseMeta = {
  id: 'unknown',
  name: 'Unknown Exercise',
  aliases: [],
  target: '',
  category: 'Uncategorized',
  primaryMuscles: [],
  secondaryMuscles: [],
  tags: [],
  equipment: '',
  equipmentCategories: [],
  instructions: '',
  trackingMode: 'weight_reps',
  resolvedLoadMode: 'external',
  resolvedMovementPattern: 'unclassified',
  isUnknown: true
};

function normalizeBuiltInMatchText(val: unknown): string {
  return typeof val === 'string' ? val.trim().toLowerCase().replace(/\s+/g, ' ') : '';
}

let cachedDefaultBuiltInMap: Map<string, ExerciseDefinition> | null = null;
function getBuiltInDefinitionsMap(
  builtInDefs?: readonly ExerciseDefinition[] | Map<string, ExerciseDefinition>
): Map<string, ExerciseDefinition> {
  if (builtInDefs instanceof Map) {
    return builtInDefs;
  }
  if (builtInDefs && builtInDefs !== INITIAL_EXERCISE_DEFINITIONS) {
    return createExerciseDefinitionMap([...builtInDefs]);
  }
  if (!cachedDefaultBuiltInMap) {
    cachedDefaultBuiltInMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);
  }
  return cachedDefaultBuiltInMap;
}

/**
 * Safely fills missing structured metadata on built-in definitions strictly from
 * INITIAL_EXERCISE_DEFINITIONS without overwriting renamed, re-targeted, or explicitly customized fields.
 */
export function applyBuiltInExerciseDefaults(
  def: ExerciseDefinition,
  builtInDefs: readonly ExerciseDefinition[] | Map<string, ExerciseDefinition> = INITIAL_EXERCISE_DEFINITIONS
): { def: ExerciseDefinition; changed: boolean } {
  if (!def || !def.id) {
    return { def, changed: false };
  }

  const builtIn = getBuiltInDefinitionsMap(builtInDefs).get(def.id);
  if (!builtIn) {
    return { def, changed: false };
  }

  const targetMatches =
    !def.target ||
    normalizeBuiltInMatchText(def.target) === normalizeBuiltInMatchText(builtIn.target);
  if (
    normalizeBuiltInMatchText(def.name) !== normalizeBuiltInMatchText(builtIn.name) ||
    !targetMatches
  ) {
    return { def, changed: false };
  }

  let nextDef = def;
  let changed = false;

  if (!isValidMovementPattern(def.movementPattern) && isValidMovementPattern(builtIn.movementPattern)) {
    nextDef = { ...nextDef, movementPattern: builtIn.movementPattern };
    changed = true;
  }

  if (!isValidExerciseLoadMode(def.loadMode) && isValidExerciseLoadMode(builtIn.loadMode)) {
    nextDef = { ...nextDef, loadMode: builtIn.loadMode };
    changed = true;
  }

  if ((!Array.isArray(def.primaryMuscles) || def.primaryMuscles.length === 0) && builtIn.primaryMuscles.length > 0) {
    nextDef = {
      ...nextDef,
      primaryMuscles: [...builtIn.primaryMuscles],
      secondaryMuscles: Array.isArray(def.secondaryMuscles) && def.secondaryMuscles.length > 0
        ? def.secondaryMuscles
        : [...builtIn.secondaryMuscles],
    };
    changed = true;
  }

  if ((!Array.isArray(def.equipment) || def.equipment.length === 0) && builtIn.equipment.length > 0) {
    nextDef = { ...nextDef, equipment: [...builtIn.equipment] };
    changed = true;
  }

  if (!isValidTrackingMode(def.trackingMode) && isValidTrackingMode(builtIn.trackingMode)) {
    nextDef = { ...nextDef, trackingMode: builtIn.trackingMode };
    changed = true;
  }

  if (!def.laterality && builtIn.laterality) {
    nextDef = { ...nextDef, laterality: builtIn.laterality };
    changed = true;
  }

  if ((!def.aliases || def.aliases.length === 0) && builtIn.aliases && builtIn.aliases.length > 0) {
    nextDef = { ...nextDef, aliases: [...builtIn.aliases] };
    changed = true;
  }

  return { def: nextDef, changed };
}

export function backfillBuiltInExerciseDefinitions(
  defs: ExerciseDefinition[],
  builtInDefs: readonly ExerciseDefinition[] | Map<string, ExerciseDefinition> = INITIAL_EXERCISE_DEFINITIONS
): { defs: ExerciseDefinition[]; changed: boolean } {
  if (!Array.isArray(defs) || defs.length === 0) {
    return { defs: Array.isArray(defs) ? defs : [], changed: false };
  }

  const builtInMap = getBuiltInDefinitionsMap(builtInDefs);
  let anyChanged = false;
  const nextDefs = defs.map((def) => {
    const res = applyBuiltInExerciseDefaults(def, builtInMap);
    if (res.changed) {
      anyChanged = true;
    }
    return res.def;
  });

  return {
    defs: anyChanged ? nextDefs : defs,
    changed: anyChanged
  };
}

export function formatMuscleSummary(
  primaryMuscles?: readonly MuscleGroup[] | null,
  secondaryMuscles?: readonly MuscleGroup[] | null,
  fallbackTarget?: string
): string {
  const primary = (primaryMuscles || []).map((m) => MUSCLE_GROUP_LABELS[m] ?? m);
  if (primary.length > 0) {
    const secondary = (secondaryMuscles || []).map((m) => MUSCLE_GROUP_LABELS[m] ?? m);
    if (secondary.length > 0) {
      return `${primary.join(', ')} · ${secondary.join(', ')}`;
    }
    return primary.join(', ');
  }
  return fallbackTarget?.trim() || 'Unclassified';
}

/**
 * Canonical exercise identity resolver:
 * exerciseDefinitionId -> ExerciseDefinition -> ResolvedExerciseMeta
 * Never outputs raw IDs as names.
 */
export function resolveExercise(
  exerciseDefinitionId: string | null | undefined,
  defsMap: Map<string, ExerciseDefinition> | ExerciseDefinition[]
): ResolvedExerciseMeta {
  const map = Array.isArray(defsMap) ? createExerciseDefinitionMap(defsMap) : defsMap;
  const targetId = exerciseDefinitionId || '';
  const rawDef = targetId ? map.get(targetId) : undefined;

  if (rawDef) {
    const sanitized = sanitizeExerciseDefinition(rawDef, rawDef.id);
    const def = applyBuiltInExerciseDefaults(sanitized).def;
    const validLoadMode = isValidExerciseLoadMode(def.loadMode) ? def.loadMode : 'external';
    const validPattern = isValidMovementPattern(def.movementPattern) ? def.movementPattern : undefined;
    const { equipment: eqCats, customEquipment } = normalizeLegacyEquipmentToCategories(def.equipment, def.customEquipment);

    return {
      id: def.id,
      name: def.name || 'Unnamed Exercise',
      aliases: def.aliases || [],
      target: def.target || formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, ''),
      category: mapTargetToCategory(def.target, def.primaryMuscles),
      primaryMuscles: def.primaryMuscles || [],
      secondaryMuscles: def.secondaryMuscles || [],
      tags: def.tags || [],
      equipment: formatEquipmentSummary(eqCats, customEquipment),
      equipmentCategories: eqCats,
      ...(customEquipment ? { customEquipment } : {}),
      instructions: def.instructions || '',
      loadMode: validLoadMode,
      trackingMode: isValidTrackingMode(def.trackingMode) ? def.trackingMode : 'weight_reps',
      ...(def.laterality ? { laterality: def.laterality } : {}),
      ...(validPattern ? { movementPattern: validPattern } : {}),
      resolvedLoadMode: resolveExerciseLoadMode(def),
      resolvedMovementPattern: resolveMovementPattern(def),
      ...(def.archivedAt !== undefined ? { archivedAt: def.archivedAt } : {}),
      isUnknown: false
    };
  }

  return {
    ...EMPTY_RESOLVED_EXERCISE,
    id: targetId || 'unknown'
  };
}

/**
 * Resolves a RoutineExercise assignment with its canonical ExerciseDefinition (or a session substitution definition)
 * into a display-only object without mutating or leaking metadata between global and assignment scopes.
 */
export function resolveRoutineExercise(
  assignment: RoutineExercise,
  definitionsOrMap: ExerciseDefinition[] | Map<string, ExerciseDefinition> = [],
  performedExerciseDefinitionId?: string | null
): ResolvedRoutineExercise {
  const defsMap = Array.isArray(definitionsOrMap)
    ? createExerciseDefinitionMap(definitionsOrMap)
    : definitionsOrMap;

  const targetDefId = performedExerciseDefinitionId?.trim() || assignment.exerciseDefinitionId;
  const meta = resolveExercise(targetDefId, defsMap);
  const globalTags = [...(meta.tags || [])];
  const assignmentTags = [...(assignment.tags || [])];

  return {
    id: assignment.id || `${assignment.exerciseDefinitionId}_${assignment.order ?? 0}`,
    routineExerciseId: assignment.id || `${assignment.exerciseDefinitionId}_${assignment.order ?? 0}`,
    exerciseDefinitionId: meta.id,
    order: typeof assignment.order === 'number' ? assignment.order : 0,
    prescribedSets: sanitizeWorkoutSetCount(assignment.prescribedSets, 3),
    prescribedReps: assignment.prescribedReps || '10–12',
    restSeconds: parseDurationToSeconds(assignment.restSeconds) ?? DEFAULT_REST_SECONDS,
    note: assignment.note || '',
    assignmentTags,
    ...(assignment.setPrescriptions ? { setPrescriptions: assignment.setPrescriptions } : {}),
    ...(assignment.alternativeExerciseDefinitionIds
      ? { alternativeExerciseDefinitionIds: assignment.alternativeExerciseDefinitionIds }
      : {}),
    ...(assignment.supersetGroupId ? { supersetGroupId: assignment.supersetGroupId } : {}),
    name: meta.name,
    aliases: meta.aliases,
    target: meta.target,
    primaryMuscles: meta.primaryMuscles,
    secondaryMuscles: meta.secondaryMuscles,
    equipment: meta.equipmentCategories,
    ...(meta.customEquipment ? { customEquipment: meta.customEquipment } : {}),
    ...(meta.movementPattern ? { movementPattern: meta.movementPattern } : {}),
    loadMode: meta.resolvedLoadMode,
    trackingMode: meta.trackingMode,
    ...(meta.laterality ? { laterality: meta.laterality } : {}),
    instructions: meta.instructions,
    globalTags,
    ...(meta.archivedAt !== undefined ? { archivedAt: meta.archivedAt } : {}),
    // Display-only merged tags; callers must never copy this back into persisted objects
    tags: Array.from(new Set([...globalTags, ...assignmentTags])),
    isUnknown: meta.isUnknown,
  };
}

/**
 * Legacy-friendly adapter alias returning display-only resolved exercise view.
 * Guarantees assignment and global metadata stay isolated.
 */
export function resolveWorkoutExercise(
  we: RoutineExercise | LegacyWorkoutExercise | { exerciseDefinitionId?: string; exerciseId?: string; id?: string; order?: number; prescribedSets?: number; prescribedReps?: string; sets?: number; reps?: string; rest?: string; restSeconds?: number; note?: string; tags?: string[] },
  definitionsOrMap: ExerciseDefinition[] | Map<string, ExerciseDefinition> = []
): ResolvedRoutineExercise {
  const defId = we.exerciseDefinitionId || (we as LegacyWorkoutExercise).exerciseId || '';
  const normalizedAssignment: RoutineExercise = {
    id: (we as RoutineExercise).id || generateId(),
    exerciseDefinitionId: defId,
    order: typeof (we as RoutineExercise).order === 'number' ? (we as RoutineExercise).order : 0,
    prescribedSets: sanitizeWorkoutSetCount((we as RoutineExercise).prescribedSets ?? (we as any).sets, 3),
    prescribedReps: String((we as RoutineExercise).prescribedReps ?? (we as any).reps ?? '10–12'),
    restSeconds: parseDurationToSeconds((we as RoutineExercise).restSeconds ?? (we as any).rest) ?? DEFAULT_REST_SECONDS,
    note: we.note || '',
    tags: Array.isArray(we.tags) ? we.tags : [],
    ...((we as RoutineExercise).setPrescriptions ? { setPrescriptions: (we as RoutineExercise).setPrescriptions } : {}),
    ...((we as RoutineExercise).alternativeExerciseDefinitionIds
      ? { alternativeExerciseDefinitionIds: (we as RoutineExercise).alternativeExerciseDefinitionIds }
      : {}),
    ...((we as RoutineExercise).supersetGroupId ? { supersetGroupId: (we as RoutineExercise).supersetGroupId } : {}),
  };
  return resolveRoutineExercise(normalizedAssignment, definitionsOrMap);
}

/**
 * Case-insensitive, trimmed exercise search across name, aliases, primary/secondary muscles,
 * equipment (categories & custom text), movement pattern, and global user tags.
 */
export function matchesExerciseSearch(def: ExerciseDefinition, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  if ((def.name || '').toLowerCase().includes(q)) return true;
  if ((def.target || '').toLowerCase().includes(q)) return true;
  if (Array.isArray(def.aliases) && def.aliases.some((a) => a.toLowerCase().includes(q))) return true;
  if (Array.isArray(def.tags) && def.tags.some((t) => t.toLowerCase().includes(q))) return true;

  const checkMuscles = (muscles?: readonly MuscleGroup[]) =>
    Array.isArray(muscles) &&
    muscles.some((m) => m.toLowerCase().includes(q) || (MUSCLE_GROUP_LABELS[m] || '').toLowerCase().includes(q));

  if (checkMuscles(def.primaryMuscles) || checkMuscles(def.secondaryMuscles)) return true;

  if (
    Array.isArray(def.equipment) &&
    def.equipment.some((eq) => eq.toLowerCase().includes(q) || (EQUIPMENT_CATEGORY_LABELS[eq] || '').toLowerCase().includes(q))
  ) {
    return true;
  }
  if ((def.customEquipment || '').toLowerCase().includes(q)) return true;

  if (def.movementPattern) {
    const mpLabel = MOVEMENT_PATTERN_LABELS[def.movementPattern] || '';
    if (def.movementPattern.toLowerCase().includes(q) || mpLabel.toLowerCase().includes(q)) {
      return true;
    }
  }

  return false;
}

export interface ExerciseLibraryFilters {
  query?: string;
  muscle?: MuscleGroup | 'all';
  equipment?: EquipmentCategory | 'all';
  movementPattern?: MovementPattern | 'all';
  loadMode?: ExerciseLoadMode | 'all';
  trackingMode?: ExerciseTrackingMode | 'all';
  archiveFilter?: 'active' | 'archived' | 'all';
}

export function filterExerciseDefinitions(
  defs: readonly ExerciseDefinition[],
  filters: ExerciseLibraryFilters = {}
): ExerciseDefinition[] {
  const archiveFilter = filters.archiveFilter ?? 'active';
  return defs.filter((def) => {
    const isArchived = def.archivedAt !== undefined && def.archivedAt > 0;
    if (archiveFilter === 'active' && isArchived) return false;
    if (archiveFilter === 'archived' && !isArchived) return false;

    if (filters.query && !matchesExerciseSearch(def, filters.query)) return false;

    if (filters.muscle && filters.muscle !== 'all') {
      const hasMuscle =
        (def.primaryMuscles || []).includes(filters.muscle) ||
        (def.secondaryMuscles || []).includes(filters.muscle);
      if (!hasMuscle) return false;
    }

    if (filters.equipment && filters.equipment !== 'all') {
      if (!(def.equipment || []).includes(filters.equipment)) return false;
    }

    if (filters.movementPattern && filters.movementPattern !== 'all') {
      if (resolveMovementPattern(def) !== filters.movementPattern) return false;
    }

    if (filters.loadMode && filters.loadMode !== 'all') {
      if (resolveExerciseLoadMode(def) !== filters.loadMode) return false;
    }

    if (filters.trackingMode && filters.trackingMode !== 'all') {
      if (def.trackingMode !== filters.trackingMode) return false;
    }

    return true;
  });
}

export interface ExerciseUsageSummary {
  count: number;
  routines: { id: string; name: string; status: 'active' | 'archived'; placements: number }[];
}

export function getExerciseUsage(
  exerciseDefinitionId: string,
  routines: readonly Routine[]
): ExerciseUsageSummary {
  const usedIn: { id: string; name: string; status: 'active' | 'archived'; placements: number }[] = [];
  let totalCount = 0;

  for (const r of routines) {
    const placements = (r.exerciseAssignments || []).filter(
      (a) => a.exerciseDefinitionId === exerciseDefinitionId
    ).length;
    if (placements > 0) {
      usedIn.push({
        id: r.id,
        name: r.name,
        status: r.status,
        placements,
      });
      totalCount += placements;
    }
  }

  return {
    count: totalCount,
    routines: usedIn,
  };
}

const COMPOUND_KEYWORDS = [
  'squat',
  'bench',
  'deadlift',
  'overhead press',
  'ohp',
  'shoulder press',
  'incline',
  'row',
  'pull-up',
  'pullup',
  'chin-up',
  'lat pulldown',
  'leg press',
  'rdl'
];

function getCompoundScore(name: string): number {
  if (!name) return 0;
  const lower = name.toLowerCase();
  for (let i = 0; i < COMPOUND_KEYWORDS.length; i++) {
    if (lower.includes(COMPOUND_KEYWORDS[i])) {
      return 100 - i;
    }
  }
  return 0;
}

/**
 * Extracts priority and compound exercises based on global ExerciseDefinitions and RoutineAssignments.
 */
export function getPriorityExercises(
  defs: ExerciseDefinition[],
  routines: Routine[],
  defsMap: Map<string, ExerciseDefinition>
): { id: string; name: string; target: string }[] {
  const priorityList: { id: string; name: string; target: string }[] = [];
  const seenIds = new Set<string>();
  const activeDefs = defs.filter((d) => !d.archivedAt);

  // 1. Explicitly tagged global priority definitions
  activeDefs.forEach(def => {
    if (def.tags?.includes('priority') && !seenIds.has(def.id)) {
      seenIds.add(def.id);
      priorityList.push({
        id: def.id,
        name: def.name,
        target: def.target || formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, '')
      });
    }
  });

  // 2. Routine assignments tagged with priority
  routines.forEach(r => {
    if (r.status === 'archived') return;
    (r.exerciseAssignments || []).forEach((ex) => {
      if (ex.tags?.includes('priority') && ex.exerciseDefinitionId && !seenIds.has(ex.exerciseDefinitionId)) {
        const meta = resolveExercise(ex.exerciseDefinitionId, defsMap);
        if (!meta.archivedAt && !meta.isUnknown) {
          seenIds.add(meta.id);
          priorityList.push({ id: meta.id, name: meta.name, target: meta.target });
        }
      }
    });
  });

  // 3. Compound lifts fallback
  if (priorityList.length < 5) {
    const candidates: { id: string; name: string; target: string; score: number }[] = [];

    activeDefs.forEach(def => {
      if (!seenIds.has(def.id)) {
        const score = getCompoundScore(def.name);
        if (score > 0) {
          candidates.push({
            id: def.id,
            name: def.name,
            target: def.target || formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, ''),
            score
          });
        }
      }
    });

    candidates.sort((a, b) => b.score - a.score);

    for (const cand of candidates) {
      if (priorityList.length >= 6) break;
      if (!seenIds.has(cand.id)) {
        seenIds.add(cand.id);
        priorityList.push({ id: cand.id, name: cand.name, target: cand.target });
      }
    }
  }

  // 4. General fallback
  if (priorityList.length < 5) {
    for (const def of activeDefs) {
      if (priorityList.length >= 6) break;
      if (!seenIds.has(def.id)) {
        seenIds.add(def.id);
        priorityList.push({
          id: def.id,
          name: def.name,
          target: def.target || formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, '')
        });
      }
    }
  }

  return priorityList;
}
