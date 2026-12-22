import { defineSetting, jsonSetting } from '@atlas/core';
import {
  normalizeTollVehicle,
  normalizeVehicle,
  type TollVehicle,
  type VehicleProfile,
} from '@atlas/routing';
import { useCallback } from 'react';
import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

/**
 * The described vehicle, saved per account rather than per device.
 *
 * Deliberately **not** a `local.` key: the height of the van does not change
 * because you opened the planner on a laptop instead of the phone in its
 * windscreen mount. A route planned at the kitchen table has to make the same
 * assumptions the one being driven does, or the plan is worthless.
 */
const VEHICLE_SETTING = defineSetting<VehicleProfile | null>({
  key: 'route.vehicle',
  scope: 'synced',
  defaultValue: null,
  // A corrupt setting means "an ordinary car", never a guessed clearance.
  decode: (raw) => {
    try {
      return normalizeVehicle(JSON.parse(raw) as unknown);
    } catch {
      return null;
    }
  },
  encode: (vehicle) => (vehicle ? JSON.stringify(vehicle) : ''),
});
/**
 * What toll stations charge: size class, fuel, AutoPASS agreement. A key of
 * its own because every car has one, while only a tall or slow vehicle has a
 * routing profile — an ordinary electric car must not be given a speed cap to
 * get an EV toll price. Synced for the same reason as the vehicle.
 */
const TOLL_VEHICLE_SETTING = jsonSetting<TollVehicle>({
  key: 'route.tollVehicle',
  scope: 'synced',
  defaultValue: normalizeTollVehicle(null),
  parse: normalizeTollVehicle,
});

export type VehicleProfileSettings = SettingsAccess;

export interface VehicleProfileController {
  /** The saved vehicle, or null while driving an ordinary car. */
  vehicle: VehicleProfile | null;
  /** Save a vehicle, or clear it back to "an ordinary car" with null. */
  setVehicle: (vehicle: VehicleProfile | null) => void;
  /** How toll stations will charge this vehicle; a tagged petrol car until set. */
  tollVehicle: TollVehicle;
  setTollVehicle: (vehicle: TollVehicle) => void;
  /** False until the stored value has been read, so the UI can wait to render. */
  loaded: boolean;
}

/** Loads and persists the described vehicle used for driving routes. */
export function useVehicleProfile(settings: VehicleProfileSettings): VehicleProfileController {
  const vehicle = usePersistedSetting(settings, VEHICLE_SETTING);
  const toll = usePersistedSetting(settings, TOLL_VEHICLE_SETTING);
  const { setValue: saveVehicle } = vehicle;
  const { setValue: saveToll } = toll;

  // Normalise on the way in as well as out: the editor works in free text, and
  // a clamped value must be what is stored, shown and routed on.
  const setVehicle = useCallback(
    (next: VehicleProfile | null) => void saveVehicle(next ? normalizeVehicle(next) : null),
    [saveVehicle],
  );
  const setTollVehicle = useCallback(
    (next: TollVehicle) => void saveToll(normalizeTollVehicle(next)),
    [saveToll],
  );

  return {
    vehicle: vehicle.value,
    setVehicle,
    tollVehicle: toll.value,
    setTollVehicle,
    loaded: vehicle.loaded && toll.loaded,
  };
}
