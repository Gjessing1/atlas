import {
  chartDepthText,
  depthClass,
  depthRangeText,
  destinationPoint,
  DRAFT_MISSING_TEXT,
  haversineM,
  isPoorSurvey,
  SHALLOW_WATER_ID,
  surveyZoneText,
  worseSurveyZone,
  type LatLng,
  type OverlayIdentifyGroup,
  type SurveyZone,
  tr,
} from '@atlas/core';
import {
  fromWorld,
  shapeContains,
  worldX,
  worldY,
  type DepthArea,
  type DepthFeatures,
  type DepthPoint,
} from './depthFeatures.js';
import type { DepthSource } from './depthSource.js';

/** What the depth data says about one place. */
export interface DepthHere {
  /** Null where the data says nothing at all. */
  area: DepthArea | null;
  danger: boolean;
  survey: SurveyZone | null;
  /** Rocks, wrecks and depths near the place, nearest first. */
  points: (DepthPoint & { distanceM: number })[];
}

/** How near a charted thing must be to belong to the answer. */
export const DEPTH_TAP_RADIUS_M = 60;

export function depthAt(at: LatLng, features: DepthFeatures, radiusM: number): DepthHere {
  const x = worldX(at.lng);
  const y = worldY(at.lat);
  const here = features.areas.filter((area) => shapeContains(area, x, y));
  return {
    // Neighbouring tiles repeat an area; two different ones only meet at an edge.
    area:
      here
        .filter((area) => area.kind !== 'danger')
        .sort((a, b) => (a.minM ?? -1) - (b.minM ?? -1))[0] ?? null,
    danger: here.some((area) => area.kind === 'danger'),
    survey: features.surveys
      .filter((area) => shapeContains(area, x, y))
      .reduce<SurveyZone | null>((worst, { zone }) => worseSurveyZone(worst, zone), null),
    points: features.points
      .map((point) => ({ ...point, distanceM: haversineM(at, fromWorld(point.x, point.y)) }))
      .filter(({ distanceM }) => distanceM <= radiusM)
      .sort((a, b) => a.distanceM - b.distanceM),
  };
}

const POINT_WORDS: Record<DepthPoint['kind'], string> = {
  sounding: tr('Sounding'),
  shoal: tr('Shoal'),
  rock: tr('Rock'),
  wreck: tr('Wreck'),
  foul: tr('Foul ground'),
  obstruction: tr('Underwater obstruction'),
};

function pointText({ kind, depthM, name, type, distanceM }: DepthHere['points'][number]): string {
  const depth =
    depthM !== null
      ? ` ${chartDepthText(depthM)}`
      : kind === 'rock' || kind === 'foul'
        ? ''
        : tr(', depth unknown');
  const harm = type === 'not-dangerous' ? tr(', not a danger to shipping') : '';
  const anchor = kind === 'foul' ? tr(', do not anchor') : '';
  return tr('{pointWords}{value}{depth}{harm}{anchor} ({distanceM} m away)', {
    pointWords: POINT_WORDS[kind],
    value: name ? ` ${name}` : '',
    depth,
    harm,
    anchor,
    distanceM: Math.round(distanceM),
  });
}

export interface DepthCardOptions {
  title: string;
  safeM: number | null;
  /** When the source cut the data, already written for the reader. */
  dataDate: string;
}

/** The label of the row Atlas works out itself. */
const VERDICT = tr('For your boat');

/** The tap card's rows for a place. */
export function depthIdentify(here: DepthHere, options: DepthCardOptions): OverlayIdentifyGroup {
  const { title, safeM, dataDate } = options;
  const { area, danger, survey, points } = here;
  const properties: Record<string, string> = {};
  const wet = area?.kind === 'depth' && area.minM !== null;

  properties['Charted depth'] = !area
    ? tr('No depth data here. The depth is unknown.')
    : area.kind === 'unsurveyed'
      ? tr('Never surveyed. The depth is unknown.')
      : area.kind === 'dry'
        ? tr('Dries at low water')
        : area.kind === 'land'
          ? tr('Land')
          : tr('{depthRangeText}, without the tide', {
              depthRangeText: depthRangeText(area.minM ?? 0, area.maxM),
            });

  if (area?.kind !== 'land') {
    if (safeM === null) properties[VERDICT] = DRAFT_MISSING_TEXT;
    else if (area?.kind === 'dry') properties[VERDICT] = tr('Too shallow.');
    else if (wet) {
      const need = chartDepthText(safeM);
      const level = depthClass(area.minM!, safeM);
      const certain = area.maxM !== null && area.maxM <= safeM;
      properties[VERDICT] =
        level === 'shallow'
          ? certain
            ? tr('Too shallow: you need {need}.', { need })
            : tr('Can be too shallow: you need {need}.', { need })
          : level === 'caution'
            ? tr('Little to spare: you need {need}.', { need })
            : tr('Charted deeper than the {need} you need.', { need });
    }
  }
  if (danger) properties['Warning'] = tr('Marked danger area');

  const hazards = points.filter(({ kind }) => kind !== 'sounding');
  const nearest = (hazards.length > 0 ? hazards : points).slice(0, 3);
  if (nearest.length > 0) properties['Nearby'] = nearest.map(pointText).join('; ');
  if (survey && area?.kind !== 'land') {
    properties[isPoorSurvey(survey) ? tr('Survey, use with care') : tr('Survey')] =
      surveyZoneText(survey);
  }
  properties['Data'] = dataDate;
  return {
    title,
    properties,
    layerId: SHALLOW_WATER_ID,
    ...(VERDICT in properties ? { atlasRows: [VERDICT] } : {}),
  };
}

/** Reads and words the answer to a tap. */
export async function depthCard(
  source: DepthSource,
  at: LatLng,
  options: DepthCardOptions,
): Promise<OverlayIdentifyGroup> {
  const reach = DEPTH_TAP_RADIUS_M * 1.5;
  const box = {
    sw: { lat: destinationPoint(at, 180, reach).lat, lng: destinationPoint(at, 270, reach).lng },
    ne: { lat: destinationPoint(at, 0, reach).lat, lng: destinationPoint(at, 90, reach).lng },
  };
  try {
    const features = await source.near(box);
    return depthIdentify(depthAt(at, features, DEPTH_TAP_RADIUS_M), options);
  } catch {
    // Said rather than left out: an empty card would read as nothing to report.
    return {
      title: options.title,
      properties: { 'Charted depth': tr('Could not be read. The depth is unknown.') },
      layerId: SHALLOW_WATER_ID,
    };
  }
}
