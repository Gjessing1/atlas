import { tr } from './i18n/index.js';
import type { OverlayIdentifyGroup } from './layers.js';

/**
 * Height restrictions for the Drive profile: NVDB object type 591
 * `Høydebegrensning`, every place where a vehicle can meet something
 * overhead — bridges, tunnels, sign gantries, avalanche sheds.
 *
 * Measured 2026-11-29: 4850 objects, of which 1945 carry a *signed* height
 * (`Skilta høyde`, the number on the sign) and about 2800 more only a measured
 * one (`Beregnet høyde`, or the `H-min` readings across the carriageway); 128
 * have no height at all and are dropped, because a marker without a number
 * answers nothing. The routing engine knows roughly 2772 usable OSM `maxheight`
 * tags, which is why this layer exists: it shows the clearances a route can
 * miss.
 *
 * The signed height wins whenever there is one. It is what the law enforces
 * and usually sits 10–20 cm under the physical clearance, so a measured
 * figure is shown as `≈`, never as if it were posted.
 */
export const HEIGHT_RESTRICTIONS_ID = 'height-restrictions';

/** The normalised feature properties both clients read. */
export interface HeightRestrictionProperties {
  /** Clearance in metres, two decimals at most. */
  heightM: number;
  /** True when `heightM` is the signed height, false when it is measured. */
  signed: boolean;
  /** Map label: "3.2 m", or "≈3.4 m" for a measured clearance. */
  label: string;
  /** What is overhead, in English: "Bridge or underpass", "Tunnel", … */
  kind?: string;
  name?: string;
  /** Road reference ("E18", "Fv152"). */
  road?: string;
  /** The measured clearance too, when the signed one leads and they differ. */
  measuredM?: number;
}

const KIND: Record<string, string> = {
  'Undergang/Bru': tr('Bridge or underpass'),
  Tunnel: tr('Tunnel'),
  'Skiltportal/wire': tr('Sign gantry or wire'),
  'Bru-stag': tr('Bridge truss'),
  Skredoverbygg: tr('Avalanche shed'),
  Kjøreledning: tr('Overhead line'),
  Bygning: tr('Building'),
  Kabel: tr('Cable'),
  Brukabler: tr('Bridge cables'),
  'Annet hinder': tr('Other obstacle'),
  Ferjesamband: tr('Ferry link'),
};

const height = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v;
  // Anything outside 1–10 m is a data error, not a clearance.
  return typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 10 ? n : undefined;
};
const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** Metres as the map prints them: "3.2", "4.15", never "3.20". */
export function formatClearance(m: number): string {
  return (Math.round(m * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Translate one flattened NVDB 591 record (`navn → verdi`, plus `vegsystem`)
 * into the layer's properties, or null when it carries no usable height.
 */
export function heightRestrictionFromNvdb(
  raw: Record<string, unknown>,
): HeightRestrictionProperties | null {
  const signedM = height(raw['Skilta høyde']);
  const hMin = ['H-min, høyre kant', 'H-min, midt', 'H-min, venstre kant']
    .map((key) => height(raw[key]))
    .filter((n): n is number => n !== undefined);
  // The lowest reading across the carriageway is the one a tall vehicle meets.
  const measuredM = height(raw['Beregnet høyde']) ?? (hMin.length ? Math.min(...hMin) : undefined);
  const heightM = signedM ?? measuredM;
  if (heightM === undefined) return null;
  const signed = signedM !== undefined;
  const out: HeightRestrictionProperties = {
    heightM: Math.round(heightM * 100) / 100,
    signed,
    label: `${signed ? '' : '≈'}${formatClearance(heightM)} m`,
  };
  const kind = KIND[text(raw['Type hinder']) ?? ''];
  if (kind) out.kind = kind;
  const name = text(raw['Navn']);
  if (name) out.name = name;
  const road = text(raw['vegsystem']);
  if (road) out.road = road;
  if (signed && measuredM !== undefined && Math.abs(measuredM - heightM) >= 0.05) {
    out.measuredM = Math.round(measuredM * 100) / 100;
  }
  return out;
}

/** What a tap on a marker says, on the shared identify card. */
export function heightRestrictionIdentify(
  properties: Record<string, unknown> | null | undefined,
): OverlayIdentifyGroup | null {
  if (!properties) return null;
  const heightM = height(properties['heightM']);
  if (heightM === undefined) return null;
  // The native bridge stringifies booleans.
  const signed = properties['signed'] === true || properties['signed'] === 'true';
  const measured = height(properties['measuredM']);
  const rows: [string, string | undefined][] = [
    [signed ? tr('Signed clearance') : tr('Measured clearance'), `${formatClearance(heightM)} m`],
    ['Measured', measured !== undefined ? `${formatClearance(measured)} m` : undefined],
    ['Obstacle', text(properties['kind'])],
    ['Road', text(properties['road'])],
    [
      tr('Note'),
      signed
        ? undefined
        : tr('No signed height is recorded; this is the measured clearance, not a posted limit.'),
    ],
  ];
  return {
    title: text(properties['name']) ?? tr('Height restriction'),
    properties: Object.fromEntries(rows.filter((r): r is [string, string] => r[1] !== undefined)),
  };
}
