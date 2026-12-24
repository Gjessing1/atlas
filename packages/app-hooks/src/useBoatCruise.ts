import { clampCruiseKn, CRUISE_KN_LIMITS, DEFAULT_CRUISE_KN, numberSetting } from '@atlas/core';
import { useCallback, useMemo } from 'react';

import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

/** Synced: it is the boat's speed, whichever device the route is planned on. */
const CRUISE_SETTING = numberSetting({
  key: 'boat.cruiseKn',
  scope: 'synced',
  defaultValue: DEFAULT_CRUISE_KN,
  ...CRUISE_KN_LIMITS,
});

export interface BoatCruise {
  /** Knots, 0.5–40. */
  kn: number;
  setKn: (kn: number) => void;
}

/**
 * The boat's cruising speed. Read once per client and handed to both `useRoute`
 * and `useBoat`: two readers of one setting would each keep their own copy, and
 * the plan and the panel would disagree after an edit.
 */
export function useBoatCruise(settings: SettingsAccess): BoatCruise {
  const { value: kn, setValue } = usePersistedSetting(settings, CRUISE_SETTING);
  const setKn = useCallback((next: number) => void setValue(clampCruiseKn(next)), [setValue]);
  return useMemo(() => ({ kn, setKn }), [kn, setKn]);
}
