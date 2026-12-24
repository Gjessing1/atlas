/**
 * Glyphs for the layer switcher's category rows, as stroke paths on a 24×24
 * grid. Data rather than components: both clients draw the same shapes (web
 * as `<svg>`, Android through react-native-svg) at stroke width ~1.7 with round
 * caps and joins, so a category reads the same on a desk and on a phone.
 *
 * Keyed by the catalog's `LayerMeta.group` heading, lower-cased. A heading the
 * server adds later and nobody drew a glyph for falls back to the layer stack.
 */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  'weather & sky': [
    'M7 18.5h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.1 11.9 3.3 3.3 0 0 0 7 18.5z',
    'M17 4.5v1.2M21 8.5h-1.2M19.8 5.7l-.9.9',
  ],
  'terrain & geology': ['M2.8 19l6.3-10 3.1 4.4 2.5-3.7L21.2 19H2.8z'],
  'water & depth': [
    'M3 8c2 0 2-1.5 4.5-1.5S10 8 12 8s2-1.5 4.5-1.5S19 8 21 8',
    'M3 13c2 0 2-1.5 4.5-1.5S10 13 12 13s2-1.5 4.5-1.5S19 13 21 13',
    'M3 18c2 0 2-1.5 4.5-1.5S10 18 12 18s2-1.5 4.5-1.5S19 18 21 18',
  ],
  // An anchor.
  'at sea': [
    'M12 7.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M12 7.5V20',
    'M8.5 11h7',
    'M4.5 13.5c.3 4 3.4 6.5 7.5 6.5s7.2-2.5 7.5-6.5',
  ],
  history: ['M3.5 9.5L12 4.5l8.5 5H3.5z', 'M6 9.5v8M10 9.5v8M14 9.5v8M18 9.5v8', 'M3.5 20h17'],
  'nature & property': ['M5 19c0-8 5-13.5 14-14 0 9-5 14-13.5 14', 'M5 19l7.5-7.5'],
  trails: ['M5 20c1.5-4 4.5-4.5 6-7.5S14 6 19 4', 'M4 20h2.5', 'M17 4h3v3'],
  imagery: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 2.2-2.2L20 17.5', 'M15.5 8.8v.1'],
  travel: [
    'M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11',
    'M3.5 17.5v-3.7a2 2 0 0 1 1.2-1.8h14.6a2 2 0 0 1 1.2 1.8v3.7H3.5z',
  ],
  'fish & hunt': [
    'M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 1 0 0-15z',
    'M12 2v5M12 17v5M2 12h5M17 12h5',
  ],
  // Not catalog groups: the two built-in rows at the switcher's foot.
  'points of interest': [
    'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z',
    'M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5z',
  ],
  'base map': ['M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z', 'M9 4.5v13M15 6.5v13'],
};

const FALLBACK: readonly string[] = [
  'M12 3.5l8.5 4.7L12 13 3.5 8.2z',
  'M3.5 12.5L12 17.3l8.5-4.8',
  'M3.5 16.5L12 21.3l8.5-4.8',
];

/** Stroke paths for a layer-group heading (or `'base map'` / `'points of interest'`). */
export function layerGroupGlyph(group: string): readonly string[] {
  const paths = GLYPHS[group.trim().toLocaleLowerCase()];
  return paths && paths.length > 0 ? paths : FALLBACK;
}
