import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAP_PROFILE,
  defaultMapProfilePreferences,
  baseProfileId,
  canonicalProfileId,
  isMapProfile,
  groupLayerCatalog,
  layerDefaultsOn,
  layerIsContextual,
  layersForProfile,
  MAP_PROFILES,
  mapProfile,
  mapProfileForRouting,
  newCustomProfileId,
  preferredLayersForProfile,
  resolveMapProfiles,
  sanitizeMapProfilePreferences,
  searchLayerGroups,
  type LayerMeta,
} from './index.js';

describe('map profiles', () => {
  const meta = (id: string, profiles?: string[]): LayerMeta =>
    ({ id, rev: 1, profiles }) as LayerMeta;

  it('narrows unknown ids to the default profile', () => {
    expect(isMapProfile('hike')).toBe(true);
    expect(isMapProfile('rocket')).toBe(false);
    expect(isMapProfile(null)).toBe(false);
    expect(mapProfile('rocket').id).toBe(DEFAULT_MAP_PROFILE);
  });

  it('maps navigation modes back to their matching cartography', () => {
    expect(mapProfileForRouting('car')?.id).toBe('drive');
    expect(mapProfileForRouting('bike')?.id).toBe('bike');
    expect(mapProfileForRouting('hike')?.id).toBe('hike');
    // Hike & Run is the map for both foot costings.
    expect(mapProfileForRouting('run')?.id).toBe('hike');
    expect(mapProfileForRouting('foot')?.id).toBe('explore');
    expect(mapProfileForRouting('boat')?.id).toBe('boat');
  });

  it('starts Boat with the chart and the anchorages, and nothing that colours over the depths', () => {
    const boat = mapProfile('boat');
    expect(boat.routing).toBe('boat');
    for (const id of ['nautical-chart', 'anchorages'])
      expect(layerDefaultsOn(id, 'boat')).toBe(true);
    expect(layerDefaultsOn('sea-speed-limits', 'boat')).toBe(false);
    expect(layerDefaultsOn('sea-depth', 'boat')).toBe(false);
    expect(layerIsContextual(meta('sea-depth', ['boat', 'fishing']), 'boat')).toBe(true);
  });

  it('treats untagged general-purpose layers as contextual nowhere', () => {
    for (const p of MAP_PROFILES) {
      expect(layerIsContextual(meta('hillshade'), p.id)).toBe(false);
      expect(layerIsContextual(meta('property', []), p.id)).toBe(false);
    }
  });

  it('marks a tagged layer contextual only in its own profile', () => {
    expect(layerIsContextual(meta('trails-ski', ['ski']), 'ski')).toBe(true);
    expect(layerIsContextual(meta('trails-ski', ['ski']), 'explore')).toBe(false);
    expect(layerIsContextual(meta('trails-ski', ['ski']), 'hike')).toBe(false);
  });

  it('matches the hiking tag from the hike profile despite the differing words', () => {
    expect(layerIsContextual(meta('trails-hiking', ['hiking']), 'hike')).toBe(true);
    expect(layerIsContextual(meta('trails-bike', ['bike']), 'bike')).toBe(true);
  });

  it('offers marked hiking trails in Fish & Hunt without starting them automatically', () => {
    const trails = meta('trails-hiking', ['hiking', 'fishing', 'hunting']);
    expect(layerIsContextual(trails, 'fishhunt')).toBe(true);
    expect(layerDefaultsOn('trails-hiking', 'fishhunt')).toBe(false);
  });

  it('offers every layer in every profile, its own layers first', () => {
    // A profile no longer hides another profile's layers — "where did
    // Weakened ice go?" was the cost of that. It only orders the list.
    const group = (id: string, name: string, profiles?: string[]) =>
      ({ ...meta(id, profiles), group: name }) as LayerMeta;
    const catalog = [
      group('hillshade', 'Terrain'),
      group('trails-ski', 'Trails', ['ski']),
      group('sea-depth', 'Water & depth'),
      group('ice-weak', 'Water & depth', ['fishing', 'hunting', 'ski']),
      group('trails-hiking', 'Trails', ['hiking']),
    ];
    expect(layersForProfile(catalog, 'explore').map((m) => m.id)).toEqual([
      'hillshade',
      'trails-ski',
      'trails-hiking',
      'sea-depth',
      'ice-weak',
    ]);
    expect(layersForProfile(catalog, 'hike').map((m) => m.id)).toEqual([
      'trails-hiking',
      'trails-ski',
      'hillshade',
      'sea-depth',
      'ice-weak',
    ]);
    for (const p of MAP_PROFILES) {
      expect(layersForProfile(catalog, p.id)).toHaveLength(catalog.length);
    }
  });

  it('groups the catalog by theme, with the profile’s own groups first', () => {
    // The server sends the catalog in authoring order, which puts the
    // general-purpose rows first: in Curiosities that opened the switcher on
    // Hillshade and Satellite with the eight registers the profile exists for
    // below them.
    const group = (id: string, name: string, profiles?: string[]) =>
      ({ ...meta(id, profiles), group: name }) as LayerMeta;
    const catalog = [
      group('hillshade', 'Terrain'),
      group('satellite', 'Imagery'),
      group('lake-depth', 'Water & depth'),
      group('groundwater-wells', 'Water & depth', ['curiosities']),
      group('heritage-sites', 'History', ['curiosities']),
      group('old-mines', 'History', ['curiosities']),
    ];
    const grouped = groupLayerCatalog(catalog, 'curiosities');
    expect(grouped.map((g) => g.name)).toEqual(['Water & depth', 'History', 'Terrain', 'Imagery']);
    // One tagged row lifts its whole section rather than splitting the
    // heading — and leads it, so the first row under the first heading is not
    // a general-purpose layer.
    expect(grouped[0]!.contextual).toBe(true);
    expect(grouped[0]!.layers.map((m) => m.id)).toEqual(['groundwater-wells', 'lake-depth']);
    expect(grouped[1]!.layers.map((m) => m.id)).toEqual(['heritage-sites', 'old-mines']);
    expect(grouped.at(-1)!.contextual).toBe(false);
  });

  it('searches layer titles and descriptions, dropping emptied headings', () => {
    const layer = (id: string, group: string, title: string, description: string) =>
      ({ ...meta(id), group, title, description }) as LayerMeta;
    const groups = groupLayerCatalog(
      [
        layer('radar', 'Weather', 'Precipitation radar', 'Rain and snow from MET'),
        layer('wind', 'Weather', 'Wind', 'Forecast wind speed'),
        layer('hillshade', 'Terrain', 'Hillshade', 'Relief shading'),
      ],
      'explore',
    );
    expect(searchLayerGroups(groups, '  ')).toEqual(groups);
    const hits = searchLayerGroups(groups, 'SNOW');
    expect(hits.map((g) => g.name)).toEqual(['Weather']);
    expect(hits[0]!.layers.map((m) => m.id)).toEqual(['radar']);
    expect(searchLayerGroups(groups, 'volcano')).toEqual([]);
  });

  it('leaves the server order alone for a profile with no tags of its own', () => {
    const group = (id: string, name: string) => ({ ...meta(id), group: name }) as LayerMeta;
    const catalog = [group('hillshade', 'Terrain'), group('satellite', 'Imagery')];
    expect(groupLayerCatalog(catalog, 'explore').map((g) => g.name)).toEqual([
      'Terrain',
      'Imagery',
    ]);
  });

  it('turns a profile default layer on only within that profile', () => {
    // Hike surfaces the trail network by default; nobody else does.
    expect(layerDefaultsOn('trails-hiking', 'hike')).toBe(true);
    expect(layerDefaultsOn('trails-hiking', 'explore')).toBe(false);
    expect(layerDefaultsOn('trails-hiking', 'bike')).toBe(false);
    expect(layerDefaultsOn('hillshade', 'hike')).toBe(false);
  });

  it('starts the trail and terrain overlays on for Hike & Run and Ski', () => {
    expect(mapProfile('hike').defaultLayers).toEqual(['trails-hiking', 'topo-footpaths']);
    expect(mapProfile('ski').defaultLayers).toEqual(['trails-ski', 'avalanche-danger']);
    // The day's forecast is on in Ski; the steepness surface below is not.
    expect(layerDefaultsOn('avalanche-danger', 'ski')).toBe(true);
    expect(layerDefaultsOn('trails-ski', 'ski')).toBe(true);
    // terrain-slope is noisy, so it is offered in Ski but not started on.
    expect(layerDefaultsOn('terrain-slope', 'ski')).toBe(false);
    expect(layerIsContextual(meta('terrain-slope', ['hiking', 'ski']), 'ski')).toBe(true);
  });

  it('reads the retired Run profile as Hike & Run', () => {
    expect(MAP_PROFILES.map((p) => p.id)).not.toContain('run');
    expect(mapProfile('hike').label).toBe('Hike & Run');
    expect(isMapProfile('run')).toBe(true);
    expect(canonicalProfileId('run')).toBe('hike');
    expect(mapProfile('run').id).toBe('hike');
    expect(layerDefaultsOn('trails-hiking', 'run')).toBe(true);
    // Run's running-tagged rows still lead the Hike & Run list after the merge.
    expect(layerIsContextual(meta('track-run', ['running']), 'hike')).toBe(true);
  });

  it('resolves a custom profile to its base everywhere an id is enough', () => {
    const id = newCustomProfileId('ski', () => 0.5);
    expect(id).toMatch(/^ski~[a-z0-9]{8}$/);
    expect(baseProfileId(id)).toBe('ski');
    expect(isMapProfile(id)).toBe(true);
    expect(mapProfile(id).id).toBe('ski');
    expect(layerDefaultsOn('trails-ski', id)).toBe(true);
    expect(layerIsContextual(meta('trails-ski', ['ski']), id)).toBe(true);
    // A custom id over an unknown base is not a profile.
    expect(isMapProfile('rocket~abcdef12')).toBe(false);
    expect(baseProfileId('rocket~abcdef12')).toBe(DEFAULT_MAP_PROFILE);
  });

  it('offers Fish & Hunt as a non-routing preset over general-purpose layers', () => {
    const fishhunt = mapProfile('fishhunt');
    expect(fishhunt.routing).toBeNull();
    // Most defaults are untagged general-purpose Norwegian layers, offered in
    // every profile and merely started on here; `statskog-jaktfelt` is the one
    // hunting-tagged default (surfaced because this profile carries `hunting`),
    // while `land-cover` and `rivers` are tagged for the outdoor/water profiles
    // but only *start on* here. Outside Norway they are simply absent.
    expect(fishhunt.defaultLayers).toEqual([
      'property',
      'lake-depth',
      'sea-depth',
      'hillshade',
      'terrain-contours',
      'topo-footpaths',
      'statskog-jaktfelt',
      'ice-weak',
      'ice-observations',
      'land-cover',
      'rivers',
    ]);
    for (const id of fishhunt.defaultLayers!) {
      expect(layerDefaultsOn(id, 'fishhunt')).toBe(true);
      expect(layerDefaultsOn(id, 'explore')).toBe(false);
    }
  });

  it('states plainly that no Fish & Hunt layer grants permission', () => {
    // The one way this profile could actively mislead: Statskog covers state
    // land only, so a blank private forest must never read as "free to hunt".
    // Both panels render `note`, so the guarantee is that it exists and says so.
    const note = mapProfile('fishhunt').note ?? '';
    expect(note).toContain('never permission');
    expect(note).toContain('landowner');
    // Only the two profiles that draw *registers* of things a person might go
    // and stand on carry one — a note on every profile would be wallpaper.
    expect(MAP_PROFILES.filter((p) => p.note).map((p) => p.id)).toEqual([
      'fishhunt',
      'curiosities',
    ]);
  });

  it('offers Curiosities as a wholly contextual preset that promises nothing', () => {
    const curiosities = mapProfile('curiosities');
    // No travel mode, like Ski and Fish & Hunt: it is cartography plus a set of
    // registers, not a costing.
    expect(curiosities.routing).toBeNull();
    expect(curiosities.layerTags).toEqual(['curiosities']);
    expect(curiosities.defaultLayers).toEqual(['heritage-sites', 'geoheritage']);
    // The registers lead the list here and only here; elsewhere they are
    // still offered, but below the profile's own layers and never started on.
    for (const id of ['heritage-sites', 'wrecks', 'old-mines', 'alien-species']) {
      expect(layerIsContextual(meta(id, ['curiosities']), 'curiosities')).toBe(true);
      for (const other of MAP_PROFILES.filter((p) => p.id !== 'curiosities')) {
        expect(layerIsContextual(meta(id, ['curiosities']), other.id)).toBe(false);
        expect(layerDefaultsOn(id, other.id)).toBe(false);
      }
    }
    // A register is not permission, not safety, and not a survey — all three
    // failure modes of this profile are named where both panels render them.
    const note = curiosities.note ?? '';
    expect(note).toContain('registers, not invitations');
    expect(note).toContain('protected by law');
    expect(note).toContain('unsurveyed, not empty');
  });

  it('only names travel modes the routing package actually knows', () => {
    // A profile whose `routing` drifts from ROUTING_PROFILES would silently
    // fail at request time; core can't import routing, so assert the ids here.
    const known = ['car', 'bike', 'foot', 'hike', 'run', 'boat'];
    for (const p of MAP_PROFILES) {
      if (p.routing !== null) expect(known).toContain(p.routing);
    }
  });
});

