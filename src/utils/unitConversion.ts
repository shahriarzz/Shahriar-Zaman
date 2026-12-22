import { DistanceUnit, UnitSystem, UserPreferences } from '../types/fitness';

export const KG_TO_LB = 2.20462262185;
export const METERS_PER_KM = 1000;
export const METERS_PER_MILE = 1609.344;

export const DEFAULT_REST_SECONDS = 90;
export const DEFAULT_WEIGHT_INCREMENT_KG = 2.5;

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  unitSystem: 'metric',
  defaultRestSeconds: DEFAULT_REST_SECONDS,
  weightIncrementKg: DEFAULT_WEIGHT_INCREMENT_KG,
  distanceUnit: 'km',
};

export function sanitizeUserPreferences(raw: unknown): UserPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_USER_PREFERENCES };
  }

  const obj = raw as Record<string, unknown>;
  const unitSystem: UnitSystem = obj.unitSystem === 'imperial' ? 'imperial' : 'metric';
  const distanceUnit: DistanceUnit =
    obj.distanceUnit === 'mi'
      ? 'mi'
      : obj.distanceUnit === 'km'
        ? 'km'
        : unitSystem === 'imperial'
          ? 'mi'
          : 'km';

  const rawRest = Number(obj.defaultRestSeconds);
  const defaultRestSeconds =
    Number.isFinite(rawRest) && rawRest >= 10 && rawRest <= 3600
      ? Math.round(rawRest)
      : DEFAULT_REST_SECONDS;

  const rawInc = Number(obj.weightIncrementKg);
  const weightIncrementKg =
    Number.isFinite(rawInc) && rawInc >= 0.25 && rawInc <= 50
      ? Math.round(rawInc * 1000) / 1000
      : DEFAULT_WEIGHT_INCREMENT_KG;

  return {
    unitSystem,
    defaultRestSeconds,
    weightIncrementKg,
    distanceUnit,
  };
}

export function kgToLb(kg: number): number {
  if (!Number.isFinite(kg)) return 0;
  return kg * KG_TO_LB;
}

export function lbToKg(lb: number): number {
  if (!Number.isFinite(lb)) return 0;
  return lb / KG_TO_LB;
}

export function convertWeightForDisplay(kg: number, unitSystem: UnitSystem): number {
  if (!Number.isFinite(kg)) return 0;
  return unitSystem === 'imperial' ? kgToLb(kg) : kg;
}

export function convertWeightInputToKg(value: number, inputUnitSystem: UnitSystem): number {
  if (!Number.isFinite(value)) return 0;
  return inputUnitSystem === 'imperial' ? lbToKg(value) : value;
}

export function roundWeightForDisplay(value: number, decimals: number = 1): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, Math.max(0, Math.min(4, Math.floor(decimals))));
  return Math.round(value * factor) / factor;
}

export function getWeightUnitLabel(unitSystem: UnitSystem): 'kg' | 'lbs' {
  return unitSystem === 'imperial' ? 'lbs' : 'kg';
}

export function formatWeight(
  kg: number,
  unitSystem: UnitSystem = 'metric',
  options?: { includeUnit?: boolean; decimals?: number }
): string {
  if (!Number.isFinite(kg)) return options?.includeUnit ? `0 ${getWeightUnitLabel(unitSystem)}` : '0';
  const converted = convertWeightForDisplay(kg, unitSystem);
  const rounded = roundWeightForDisplay(converted, options?.decimals ?? 1);
  const numStr = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(options?.decimals ?? 1).replace(/\.0+$/, '');
  return options?.includeUnit ? `${numStr} ${getWeightUnitLabel(unitSystem)}` : numStr;
}

export function formatCompactTonnage(
  kg: number,
  unitSystem: UnitSystem = 'metric',
  includeUnit: boolean = false
): string {
  const value = convertWeightForDisplay(kg, unitSystem);
  let formatted = '0';
  if (Number.isFinite(value) && value > 0) {
    if (value < 1000) {
      formatted = Math.round(value).toLocaleString();
    } else if (value >= 1_000_000) {
      const m = (value / 1_000_000).toFixed(1);
      formatted = `${m.endsWith('.0') ? m.slice(0, -2) : m}M`;
    } else {
      const k = (value / 1000).toFixed(1);
      formatted = `${k.endsWith('.0') ? k.slice(0, -2) : k}k`;
    }
  }
  return includeUnit ? `${formatted} ${getWeightUnitLabel(unitSystem)}` : formatted;
}

