import type { RoutineExercise } from '../types/fitness';

/**
 * Converts a 0-based index into spreadsheet-style alphabetic labels:
 * 0 -> "A", 25 -> "Z", 26 -> "AA", 27 -> "AB", ...
 */
function formatSupersetIndex(index: number): string {
  let n = index;
  let label = '';
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

/**
 * Computes deterministic superset labels ("Superset A", ..., "Superset Z", "Superset AA", ...)
 * for superset groups containing at least 2 assignments, ordered by first appearance.
 * Orphan single-member groups are excluded.
 */
export function buildSupersetGroupLabels(
  assignments: readonly Pick<RoutineExercise, 'supersetGroupId'>[]
): Map<string, string> {
  const counts = new Map<string, number>();
  for (const a of assignments) {
    if (a.supersetGroupId) {
      counts.set(a.supersetGroupId, (counts.get(a.supersetGroupId) ?? 0) + 1);
    }
  }

  const groupLabels = new Map<string, string>();
  let nextIdx = 0;
  for (const a of assignments) {
    const groupId = a.supersetGroupId;
    if (!groupId || (counts.get(groupId) ?? 0) < 2 || groupLabels.has(groupId)) continue;
    groupLabels.set(groupId, `Superset ${formatSupersetIndex(nextIdx)}`);
    nextIdx += 1;
  }

  return groupLabels;
}

/**
 * Removes supersetGroupId from any assignment whose group contains fewer than 2 members.
 * Preserves element order and leaves valid multi-member groups untouched.
 */
export function stripOrphanSupersetGroupIds<
  T extends Pick<RoutineExercise, 'supersetGroupId'>
>(assignments: readonly T[]): T[] {
  const counts = new Map<string, number>();
  for (const a of assignments) {
    if (a.supersetGroupId) {
      counts.set(a.supersetGroupId, (counts.get(a.supersetGroupId) ?? 0) + 1);
    }
  }
  return assignments.map((a) => {
    if (!a.supersetGroupId || (counts.get(a.supersetGroupId) ?? 0) >= 2) {
      return a;
    }
    const { supersetGroupId: _drop, ...rest } = a;
    return rest as T;
  });
}

