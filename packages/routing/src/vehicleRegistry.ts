import { tr } from '@atlas/core';
import { VEHICLE_LIMITS, type VehicleProfile } from './model.js';
import type { TollVehicle } from './tolls.js';

/**
 * A vehicle as Statens vegvesen's register describes it
 * (`akfell-datautlevering…/enkeltoppslag/kjoretoydata`, probed 2026-11-29),
 * reduced to what Atlas can use. Never the owner: that API does not return
 * one, and nothing here would keep it.
 *
 * Dimensions come in millimetres and are often incomplete. A 1992 car had
 * width and length but no height, so every field is optional and the
 * Settings form keeps whatever the user typed for anything that is missing.
 */
export interface VehicleRegistryRecord {
  /** As the register prints it: "EV 12345". */
  plate: string;
  /** "VOLKSWAGEN GOLF", for the user to recognise the right car. */
  name: string | null;
  /** EU vehicle category code: M1 passenger car, N1 van, … */
  euClass: string | null;
  /** The register's fuel words, joined: "Bensin + Elektrisk". */
  fuelLabel: string | null;
  heightM: number | null;
  widthM: number | null;
  lengthM: number | null;
  /** Permitted total weight (tillatt totalvekt), kg. */
  totalWeightKg: number | null;
  /** Registered design top speed, km/h — not a cruising speed. */
  maxSpeedKph: number | null;
  /** Deregistered, or otherwise not on the road. */
  deregistered: boolean;
  /** The toll class and fuel AutoPASS would use. */
  toll: TollVehicle;
}

/** Norwegian plates: letters and digits, spaces stripped, 2–8 characters. */
export function normalizePlate(input: string): string | null {
  const plate = input.toUpperCase().replace(/[\s-]/g, '');
  return /^[A-ZÆØÅ0-9]{2,8}$/.test(plate) ? plate : null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const mm = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? Math.round(n) / 1000 : null;
};

/** Fuel words that count as zero-emission at a toll station. */
const ZERO_EMISSION = /^(elektrisk|hydrogen)$/i;

/**
 * Parse one register response. Null when there is no vehicle in it — the
 * register answers an unknown plate with 204 and no body, which the backend
 * turns into "not found" before this is reached.
 */
export function parseVehicleRegistry(body: unknown): VehicleRegistryRecord | null {
  const first = obj(arr(obj(body)?.['kjoretoydataListe'])[0]);
  if (!first) return null;
  const plate = str(obj(first['kjoretoyId'])?.['kjennemerke']);
  const approval = obj(obj(first['godkjenning'])?.['tekniskGodkjenning']);
  const tech = obj(approval?.['tekniskeData']);
  if (!plate || !tech) return null;

  const dims = obj(tech['dimensjoner']);
  const weights = obj(tech['vekter']);
  const general = obj(tech['generelt']);
  const make = str(obj(arr(general?.['merke'])[0])?.['merke']);
  const model = str(arr(general?.['handelsbetegnelse'])[0]);
  const euClass = str(obj(general?.['tekniskKode'])?.['kodeVerdi']);

  const fuels = arr(obj(tech['miljodata'])?.['miljoOgdrivstoffGruppe'])
    .map((g) => str(obj(obj(g)?.['drivstoffKodeMiljodata'])?.['kodeNavn']))
    .filter((f): f is string => f !== null);
  // A plug-in hybrid lists petrol and electricity, and pays as petrol.
  const electric = fuels.length > 0 && fuels.every((f) => ZERO_EMISSION.test(f));

  const totalWeightKg = num(weights?.['tillattTotalvekt']);
  const heavy = totalWeightKg !== null && totalWeightKg > 3500;
  const isM1 = euClass === 'M1' || euClass === 'M1G';
  const toll: TollVehicle = {
    size: heavy && !isM1 ? 'large' : 'small',
    fuel: electric ? 'electric' : 'fossil',
    autopass: true,
  };
  if (heavy && isM1) toll.heavyM1 = true;

  const speeds = arr(obj(tech['motorOgDrivverk'])?.['maksimumHastighet'])
    .map(num)
    .filter((n): n is number => n !== null && n > 0);
  const status = str(obj(obj(first['registrering'])?.['registreringsstatus'])?.['kodeVerdi']);

  return {
    plate,
    name: [make, model].filter(Boolean).join(' ') || null,
    euClass,
    fuelLabel: fuels.length > 0 ? [...new Set(fuels)].join(' + ') : null,
    heightM: mm(dims?.['hoyde']),
    widthM: mm(dims?.['bredde']),
    lengthM: mm(dims?.['lengde']),
    totalWeightKg,
    maxSpeedKph: speeds.length > 0 ? Math.max(...speeds) : null,
    deregistered: status !== null && status !== 'REGISTRERT',
    toll,
  };
}