export function parseWeightInputToCanonicalString(
  rawInput: string,
  unitSystem: UnitSystem
): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return '';
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 10000) return '';
  if (unitSystem === 'metric') {
    return trimmed;
  }
  // Preserve full precision up to 4 decimals when converting imperial input to canonical kg
  const kg = lbToKg(num);
  return String(Math.round(kg * 10000) / 10000);
}

export function formatStoredWeightStringForInput(
  storedKgStr: string,
  unitSystem: UnitSystem
): string {
  const trimmed = storedKgStr.trim();
  if (!trimmed) return '';
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return '';
  if (unitSystem === 'metric') return trimmed;
  const lb = roundWeightForDisplay(kgToLb(num), 1);
  return String(lb);
}

export function snapWeightKgToIncrement(
  weightKg: number,
  incrementKg: number = DEFAULT_WEIGHT_INCREMENT_KG
): number {
  if (!Number.isFinite(weightKg) || weightKg < 0) return 0;
  const safeInc = Number.isFinite(incrementKg) && incrementKg > 0 ? incrementKg : DEFAULT_WEIGHT_INCREMENT_KG;
  const snapped = Math.round(weightKg / safeInc) * safeInc;
  return Math.round(snapped * 1000) / 1000;
}

export function metersToKm(meters: number): number {
  if (!Number.isFinite(meters)) return 0;
  return meters / METERS_PER_KM;
}

export function kmToMeters(km: number): number {
  if (!Number.isFinite(km)) return 0;
  return km * METERS_PER_KM;
}

export function metersToMiles(meters: number): number {
  if (!Number.isFinite(meters)) return 0;
  return meters / METERS_PER_MILE;
}

export function milesToMeters(miles: number): number {
  if (!Number.isFinite(miles)) return 0;
  return miles * METERS_PER_MILE;
}

export function convertDistanceForDisplay(meters: number, unit: DistanceUnit): number {
  if (!Number.isFinite(meters)) return 0;
  return unit === 'mi' ? metersToMiles(meters) : metersToKm(meters);
}

export function convertDistanceInputToMeters(value: number, unit: DistanceUnit): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return unit === 'mi' ? milesToMeters(value) : kmToMeters(value);
}

export function formatDistance(meters: number, unit: DistanceUnit = 'km'): string {
  if (!Number.isFinite(meters) || meters < 0) return `0 ${unit}`;
  const val = convertDistanceForDisplay(meters, unit);
  const rounded = Math.round(val * 100) / 100;
  return `${rounded} ${unit}`;
}

export function formatStoredDistanceMetersForInput(
  meters: number | undefined,
  unit: DistanceUnit = 'km'
): string {
  if (meters === undefined || !Number.isFinite(meters) || meters < 0) return '';
  const converted = convertDistanceForDisplay(meters, unit);
  const rounded = Math.round(converted * 1000) / 1000;
  return String(rounded);
}

export function parseDistanceInputToCanonicalMeters(
  rawInput: string,
  unit: DistanceUnit = 'km'
): number | undefined {
  const trimmed = rawInput.trim();
  if (!trimmed) return undefined;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return undefined;
  const meters = Math.round(convertDistanceInputToMeters(num, unit) * 100) / 100;
  if (!Number.isFinite(meters) || meters < 0 || meters > 1_000_000) return undefined;
  return meters;
}

export function formatDurationSeconds(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '90s';
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export function parseDurationToSeconds(raw: unknown): number | undefined {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 86400) return undefined;
    return Math.round(raw);
  }
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;

  // Format: "1:30" (mm:ss)
  const colonMatch = trimmed.match(/^(\d+):(\d{1,2})$/);
  if (colonMatch) {
    const mins = Number(colonMatch[1]);
    const secs = Number(colonMatch[2]);
    if (secs < 60) {
      const total = mins * 60 + secs;
      return total <= 86400 ? total : undefined;
    }
  }

  // Format: "1m 30s" or "2m" or "90s" or "90"
  const compoundMatch = trimmed.match(/^(?:(\d+)\s*m(?:in(?:s)?)?)?\s*(?:(\d+)\s*s(?:ec(?:s)?)?)?$/);
  if (compoundMatch && (compoundMatch[1] || compoundMatch[2])) {
    const mins = compoundMatch[1] ? Number(compoundMatch[1]) : 0;
    const secs = compoundMatch[2] ? Number(compoundMatch[2]) : 0;
    const total = mins * 60 + secs;
    return Number.isFinite(total) && total <= 86400 ? total : undefined;
  }

  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) && num >= 0 && num <= 86400 ? num : undefined;
  }

  return undefined;
}
