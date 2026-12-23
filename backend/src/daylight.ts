import { DAYLIGHT_ID, type LayerMeta } from '@atlas/core';

/**
 * The day/night row. Nothing behind it on this server: the client works out the
 * sun's position and draws the bands itself, so the row exists only to be
 * switched on in the layer list like any other overlay.
 *
 * `vector: true` keeps clients from asking `/api/overlay/daylight/…` for
 * tiles; Android bundles from before the renderer hide vector rows they cannot
 * draw, so an old phone never shows a switch that does nothing.
 */
export function daylightLayerMeta(): LayerMeta {
  return {
    id: DAYLIGHT_ID,
    rev: 1,
    title: 'Day & night',
    description:
      'Where the sun is up, down and in twilight right now — and over the next 24 hours, ' +
      'played forward on a timeline.',
    group: 'Weather & sky',
    attribution: 'Sun position computed on the device',
    maxzoom: 22,
    defaultOpacity: 1,
    identify: false,
    coverageNote:
      'Bands deepen from sunset through civil, nautical and astronomical twilight to full ' +
      'night. Computed on the device, so it works offline; it ignores terrain, so a deep ' +
      'valley loses the sun earlier than the map shows.',
    // Tags, not profile ids: Explore's own tag, and the Sky rows' home.
    profiles: ['explore', 'curiosities'],
    vector: true,
  };
}