describe('map profile preferences', () => {
  it('sanitizes hidden profiles and keeps a recovery profile', () => {
    expect(
      sanitizeMapProfilePreferences({
        hidden: ['drive', 'rocket', 'drive'],
        layers: { hike: ['trails-hiking', 'weather', 'weather'], rocket: ['x'] },
      }),
    ).toEqual({
      order: ['explore', 'drive', 'bike', 'hike', 'ski', 'boat', 'fishhunt', 'curiosities'],
      visible: ['explore', 'bike', 'hike', 'ski', 'boat', 'fishhunt', 'curiosities'],
      hidden: ['drive'],
      custom: [],
      layers: { hike: ['trails-hiking', 'weather'] },
    });
    // Hiding everything is not a state the switcher can render, so Explore
    // comes back — and stops being listed as hidden, or it would come back
    // switched off.
    const all = MAP_PROFILES.map((p) => p.id);
    expect(sanitizeMapProfilePreferences({ hidden: all })).toMatchObject({
      visible: ['explore'],
      hidden: all.filter((id) => id !== 'explore'),
    });
  });

  it('reads a pre-v0.143 value without hiding the profiles it predates', () => {
    // The stored shape used to be the *positive* list, which cannot say
    // anything about a profile that did not exist when it was written. A user
    // who had switched Drive off back then must keep Drive off and still be
    // shown Curiosities — the whole reason the stored field is now `hidden`.
    const legacy = sanitizeMapProfilePreferences({
      visible: ['explore', 'bike', 'hike', 'run', 'ski', 'fishhunt'],
      layers: {},
    });
    expect(legacy.hidden).toEqual(['drive']);
    expect(legacy.visible).toContain('curiosities');
    expect(legacy.visible).not.toContain('drive');
    // A legacy list that names nothing is corrupt, not a demand to hide six
    // profiles: the old sanitizer replaced it with Explore rather than honour
    // it, so reading intent out of it now would invent a choice nobody made.
    expect(sanitizeMapProfilePreferences({ visible: [] })).toEqual(defaultMapProfilePreferences());
  });

  it('keeps the user order and slots unnamed profiles beside their curated neighbour', () => {
    const prefs = sanitizeMapProfilePreferences({
      order: ['ski', 'explore', 'hike'],
      hidden: [],
    });
    // Each unnamed profile lands after its nearest curated predecessor that
    // is named: drive and bike after explore, the rest of the list after ski.
    expect(prefs.order).toEqual([
      'ski',
      'boat',
      'fishhunt',
      'curiosities',
      'explore',
      'drive',
      'bike',
      'hike',
    ]);
    expect(prefs.visible).toEqual(prefs.order);
  });

  it('migrates the retired Run profile into Hike & Run', () => {
    const prefs = sanitizeMapProfilePreferences({
      order: ['run', 'explore'],
      hidden: ['run'],
      layers: { run: ['trails-hiking'] },
    });
    expect(prefs.order[0]).toBe('hike');
    expect(prefs.hidden).toEqual(['hike']);
    expect(prefs.layers).toEqual({ hike: ['trails-hiking'] });
    // Hike & Run's own choice beats the one inherited from Run.
    expect(sanitizeMapProfilePreferences({ layers: { run: ['a'], hike: ['b'] } }).layers).toEqual({
      hike: ['b'],
    });
  });

  it('keeps well-formed custom profiles and drops the rest', () => {
    const prefs = sanitizeMapProfilePreferences({
      order: ['hike~abcd1234', 'explore'],
      hidden: ['hike~abcd1234'],
      custom: [
        { id: 'hike~abcd1234', label: '  Trail run  ', icon: 'run', base: 'drive' },
        { id: 'hike~abcd1234', label: 'Duplicate', icon: 'run' },
        { id: 'rocket~abcd1234', label: 'Bad base', icon: 'run' },
        { id: 'ski~zzzz9999', label: '', icon: 'ski' },
        { id: 'ski~yyyy8888', label: 'Off-piste', icon: 'not-an-icon' },
      ],
      layers: { 'hike~abcd1234': ['trails-hiking'], 'drive~gone1234': ['x'] },
    });
    expect(prefs.custom).toEqual([
      // The base comes from the id, never from a field that could disagree.
      { id: 'hike~abcd1234', label: 'Trail run', icon: 'run', base: 'hike' },
      { id: 'ski~yyyy8888', label: 'Off-piste', icon: 'ski', base: 'ski' },
    ]);
    expect(prefs.order[0]).toBe('hike~abcd1234');
    // Unnamed in the stored order, so placed right after its base.
    expect(prefs.order.indexOf('ski~yyyy8888')).toBe(prefs.order.indexOf('ski') + 1);
    expect(prefs.hidden).toEqual(['hike~abcd1234']);
    expect(prefs.layers).toEqual({ 'hike~abcd1234': ['trails-hiking'] });

    const resolved = resolveMapProfiles(prefs);
    const custom = resolved.find((p) => p.id === 'hike~abcd1234')!;
    expect(custom).toMatchObject({
      label: 'Trail run',
      icon: 'run',
      base: 'hike',
      routing: 'hike',
      custom: true,
    });
    expect(custom.defaultLayers).toEqual(mapProfile('hike').defaultLayers);
  });

  it('uses Atlas defaults until a profile has an explicit layer selection', () => {
    const defaults = defaultMapProfilePreferences();
    expect(preferredLayersForProfile(defaults, 'hike')).toEqual([
      'trails-hiking',
      'topo-footpaths',
    ]);
    expect(preferredLayersForProfile({ ...defaults, layers: { hike: [] } }, 'hike')).toEqual([]);
  });
});
