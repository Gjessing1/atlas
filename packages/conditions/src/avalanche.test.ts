import { describe, expect, it } from 'vitest';
import {
  AVALANCHE_DANGER_COLORS,
  avalancheDangerIdentify,
  avalancheLevel,
  nextDay,
  normalizeVarsom,
  norwegianDay,
  varsomRing,
  type AvalancheRegionProperties,
} from './avalanche.js';

// Shapes copied from api01.nve.no v6.3.0 (Region, RegionSummary/Detail) for
// 2026-02-15, trimmed to the fields Atlas reads.
const REGIONS = [
  {
    Id: 3011,
    Name: 'Tromsø',
    TypeName: 'A',
    Polygon: ['69.9,18.4 69.9,19.6 69.4,19.6 69.4,18.4'],
  },
  { Id: 3045, Name: 'Oslo', TypeName: 'B', Polygon: ['60.0,10.5 60.0,11.0 59.8,11.0 59.8,10.5'] },
  { Id: 9999, Name: 'Broken', TypeName: 'A', Polygon: ['not,a ring'] },
];

const SUMMARY = [
  {
    Id: 3011,
    AvalancheWarningList: [
      {
        DangerLevel: '3',
        ValidFrom: '2026-02-15T00:00:00',
        PublishTime: '2026-02-15T08:12:19.453',
        MainText: 'Avoid all avalanche terrain.',
        AvalancheProblems: [
          { AvalancheProblemTypeName: 'Persistent weak layer (slab avalanches)' },
          { AvalancheProblemTypeName: 'Wind drifted snow (slab avalanches)' },
          { AvalancheProblemTypeName: 'Persistent weak layer (slab avalanches)' },
        ],
      },
      { DangerLevel: '2', ValidFrom: '2026-02-16T00:00:00', MainText: 'Tomorrow' },
    ],
  },
  {
    Id: 3045,
    AvalancheWarningList: [{ DangerLevel: '0', ValidFrom: '2026-02-15T00:00:00' }],
  },
];

describe('Varsom avalanche danger', () => {
  it('reads Varsom rings latitude first and closes them', () => {
    const ring = varsomRing('69.9,18.4 69.9,19.6 69.4,19.6');
    expect(ring?.[0]).toEqual([18.4, 69.9]);
    expect(ring?.at(-1)).toEqual([18.4, 69.9]);
    expect(varsomRing('69.9,18.4 69.9')).toBeNull();
    expect(varsomRing('99,18 69,19 68,19')).toBeNull();
  });

  it('parses levels strictly', () => {
    expect(avalancheLevel('3')).toBe(3);
    expect(avalancheLevel(0)).toBe(0);
    expect(avalancheLevel('6')).toBeNull();
    expect(avalancheLevel('')).toBeNull();
  });

  it('works in Norwegian calendar days', () => {
    // 23:30 UTC on 14 Feb is already 15 Feb in Oslo.
    expect(norwegianDay(Date.parse('2026-02-14T23:30:00Z'))).toBe('2026-02-15');
    expect(nextDay('2026-02-28')).toBe('2026-03-01');
  });

  it('draws every region, rated or not, and badges only the rated ones', () => {
    const fc = normalizeVarsom(REGIONS, SUMMARY, '2026-02-15');
    const areas = fc.features.filter((f) => !f.properties?.['badge']);
    const badges = fc.features.filter((f) => f.properties?.['badge']);
    expect(areas.map((f) => f.properties?.['name'])).toEqual(['Oslo', 'Tromsø']);
    expect(badges).toHaveLength(1);
    const tromso = badges[0]!.properties as AvalancheRegionProperties;
    expect(tromso).toMatchObject({
      level: 3,
      levelText: '3',
      color: AVALANCHE_DANGER_COLORS[3],
      tomorrowLevel: 2,
      problems: 'Persistent weak layer (slab avalanches) · Wind drifted snow (slab avalanches)',
      url: 'https://www.varsom.no/snoskred/varsling/varsel/Troms%C3%B8/2026-02-15',
    });
    const oslo = areas[0]!.properties as AvalancheRegionProperties;
    expect(oslo).toMatchObject({ level: 0, levelText: '', regionType: 'B', mainText: '' });
  });

  it('reads an off-season summary as unrated everywhere, never as low danger', () => {
    const fc = normalizeVarsom(REGIONS, [], '2026-11-23');
    expect(fc.features.every((f) => f.properties?.['level'] === 0)).toBe(true);
    expect(fc.features.some((f) => f.properties?.['badge'])).toBe(false);
  });

  it('words a rated and an unrated region for the card', () => {
    const fc = normalizeVarsom(REGIONS, SUMMARY, '2026-02-15');
    const [oslo, tromso] = fc.features;
    const rated = avalancheDangerIdentify(tromso!.properties);
    expect(rated?.title).toBe('Avalanche danger');
    expect(rated?.properties).toMatchObject({
      Region: 'Tromsø',
      Danger: '3 – Considerable',
      Forecast: 'Avoid all avalanche terrain.',
      Valid: '2026-02-15',
      Tomorrow: '2 – Moderate',
    });
    expect(avalancheDangerIdentify(oslo!.properties)?.properties['Danger']).toMatch(/only when/);
    expect(avalancheDangerIdentify({ name: 'X' })).toBeNull();
  });
});