/**
 * Below this height a vehicle clears every signed restriction a car does, so
 * the lookup leaves routing as "an ordinary car" rather than switching on a
 * profile that would only cap its speed.
 */
export const ORDINARY_CAR_MAX_HEIGHT_M = 2;

/**
 * Merge a register record into the routing profile the user already has.
 * Returns null when the record says "ordinary car" and no profile is on —
 * the lookup must not quietly turn a car into a slow vehicle.
 *
 * The register's top speed is a design maximum, not a cruising speed, so it
 * only ever lowers a cruising speed that is above it.
 */
export function vehicleFromRegistry(
  record: VehicleRegistryRecord,
  current: VehicleProfile | null,
): VehicleProfile | null {
  const tall = record.heightM !== null && record.heightM >= ORDINARY_CAR_MAX_HEIGHT_M;
  if (!current && !tall) return null;
  const clamp = (v: number, lim: { min: number; max: number }) =>
    Math.min(lim.max, Math.max(lim.min, v));
  const base = current ?? { heightM: 2.8, widthM: 2.2, topSpeedKph: 80 };
  const top =
    record.maxSpeedKph !== null ? Math.min(base.topSpeedKph, record.maxSpeedKph) : base.topSpeedKph;
  return {
    heightM: record.heightM !== null ? clamp(record.heightM, VEHICLE_LIMITS.heightM) : base.heightM,
    widthM: record.widthM !== null ? clamp(record.widthM, VEHICLE_LIMITS.widthM) : base.widthM,
    topSpeedKph: clamp(top, VEHICLE_LIMITS.topSpeedKph),
  };
}

/**
 * One line saying what the register found, so the user can see it is the
 * right vehicle before trusting the figures: "VOLKSWAGEN GOLF · Elektrisk ·
 * 1.45 m tall · 2020 kg". The register's own fuel words are kept on purpose —
 * they are what the registration certificate says.
 */
export function registrySummary(record: VehicleRegistryRecord): string {
  const parts = [record.name ?? record.plate];
  if (record.fuelLabel) parts.push(record.fuelLabel);
  if (record.heightM !== null)
    parts.push(tr('{height} m tall', { height: record.heightM.toFixed(2).replace(/\.?0+$/, '') }));
  else parts.push(tr('height not registered'));
  if (record.totalWeightKg !== null) parts.push(`${record.totalWeightKg} kg`);
  let text = parts.join(' · ');
  if (record.deregistered) text += tr(' — deregistered');
  return text;
}

/** What the lookup changed, so nothing happens silently. */
export function registryAppliedNote(
  record: VehicleRegistryRecord,
  routing: VehicleProfile | null,
): string {
  const toll =
    record.toll.size === 'large'
      ? tr('Tolls: large vehicle')
      : record.toll.heavyM1
        ? tr('Tolls: small vehicle (an M1 over 3.5 t, with an AutoPASS agreement)')
        : tr('Tolls: small vehicle');
  const fuel = record.toll.fuel === 'electric' ? tr(', electric.') : tr(', petrol/diesel.');
  const route = routing
    ? record.heightM === null
      ? tr(' Routing keeps your height — the register has none for this vehicle.')
      : tr(' Routing uses its height and width.')
    : tr(' Routing stays an ordinary car.');
  return toll + fuel + route;
}
