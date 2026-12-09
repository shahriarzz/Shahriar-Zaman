import { describe, expect, it } from 'vitest';
import {
  convertDistanceForDisplay,
  convertDistanceInputToMeters,
  convertWeightForDisplay,
  convertWeightInputToKg,
  DEFAULT_USER_PREFERENCES,
  formatCompactTonnage,
  formatDistance,
  formatDurationSeconds,
  formatStoredWeightStringForInput,
  formatWeight,
  getWeightUnitLabel,
  kgToLb,
  lbToKg,
  parseDurationToSeconds,
  parseWeightInputToCanonicalString,
  roundWeightForDisplay,
  sanitizeUserPreferences,
  snapWeightKgToIncrement,
} from '../utils/unitConversion';

describe('Unit Conversion & User Preferences (WP1 / U1-U2)', () => {
  it('converts weights between canonical kg and lb accurately within floating-point tolerance', () => {
    const kg = 100;
    const lb = kgToLb(kg);
    expect(lb).toBeCloseTo(220.46226, 4);
    expect(lbToKg(lb)).toBeCloseTo(kg, 6);

    expect(convertWeightForDisplay(60, 'metric')).toBe(60);
    expect(convertWeightForDisplay(60, 'imperial')).toBeCloseTo(132.277, 2);
    expect(convertWeightInputToKg(135, 'imperial')).toBeCloseTo(61.235, 3);
    expect(convertWeightInputToKg(60, 'metric')).toBe(60);
  });

  it('converts distances between canonical meters and km / mi accurately', () => {
    expect(convertDistanceForDisplay(5000, 'km')).toBe(5);
    expect(convertDistanceForDisplay(1609.344, 'mi')).toBeCloseTo(1, 5);
    expect(convertDistanceInputToMeters(3, 'km')).toBe(3000);
    expect(convertDistanceInputToMeters(2, 'mi')).toBeCloseTo(3218.688, 3);
    expect(formatDistance(1500, 'km')).toBe('1.5 km');
    expect(formatDistance(1609.344, 'mi')).toBe('1 mi');
  });

  it('formats display weights and preserves full internal precision for inputs', () => {
    expect(getWeightUnitLabel('metric')).toBe('kg');
    expect(getWeightUnitLabel('imperial')).toBe('lbs');
    expect(formatWeight(100, 'metric', { includeUnit: true })).toBe('100 kg');
    expect(formatWeight(100, 'imperial', { includeUnit: true })).toBe('220.5 lbs');
    expect(formatCompactTonnage(12500, 'metric', true)).toBe('12.5k kg');
    expect(roundWeightForDisplay(220.4622, 1)).toBe(220.5);

    const canonicalKg = parseWeightInputToCanonicalString('225', 'imperial');
    const parsedNum = Number(canonicalKg);
    expect(parsedNum).toBeCloseTo(102.0583, 3);
    expect(formatStoredWeightStringForInput(canonicalKg, 'imperial')).toBe('225');
    expect(formatStoredWeightStringForInput('82.5', 'metric')).toBe('82.5');
  });

  it('snaps weight increments and formats/parses rest durations cleanly', () => {
    expect(snapWeightKgToIncrement(61.3, 2.5)).toBe(62.5);
    expect(parseDurationToSeconds('90s')).toBe(90);
    expect(parseDurationToSeconds('2m')).toBe(120);
    expect(parseDurationToSeconds('1m 30s')).toBe(90);
    expect(parseDurationToSeconds('01:45')).toBe(105);
    expect(formatDurationSeconds(90)).toBe('1m 30s');
    expect(formatDurationSeconds(45)).toBe('45s');
    expect(formatDurationSeconds(120)).toBe('2m');
  });

  it('rejects negative, NaN, and unreasonable preference values cleanly', () => {
    expect(sanitizeUserPreferences(null)).toEqual(DEFAULT_USER_PREFERENCES);
    const bad = sanitizeUserPreferences({
      unitSystem: 'invalid',
      defaultRestSeconds: -50,
      weightIncrementKg: Infinity,
      distanceUnit: 'parsecs',
    });
    expect(bad).toEqual(DEFAULT_USER_PREFERENCES);

    const outOfRange = sanitizeUserPreferences({
      unitSystem: 'imperial',
      defaultRestSeconds: 999999,
      weightIncrementKg: 0.01,
    });
    expect(outOfRange.unitSystem).toBe('imperial');
    expect(outOfRange.distanceUnit).toBe('mi');
    expect(outOfRange.defaultRestSeconds).toBe(DEFAULT_USER_PREFERENCES.defaultRestSeconds);
    expect(outOfRange.weightIncrementKg).toBe(DEFAULT_USER_PREFERENCES.weightIncrementKg);
  });
});
