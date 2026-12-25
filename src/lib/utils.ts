import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const DEFAULT_COUNT_UP_DURATION_MS = 440;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Resolves reduced-motion preference, returning an explicit boolean immediately and falling back to prefersReducedMotion() only when null or undefined. */
export function resolveReducedMotion(motionPreference: boolean | null | undefined): boolean {
  if (typeof motionPreference === 'boolean') {
    return motionPreference;
  }
  return prefersReducedMotion();
}

/** Compact deterministic FNV-1a signature over all rendered chart point identities and values. */
export function computeSeriesSignature(
  prefix: string,
  points: ReadonlyArray<{ id: string; value: number }>
): string {
  let hash = 0x811c9dc5;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  };
  feed(prefix);
  feed(`|len:${points.length}`);
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    feed(`|${pt.id}:${Number.isFinite(pt.value) ? pt.value : 'NaN'}`);
  }
  return `${prefix}|${points.length}|${(hash >>> 0).toString(36)}`;
}

