import {
  ExerciseDefinition,
  ExerciseLoadMode,
  MovementPattern,
  SetLog,
  Workout,
  WorkoutExercise,
  Exercise
} from '../types/fitness';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { generateId } from './generateId';
import { parseStrictWeight } from './fitnessCalculations';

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
  external: 'External Load (kg)',
  bodyweight: 'Bodyweight Only',
  added_load: 'Bodyweight + Added Load',
  assistance: 'Assisted / Counterweight'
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

export function isValidExerciseLoadMode(val: unknown): val is ExerciseLoadMode {
  return typeof val === 'string' && VALID_LOAD_MODE_SET.has(val.trim());
}

export function isValidMovementPattern(val: unknown): val is MovementPattern {
  return typeof val === 'string' && VALID_MOVEMENT_PATTERN_SET.has(val.trim());
}

export type ExerciseLoadCapability = 'weighted' | 'bodyweight_assisted';

export interface ExerciseLoadClassification {
  loadMode: ExerciseLoadMode;
  capability: ExerciseLoadCapability;
  isBodyweight: boolean;
  isAssisted: boolean;
  hasMeaningfulAddedLoad: boolean;
  isExplicitMode: boolean;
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
 * when loadMode is undefined (never reclassifies unclassified weighted lifts as bodyweight).
 */
export function classifyExerciseCapability(
  meta: Pick<ResolvedExerciseMeta, 'name' | 'equipment' | 'tags'> & { loadMode?: ExerciseLoadMode },
  entry?: { sessions: ExerciseSessionLikeForCapability[] } | null,
  todayStr?: string
): ExerciseLoadClassification {
  if (isValidExerciseLoadMode(meta.loadMode)) {
    const mode = meta.loadMode;
    if (mode === 'external') {
      return {
        loadMode: 'external',
        capability: 'weighted',
        isBodyweight: false,
        isAssisted: false,
        hasMeaningfulAddedLoad: false,
        isExplicitMode: true
      };
    }
    if (mode === 'bodyweight') {
      return {
        loadMode: 'bodyweight',
        capability: 'bodyweight_assisted',
        isBodyweight: true,
        isAssisted: false,
        hasMeaningfulAddedLoad: false,
        isExplicitMode: true
      };
    }
    if (mode === 'assistance') {
      return {
        loadMode: 'assistance',
        capability: 'bodyweight_assisted',
        isBodyweight: false,
        isAssisted: true,
        hasMeaningfulAddedLoad: false,
        isExplicitMode: true
      };
    }
    // added_load: meaningful added load still requires completed non-future added weight > 0 when entry supplied
    return {
      loadMode: 'added_load',
      capability: 'bodyweight_assisted',
      isBodyweight: true,
      isAssisted: false,
      hasMeaningfulAddedLoad: entry ? hasCompletedPositiveWeight(entry, todayStr) : true,
      isExplicitMode: true
    };
  }

  const name = meta.name || '';
  const equipment = meta.equipment || '';
  const tags = meta.tags || [];

  const isAssisted =
    ASSISTED_RE.test(name) ||
    ASSISTED_RE.test(equipment) ||
    tags.some((t) => ASSISTED_RE.test(t));

  let isBodyweight = false;
  if (isAssisted) {
    isBodyweight = false;
  } else if (
    BODYWEIGHT_EQUIPMENT_RE.test(equipment) ||
    tags.some((t) => /^(bodyweight|calisthenics)$/i.test(t.trim()))
  ) {
    isBodyweight = true;
  } else if (
    !EXTERNAL_LOAD_EQUIPMENT_RE.test(equipment) &&
    !/\bmachine\b/i.test(equipment) &&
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
  def?: Pick<ExerciseDefinition, 'name' | 'equipment' | 'tags' | 'loadMode'> | null
): ExerciseLoadMode {
  if (!def) return 'external';
  if (isValidExerciseLoadMode(def.loadMode)) {
    return def.loadMode;
  }
  const cls = classifyExerciseCapability({
    name: def.name || '',
    equipment: def.equipment || '',
    tags: def.tags || [],
    loadMode: def.loadMode
  });
  // Preserve weighted-pullup style added_load detection when explicit name starts with weighted + bodyweight name
  if (cls.isBodyweight && /\bweighted\b/i.test(def.name || '')) {
    return 'added_load';
  }
  return cls.loadMode;
}

/**
 * Resolves an exercise's primary movement pattern.
 * Only honors explicit `def.movementPattern` or exact canonical pattern strings in `def.tags`.
 * Unclassified exercises remain `'unclassified'`; never guesses from broad muscle names or loose substrings.
 */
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
    const defaulted = applyBuiltInExerciseDefaults(def as ExerciseDefinition).def;
    if (isValidMovementPattern(defaulted.movementPattern)) {
      return defaulted.movementPattern;
    }
  }
  return 'unclassified';
}

