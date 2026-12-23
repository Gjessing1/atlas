import { describe, expect, it } from 'vitest';

import { layerGroupGlyph } from './layer-glyphs.js';
import { LAYER_GROUPS } from './profiles.js';

describe('layer group glyphs', () => {
  const fallback = layerGroupGlyph('a heading nobody drew');

  it('draws a glyph of its own for every catalog heading', () => {
    const glyphs = LAYER_GROUPS.map((group) => layerGroupGlyph(group));
    expect(glyphs).not.toContain(fallback);
    expect(new Set(glyphs).size).toBe(LAYER_GROUPS.length);
  });
});
