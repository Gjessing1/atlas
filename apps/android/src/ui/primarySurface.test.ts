import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  primarySurfaceReducer as reduce,
  replacesMapChrome,
  type PrimarySurface,
} from './primarySurface';

const at = { lat: 59.9, lng: 10.7 };
const surfaces: PrimarySurface[] = [
  { kind: 'menu' },
  { kind: 'search', query: null },
  { kind: 'explore' },
  { kind: 'collections', reveal: null },
  { kind: 'layers' },
  { kind: 'settings', section: null },
  { kind: 'weather', at },
  { kind: 'edit-place', placeId: 'p1' },
];

describe('primary surface', () => {
  it('opening any surface from any other leaves only the new one', () => {
    for (const from of [null, ...surfaces]) {
      for (const surface of surfaces) {
        expect(reduce(from, { type: 'open', surface })).toEqual(surface);
      }
    }
  });

  it('a late close cannot dismiss the surface that replaced it', () => {
    const settings: PrimarySurface = { kind: 'settings', section: 'offline' };
    expect(reduce(settings, { type: 'close', kind: 'menu' })).toBe(settings);
    expect(reduce(settings, { type: 'close', kind: 'settings' })).toBeNull();
  });

  it('Back returns to the menu that opened a surface, and otherwise to the map', () => {
    const opened: PrimarySurface[] = [
      { kind: 'explore', fromMenu: true },
      { kind: 'collections', reveal: null, fromMenu: true },
      { kind: 'layers', fromMenu: true },
      { kind: 'settings', section: null, fromMenu: true },
      { kind: 'weather', at, fromMenu: true },
    ];
    for (const surface of opened) {
      const { kind } = surface;
      const menu = reduce(surface, { type: 'back', kind });
      expect(menu).toEqual({ kind: 'menu' });
      expect(reduce(menu, { type: 'back', kind: 'menu' })).toBeNull();
      // ✕ and a downward drag leave the menu closed.
      expect(reduce(surface, { type: 'close', kind })).toBeNull();
    }
    for (const surface of surfaces) {
      expect(reduce(surface, { type: 'back', kind: surface.kind })).toBeNull();
    }
    expect(reduce(opened[2]!, { type: 'back', kind: 'settings' })).toBe(opened[2]);
  });

  it('a forecast re-aimed by a pick still goes back to the menu it came from', () => {
    const aimed = reduce(
      { kind: 'weather', at, fromMenu: true },
      { type: 'aim-weather', at: { lat: 60, lng: 11 } },
    );
    expect(reduce(aimed, { type: 'back', kind: 'weather' })).toEqual({ kind: 'menu' });
  });

  it('a finished request opens its surface only over the bare map', () => {
    const offline: PrimarySurface = { kind: 'settings', section: 'offline' };
    const search: PrimarySurface = { kind: 'search', query: null };
    expect(reduce(null, { type: 'open-if-idle', surface: offline })).toBe(offline);
    expect(reduce(search, { type: 'open-if-idle', surface: offline })).toBe(search);
  });

  it('a payload does not survive into the next opening', () => {
    const linked = reduce(null, {
      type: 'open',
      surface: { kind: 'search', query: 'Storgata 1' },
    });
    const closed = reduce(linked, { type: 'close', kind: 'search' });
    expect(reduce(closed, { type: 'open', surface: { kind: 'search', query: null } })).toEqual({
      kind: 'search',
      query: null,
    });
  });

  it('a shown record is not revealed again, and the list stays open', () => {
    const open: PrimarySurface = { kind: 'collections', reveal: { kind: 'track', id: 't1' } };
    expect(reduce(open, { type: 'revealed' })).toEqual({ kind: 'collections', reveal: null });
  });

  it('picking a point re-aims an open forecast and never opens one', () => {
    const next = { lat: 60, lng: 11 };
    expect(reduce({ kind: 'weather', at }, { type: 'aim-weather', at: next })).toEqual({
      kind: 'weather',
      at: next,
    });
    expect(reduce(null, { type: 'aim-weather', at: next })).toBeNull();
  });

  it('only sheets on the live map replace its controls', () => {
    expect(surfaces.filter(replacesMapChrome).map((surface) => surface.kind)).toEqual([
      'menu',
      'search',
      'explore',
      'collections',
    ]);
    expect(replacesMapChrome(null)).toBe(false);
  });

  it('no sheet has gone back to a boolean of its own in App', () => {
    const app = readFileSync(fileURLToPath(new URL('../../App.tsx', import.meta.url)), 'utf8');
    expect(app.match(/const \[\w+Open, set\w+Open\] = useState/g)).toBeNull();
  });
});
