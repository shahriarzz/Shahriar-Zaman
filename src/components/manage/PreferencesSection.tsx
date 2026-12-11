import React, { useEffect, useMemo, useState } from 'react';
import { Save, RotateCcw } from 'lucide-react';
import { useFitness } from '../../context/FitnessContext';
import { DistanceUnit, UnitSystem } from '../../types/fitness';
import {
  convertWeightForDisplay,
  convertWeightInputToKg,
  DEFAULT_USER_PREFERENCES,
  getWeightUnitLabel,
  roundWeightForDisplay,
} from '../../utils/unitConversion';
import {
  Banner,
  Button,
  Grid,
  Input,
  Section,
  SegmentedControl,
  Stack,
  showToast,
  CONTROL_HEIGHT,
  TYPOGRAPHY,
} from '../ui';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';

export const PreferencesSection: React.FC = () => {
  const { appState, updateUserPreferences } = useFitness();
  const savedPrefs = appState.preferences ?? DEFAULT_USER_PREFERENCES;

  const [unitSystem, setUnitSystem] = useState<UnitSystem>(savedPrefs.unitSystem);
  const [distanceUnit, setDistanceUnit] = useState<DistanceUnit>(savedPrefs.distanceUnit);
  const [restInput, setRestInput] = useState<string>(String(savedPrefs.defaultRestSeconds));
  const [canonicalIncrementKg, setCanonicalIncrementKg] = useState<number>(savedPrefs.weightIncrementKg);
  const [incrementInput, setIncrementInput] = useState<string>(
    String(roundWeightForDisplay(convertWeightForDisplay(savedPrefs.weightIncrementKg, savedPrefs.unitSystem), 2))
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setUnitSystem(savedPrefs.unitSystem);
    setDistanceUnit(savedPrefs.distanceUnit);
    setRestInput(String(savedPrefs.defaultRestSeconds));
    setCanonicalIncrementKg(savedPrefs.weightIncrementKg);
    setIncrementInput(
      String(roundWeightForDisplay(convertWeightForDisplay(savedPrefs.weightIncrementKg, savedPrefs.unitSystem), 2))
    );
    setErrorMsg(null);
  }, [
    savedPrefs.unitSystem,
    savedPrefs.distanceUnit,
    savedPrefs.defaultRestSeconds,
    savedPrefs.weightIncrementKg,
  ]);

  const handleUnitSystemSwitch = (nextUnit: UnitSystem) => {
    haptics.selection();
    setUnitSystem(nextUnit);
    if (nextUnit === 'imperial' && distanceUnit === 'km') {
      setDistanceUnit('mi');
    } else if (nextUnit === 'metric' && distanceUnit === 'mi') {
      setDistanceUnit('km');
    }
    if (Number.isFinite(canonicalIncrementKg) && canonicalIncrementKg > 0) {
      setIncrementInput(
        String(roundWeightForDisplay(convertWeightForDisplay(canonicalIncrementKg, nextUnit), 2))
      );
    }
    setErrorMsg(null);
  };

  const parsedRest = useMemo(() => Number(restInput), [restInput]);
  const parsedIncrementKg = useMemo(() => {
    const num = Number(incrementInput);
    if (!incrementInput.trim() || !Number.isFinite(num) || num <= 0) return NaN;
    return canonicalIncrementKg;
  }, [incrementInput, canonicalIncrementKg]);

  const restError =
    !restInput.trim() || !Number.isFinite(parsedRest) || parsedRest < 10 || parsedRest > 3600
      ? 'Enter between 10 and 3600 seconds.'
      : undefined;

  const incrementError =
    !incrementInput.trim() ||
    !Number.isFinite(parsedIncrementKg) ||
    parsedIncrementKg < 0.25 ||
    parsedIncrementKg > 50
      ? unitSystem === 'imperial'
        ? 'Enter between 0.6 and 110 lbs.'
        : 'Enter between 0.25 and 50 kg.'
      : undefined;

  const isDirty = useMemo(() => {
    const incrementChanged =
      !Number.isFinite(parsedIncrementKg) ||
      Math.abs(parsedIncrementKg - savedPrefs.weightIncrementKg) > 0.0005;
    return (
      unitSystem !== savedPrefs.unitSystem ||
      distanceUnit !== savedPrefs.distanceUnit ||
      restInput.trim() !== String(savedPrefs.defaultRestSeconds) ||
      incrementChanged
    );
  }, [unitSystem, distanceUnit, restInput, parsedIncrementKg, savedPrefs]);

  const handleSave = async () => {
    if (restError || incrementError || isSaving) {
      setErrorMsg(restError || incrementError || 'Invalid preference values.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const res = await updateUserPreferences({
        unitSystem,
        distanceUnit,
        defaultRestSeconds: Math.round(parsedRest),
        weightIncrementKg: Math.round(parsedIncrementKg * 1000) / 1000,
      });
      if (!res.success) {
        haptics.warning();
        setErrorMsg(res.error || 'Could not save preferences.');
        return;
      }
      haptics.success();
      showToast({ message: 'Training preferences updated', tone: 'success' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDraft = () => {
    setUnitSystem(savedPrefs.unitSystem);
    setDistanceUnit(savedPrefs.distanceUnit);
    setRestInput(String(savedPrefs.defaultRestSeconds));
    setCanonicalIncrementKg(savedPrefs.weightIncrementKg);
    setIncrementInput(
      String(roundWeightForDisplay(convertWeightForDisplay(savedPrefs.weightIncrementKg, savedPrefs.unitSystem), 2))
    );
    setErrorMsg(null);
  };

  return (
    <Section
      eyebrow="Units & Defaults"
      eyebrowColor="zinc"
      title="Training Preferences"
      description="Choose display units and default rest or weight increments. Stored workout records always remain canonical."
      padding="section"
    >
      <Stack spacing="md">
        {errorMsg && <Banner variant="destructive" size="compact" title={errorMsg} />}

        <Grid cols={1} colsMd={2} gap="md">
          <div className="space-y-1.5">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Weight Unit System</label>
            <SegmentedControl<UnitSystem>
              value={unitSystem}
              onChange={handleUnitSystemSwitch}
              accent="orange"
              options={[
                { value: 'metric', label: 'Metric (kg)' },
                { value: 'imperial', label: 'Imperial (lbs)' },
              ]}
            />
          </div>

          <div className="space-y-1.5">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Distance Unit</label>
            <SegmentedControl<DistanceUnit>
              value={distanceUnit}
              onChange={(val) => {
                haptics.selection();
                setDistanceUnit(val);
              }}
              accent="zinc"
              options={[
                { value: 'km', label: 'Kilometers (km)' },
                { value: 'mi', label: 'Miles (mi)' },
              ]}
            />
          </div>

          <Input
            label="Default Rest Duration (seconds)"
            type="number"
            min={10}
            max={3600}
            value={restInput}
            onChange={(e) => setRestInput(e.target.value)}
            error={restError}
            helperText="Used as the default rest target when adding new exercises."
          />

          <Input
            label={`Default Weight Increment (${getWeightUnitLabel(unitSystem)})`}
            type="number"
            step="0.25"
            min={0.25}
            value={incrementInput}
            onChange={(e) => {
              const raw = e.target.value;
              setIncrementInput(raw);
              const num = Number(raw);
              if (raw.trim() && Number.isFinite(num) && num > 0) {
                setCanonicalIncrementKg(convertWeightInputToKg(num, unitSystem));
              } else {
                setCanonicalIncrementKg(NaN);
              }
            }}
            error={incrementError}
            helperText="Used for unit-aware stepping and rounding suggestions."
          />
        </Grid>

        <div className="flex items-center justify-end gap-2 pt-1">
          {isDirty && (
            <Button
              variant="ghost"
              size="sm"
              icon={<RotateCcw size={13} />}
              onClick={handleResetDraft}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Reset
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            loading={isSaving}
            disabled={!isDirty || Boolean(restError) || Boolean(incrementError)}
            icon={<Save size={13} />}
            onClick={handleSave}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
          >
            Save Preferences
          </Button>
        </div>
      </Stack>
    </Section>
  );
};
