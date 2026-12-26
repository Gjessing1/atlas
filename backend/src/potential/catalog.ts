import type { LayerMeta } from '@atlas/core';
import {
  BAND_LABELS,
  CELL_MAX_TILE_ZOOM,
  CELL_ZOOM,
  heatColor,
  heatRamp,
  SEASONS,
  SURFACE_BANDS,
} from '@atlas/potential';
import { DERIVE_MODELS, type DeriveModel } from './models.js';

/**
 * Derived surfaces as ordinary catalog rows.
 *
 * The engine's output is not a new kind of thing to the user: it is a layer you
 * switch on, fade, and tap. So it enters through the same `/api/layers` catalog
 * as every WMS overlay and is rendered by the panels both clients already have —
 * the only genuinely new part is the **target**, and that rides on the layer
 * options mechanism which shipped in v0.104.0 for the wildlife layer.
 *
 * Two fields make it work without a second rendering path:
 *
 * - `derived` tells the client to build its tile URL from the derive service
 *   rather than the overlay proxy, and carries the ramp's words and colours as
 *   *data*. The legend belongs to the model, not to two hand-written client
 *   copies that can disagree about what "Promising water" is coloured.
 * - `profiles: ['potential']` is a tag no *shipped* client's Fish & Hunt profile
 *   carries. That is deliberate, and the same trick the vector layers use: a
 *   device still on an older bundle never lists a row it cannot draw, instead of
 *   requesting `/api/overlay/lake-fishing/…` and rendering a permanently blank
 *   layer. The tag is added to the profile in this same release.
 */

/** The profile tag that surfaces derived rows; see the note above. */
export const POTENTIAL_PROFILE_TAG = 'potential';

/**
 * Panel group heading for the derived surfaces, shared with the hunting registers.
 * The heading says nothing about them being modelled, so both clients label each
 * row themselves, from `derived` (`MODELLED_LAYER_LABEL` in core).
 */
export const POTENTIAL_GROUP = 'Fish & Hunt';

/** What a lake surface rests on. Read by whoever opens "About these estimates", so it can be plain. */
const ABOUT_LAKES = [
  'Colours compare each lake with itself, from low to high. They show where in a lake to start, not which lake is better. Tap a lake to see how it compares with others.',
  'The estimates are worked out from the shoreline, streams in and out, the land around the lake and, where there is one, the depth survey. Without a survey the depth near the bank is judged from how steep the land is, and nothing is said about the water further out.',
  'Checked against depth surveys the estimate had not seen, it was best for trout and perch where the land by the lake is gentle, and for char and whitefish where it is steeper. In small lakes with steeper land it was no help for trout and perch. The check says nothing about where fish are caught.',
  'The season moves the depth the species is expected at. Automatic follows today’s date.',
  'The best times come from the weather and the light in the area. They are kept apart from the colours, which do not change with the weather.',
  'Whether a species lives in a lake comes from fish surveys and recorded finds. It does not change the colours. Many lakes have no record, and some records are old.',
];

const ABOUT_AREAS = [
  'Colours compare the places in the area with each other. They are not a score you can compare with another part of the country.',
  'The estimates are worked out from public Norwegian maps and registers.',
];

const ABOUT_ALL = [
  'A new area is worked out the first time someone looks at it. Places without colour can be low, not worked out yet or not covered. Tap one to see which.',
  'An estimate does not show that the species is there, and it promises no catch. Check the rules and permits before you go.',
];

/** `rgba()` for the panel's legend swatches. */
function swatch(color: readonly [number, number, number, number]): string {
  const [r, g, b, a] = color;
  return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(2)})`;
}

/**
 * One derived model as a catalog row.
 *
 * The description states the two things a user must know before believing a
 * heatmap of an opinion: what it is built from, and that the colours are ranks
 * *within the area on screen* rather than a national score.
 */
export function derivedLayerMeta(model: DeriveModel): LayerMeta {
  return {
    id: model.layer,
    rev: model.rev,
    title: model.label,
    description: model.heat
      ? 'Highlights promising fishing locations within each lake. Estimates are based on available geographical and depth data.'
      : 'Highlights promising places in the area. Estimates are based on available geographical data.',
    group: POTENTIAL_GROUP,
    attribution: `Derived by Atlas from ${model.attribution ?? '© Kartverket, NVE and NIBIO data'}`,
    // A cell *is* a z11 tile, so below that there is nothing to draw and
    // nothing to prepare; above z13 the client overzooms the cell's own pixels.
    minzoom: CELL_ZOOM,
    maxzoom: model.maxTileZoom ?? CELL_MAX_TILE_ZOOM,
    // A heatmap carries its own transparency, and fading it further over blue water turns its orange
    // brown. The stepped surfaces have none, and hide the shoreline they are read against.
    defaultOpacity: model.heat ? 0.9 : 0.7,
    // The overlay proxy's identify route knows nothing about derived layers;
    // a tap is answered by the explain endpoint, which returns reasoning rather
    // than upstream attributes.
    identify: false,
    profiles: [POTENTIAL_PROFILE_TAG],
    derived: {
      vocabulary: model.vocabulary,
      legend: SURFACE_BANDS.map((band, i) => ({
        key: band.key,
        label: BAND_LABELS[model.vocabulary][band.key],
        color: swatch(
          // A client from before the bar still draws the words, in the colours the map now has.
          model.heat
            ? heatColor((band.minRank + (SURFACE_BANDS[i + 1]?.minRank ?? 1)) / 2)
            : band.color,
        ),
      })),
      ...(model.heat ? { ramp: heatRamp().map(swatch) } : {}),
      about: [...(model.heat ? ABOUT_LAKES : ABOUT_AREAS), ...ABOUT_ALL],
      ...(model.variantAt
        ? {
            seasons: SEASONS.map((season) => ({
              value: season,
              label: season.charAt(0).toUpperCase() + season.slice(1),
            })),
          }
        : {}),
    },
    options: [
      {
        key: 'target',
        label: 'Tuned for',
        defaultValue: model.targets[0]!.value,
        choices: model.targets.map((target) => ({
          value: target.value,
          label: target.label,
          ...(target.caption ? { caption: target.caption } : {}),
          ...(target.group ? { group: target.group } : {}),
        })),
      },
    ],
  };
}

/**
 * Every derived layer this build offers. The diagnostic `inputs` model is
 * excluded by its own declaration (`catalog: false`): no user is offered a
 * heatmap of an opinion nobody has formed yet.
 */
export function derivedLayerMetas(models: readonly DeriveModel[] = DERIVE_MODELS): LayerMeta[] {
  return models.filter((model) => model.catalog).map(derivedLayerMeta);
}