/**
 * Deliberate non-overlapping muscle category mapping based on target string.
 * Explicitly preserves Core for genuine core exercises and maps missing/unrecognized targets to 'Uncategorized'.
 */
export function mapTargetToCategory(targetStr: string | null | undefined): MuscleCategory {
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
  target: string;
  category: MuscleCategory;
  tags: string[];
  equipment: string;
  instructions: string;
  loadMode?: ExerciseLoadMode;
  movementPattern?: MovementPattern;
  resolvedLoadMode: ExerciseLoadMode;
  resolvedMovementPattern: MovementPatternCategory;
  isUnknown?: boolean;
}

/**
 * Creates a Map from exerciseDefinition ID to ExerciseDefinition object
 */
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
  target: 'General',
  category: 'Uncategorized',
  tags: [],
  equipment: '',
  instructions: '',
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
 * Resolves safe built-in default metadata (movementPattern / loadMode) strictly from
 * INITIAL_EXERCISE_DEFINITIONS without overwriting custom, renamed, re-targeted, or
 * explicitly valid user-edited metadata.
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

  // Only inherit built-in metadata when both normalized name and target still match the built-in entry
  if (
    normalizeBuiltInMatchText(def.name) !== normalizeBuiltInMatchText(builtIn.name) ||
    normalizeBuiltInMatchText(def.target) !== normalizeBuiltInMatchText(builtIn.target)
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

/**
 * Canonical exercise identity resolver:
 * exerciseDefinitionId -> ExerciseDefinition -> ResolvedExerciseMeta
 * Never outputs raw IDs as names. When an exercise definition genuinely no longer
 * exists, returns a controlled fallback with "Unknown Exercise" (or "Unlisted Exercise").
 */
export function resolveExercise(
  exerciseDefinitionId: string | null | undefined,
  defsMap: Map<string, ExerciseDefinition> | ExerciseDefinition[]
): ResolvedExerciseMeta {
  const map = Array.isArray(defsMap) ? createExerciseDefinitionMap(defsMap) : defsMap;
  const targetId = exerciseDefinitionId || '';
  const rawDef = targetId ? map.get(targetId) : undefined;

  if (rawDef) {
    const def = applyBuiltInExerciseDefaults(rawDef).def;
    const validLoadMode = isValidExerciseLoadMode(def.loadMode) ? def.loadMode : undefined;
    const validPattern = isValidMovementPattern(def.movementPattern) ? def.movementPattern : undefined;
    return {
      id: def.id,
      name: def.name || 'Unnamed Exercise',
      target: def.target || 'General',
      category: mapTargetToCategory(def.target || 'General'),
      tags: def.tags || [],
      equipment: def.equipment || '',
      instructions: def.instructions || '',
      ...(validLoadMode ? { loadMode: validLoadMode } : {}),
      ...(validPattern ? { movementPattern: validPattern } : {}),
      resolvedLoadMode: resolveExerciseLoadMode(def),
      resolvedMovementPattern: resolveMovementPattern(def),
      isUnknown: false
    };
  }

  // Explicit, controlled fallback for orphaned/deleted IDs
  return {
    ...EMPTY_RESOLVED_EXERCISE,
    id: targetId || 'unknown'
  };
}

/**
 * Resolves a WorkoutExercise programming entry with its canonical ExerciseDefinition.
 * Runtime canonical identity is strictly exerciseDefinitionId.
 */
export function resolveWorkoutExercise(
  we: WorkoutExercise,
  definitionsOrMap: ExerciseDefinition[] | Map<string, ExerciseDefinition> = []
): Exercise {
  const defsMap = Array.isArray(definitionsOrMap)
    ? createExerciseDefinitionMap(definitionsOrMap)
    : definitionsOrMap;

  const defId = we.exerciseDefinitionId;
  const meta = resolveExercise(defId, defsMap);

  return {
    id: meta.id || generateId(),
    exerciseDefinitionId: meta.id,
    name: meta.isUnknown && (we as any).name ? (we as any).name : meta.name,
    target: meta.target,
    equipment: meta.equipment,
    instructions: meta.instructions,
    ...(meta.loadMode ? { loadMode: meta.loadMode } : {}),
    ...(meta.movementPattern ? { movementPattern: meta.movementPattern } : {}),
    sets: typeof we.sets === 'number' && we.sets > 0 ? we.sets : 3,
    reps: we.reps || '10–12',
    rest: we.rest || '90s',
    note: we.note || '',
    tags: Array.from(new Set([...(meta.tags || []), ...(we.tags || [])]))
  };
}

// Compound lift priority ranker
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
 * Extracts priority and compound exercises based on global ExerciseDefinitions
 */
export function getPriorityExercises(
  defs: ExerciseDefinition[],
  workouts: Workout[],
  defsMap: Map<string, ExerciseDefinition>
): { id: string; name: string; target: string }[] {
  const priorityList: { id: string; name: string; target: string }[] = [];
  const seenIds = new Set<string>();

  // 1. Gather all explicitly tagged priority exercise definitions
  defs.forEach(def => {
    if (def.tags?.includes('priority') && !seenIds.has(def.id)) {
      seenIds.add(def.id);
      priorityList.push({ id: def.id, name: def.name, target: def.target });
    }
  });

  // 2. Check workouts for exercises tagged with priority in programming
  workouts.forEach(wo => {
    (wo.exercises || []).forEach((ex: WorkoutExercise) => {
      if (ex.tags?.includes('priority') && ex.exerciseDefinitionId && !seenIds.has(ex.exerciseDefinitionId)) {
        const meta = resolveExercise(ex.exerciseDefinitionId, defsMap);
        seenIds.add(meta.id);
        priorityList.push({ id: meta.id, name: meta.name, target: meta.target });
      }
    });
  });

  // 3. If priority list is sparse (< 5), collect and rank compound lifts from exercise definitions
  if (priorityList.length < 5) {
    const candidates: { id: string; name: string; target: string; score: number }[] = [];

    defs.forEach(def => {
      if (!seenIds.has(def.id)) {
        const score = getCompoundScore(def.name);
        if (score > 0) {
          candidates.push({ id: def.id, name: def.name, target: def.target, score });
        }
      }
    });

    // Sort by compound relevance score descending
    candidates.sort((a, b) => b.score - a.score);

    for (const cand of candidates) {
      if (priorityList.length >= 6) break;
      if (!seenIds.has(cand.id)) {
        seenIds.add(cand.id);
        priorityList.push({ id: cand.id, name: cand.name, target: cand.target });
      }
    }
  }

  // 4. Fallback: if still under 5, add remaining exercise definitions
  if (priorityList.length < 5) {
    for (const def of defs) {
      if (priorityList.length >= 6) break;
      if (!seenIds.has(def.id)) {
        seenIds.add(def.id);
        priorityList.push({ id: def.id, name: def.name, target: def.target });
      }
    }
  }

  return priorityList;
}
