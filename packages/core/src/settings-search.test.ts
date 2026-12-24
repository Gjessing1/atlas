import { afterEach, describe, expect, it, vi } from 'vitest';

import { searchSettings, SETTINGS_ENTRIES } from './settings-search.js';
import { settingsSectionsFor } from './settings.js';

const layers = [
  { id: 'hillshade', title: 'Hillshade', description: 'Shaded relief from a terrain model' },
  { id: 'nautical-chart', title: 'Nautical chart', description: 'Depths and marks' },
];
const profiles = [{ id: 'custom-1', label: 'Trail run' }];

const ids = (query: string, platform: 'web' | 'android' = 'android') =>
  searchSettings(platform, query, { layers, profiles }).map((hit) => hit.id);

describe('the list of settings', () => {
  it('names each once, and points only at controls that are in it', () => {
    const all = SETTINGS_ENTRIES.map((entry) => entry.id);
    expect(new Set(all).size).toBe(all.length);
    for (const entry of SETTINGS_ENTRIES) if (entry.at) expect(all).toContain(entry.at);
  });

  it('has something in every section', () => {
    for (const section of settingsSectionsFor('android')) {
      expect(SETTINGS_ENTRIES.some((entry) => entry.section === section.id)).toBe(true);
    }
  });
});

describe('searchSettings', () => {
  it('finds nothing for a blank query or a word no setting knows', () => {
    expect(ids('')).toEqual([]);
    expect(ids('  , ')).toEqual([]);
    expect(ids('volcano')).toEqual([]);
  });

  it('says where a hit is and what to scroll to', () => {
    expect(searchSettings('web', 'walking pace')).toEqual([
      {
        id: 'walking-pace',
        section: 'navigation',
        label: 'Walking pace',
        detail: 'Navigation',
        target: 'walking-pace',
      },
    ]);
  });

  it('knows a setting by what people call it', () => {
    expect(ids('dark mode')[0]).toBe('theme');
    expect(ids('backup')).toEqual(['export']);
    expect(ids('motorhome')).toEqual(['vehicle-type']);
    expect(ids('pip')).toEqual(['mini-window']);
  });

  it('puts a control’s own name before a synonym, and a description last', () => {
    expect(ids('vehicle')).toEqual(['vehicle-type', 'vehicle-plate', 'section:navigation']);
    expect(ids('terrain')).toEqual(['layer:hillshade']);
    expect(ids('nautical')).toEqual(['layer:nautical-chart', 'offline-charts']);
  });

  it('opens a section itself, without listing all that is in it', () => {
    const hits = searchSettings('web', 'navigation');
    expect(hits[0]).toMatchObject({ id: 'section:navigation', target: null });
    expect(hits.map((hit) => hit.id)).toEqual(['section:navigation', 'nav-widgets']);
  });

  it('lets the section narrow another word, in any order', () => {
    // The section's own line mentions export too, so it follows.
    expect(ids('account export')).toEqual(['export', 'section:account']);
    expect(ids('export account')).toEqual(['export', 'section:account']);
    expect(ids('export volcano')).toEqual([]);
  });

  it('forgives case, accents and a missing ø', () => {
    expect(ids('SPRAK')).toEqual(['language']);
    const lake = [{ id: 'sjo', title: 'Sjøkart', description: '' }];
    expect(searchSettings('web', 'sjokart', { layers: lake }).map((hit) => hit.id)).toEqual([
      'layer:sjo',
    ]);
  });

  it('finds the inside of a compound word, but not from two letters', () => {
    expect(ids('shade')).toEqual(['layer:hillshade']);
    expect(ids('ha')).not.toContain('layer:hillshade');
  });

  it('finds overlays and the user’s own profiles', () => {
    expect(ids('hillshade')).toEqual(['layer:hillshade']);
    expect(ids('trail')).toEqual(['profile:custom-1']);
  });

  it('keeps what only the phone has off the web', () => {
    expect(ids('diagnostics', 'web')).toEqual([]);
    expect(ids('diagnostics')).toContain('nav-diagnostics');
    expect(ids('custom region', 'web')).toEqual([]);
  });

  it('puts a control before the section that only mentions it', () => {
    expect(ids('readouts')).toEqual(['nav-widgets', 'section:navigation']);
  });

  it('sends the account forms to the account block', () => {
    expect(searchSettings('web', 'change password')[0]).toMatchObject({
      section: 'account',
      target: 'account',
    });
  });
});

describe('in Norwegian', () => {
  afterEach(() => vi.resetModules());

  it('finds a setting by its Norwegian names', async () => {
    // The texts are read when the module loads, so the language has to be there first.
    vi.resetModules();
    const { setLanguage } = await import('./i18n/index.js');
    const { NB } = await import('./i18n/nb.js');
    setLanguage('nb', NB);
    const norwegian = await import('./settings-search.js');
    const first = (query: string) => norwegian.searchSettings('android', query)[0]?.id;
    expect(first('mørk modus')).toBe('theme');
    expect(first('språk')).toBe('language');
    expect(first('bompenger')).toBe('tolls');
    expect(first('bobil')).toBe('vehicle-type');
    expect(first('sjøkart')).toBe('offline-charts');
    expect(first('sikkerhetskopi')).toBe('export');
    expect(first('logg inn')).toBe('account');
    expect(first('oppdatering')).toBe('app-updates');
  });
});
