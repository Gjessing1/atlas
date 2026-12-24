/**
 * Searching all of Settings, whichever section a control lives in.
 *
 * What can be found is a list here rather than something read off the screen: only the open
 * section is drawn, so nothing on screen knows about the other seven. Both clients search this
 * list, open the hit's section and scroll to the control that carries its id
 * (`data-setting` on web, `SettingAnchor` on Android). `packages/parity` checks that every id
 * here is on a control in each client that offers it, so **a new setting is added here too**.
 *
 * A control that is only there sometimes (Garmin without an account, the bike route for someone
 * who walks) still has its entry: its section then opens at the top, where the switch that brings
 * it back is.
 */

import { tr } from './i18n/index.js';
import type { LayerMeta } from './layers.js';
import { settingsSectionsFor, type SettingsSectionId } from './settings.js';

export interface SettingsEntry {
  /** Marks the control on the page, and is unique in the list. */
  readonly id: string;
  readonly section: SettingsSectionId;
  /** The control's name on its page, or a plainer one where the page leans on a heading. */
  readonly label: string;
  /** What else people call it, or look for when they need it. Never shown. */
  readonly words?: string;
  /** Set where one client has the control and the other cannot. */
  readonly only?: 'web' | 'android';
  /** Another control's id, for something found inside a larger block. */
  readonly at?: string;
}

/** Every setting, in the order of the sections and of the controls on them. */
export const SETTINGS_ENTRIES: readonly SettingsEntry[] = [
  {
    id: 'theme',
    section: 'appearance',
    label: tr('Theme'),
    words: tr('dark mode, light mode, night, day, colours, colors'),
  },
  {
    id: 'language',
    section: 'appearance',
    label: tr('Language'),
    words: tr('Norwegian, English, norsk, engelsk, språk, translation, voice'),
  },
  {
    id: 'map-colours',
    section: 'appearance',
    label: tr('Map colours'),
    words: tr('map style, colors, land, water, roads, paths, tracks'),
  },
  {
    id: 'label-size',
    section: 'appearance',
    label: tr('Label size'),
    words: tr('text size, font, place names, bigger, larger, smaller'),
  },
  {
    id: 'poi-size',
    section: 'appearance',
    label: tr('Size of points of interest'),
    words: tr('POI, icons, symbols, bigger, larger, smaller'),
  },
  {
    id: 'map-style-reset',
    section: 'appearance',
    label: tr('Reset map style'),
    words: tr('default, original, undo'),
  },

  {
    id: 'poi-layer',
    section: 'layers',
    label: tr('Points of interest'),
    words: tr('POI, places, shops, groceries, food, museums, services'),
  },
  {
    id: 'base-map',
    section: 'layers',
    label: tr('Base map'),
    words: tr('background, roads, land, historic map'),
  },

  {
    id: 'stream-tiles',
    section: 'tiles',
    label: tr('Always stream map tiles'),
    words: tr('online, streaming, mobile data, downloaded'),
    only: 'android',
  },
  {
    id: 'offline-badge',
    section: 'tiles',
    label: tr('Show offline map badge'),
    words: tr('cloud, icon, downloaded'),
    only: 'android',
  },

  {
    id: 'new-profile',
    section: 'profiles',
    label: tr('New profile'),
    words: tr('create, add, own, custom, activity'),
  },
  {
    id: 'reset-profiles',
    section: 'profiles',
    label: tr('Reset all profiles'),
    words: tr('default, original, undo'),
  },

  {
    id: 'public-transport',
    section: 'navigation',
    label: tr('Public transport'),
    words: tr('bus, train, tram, stops, walk, own bike, city bike, access'),
  },
  {
    id: 'walking-pace',
    section: 'navigation',
    label: tr('Walking pace'),
    words: tr('speed, fast, slow, public transport'),
  },
  {
    id: 'transfer-buffer',
    section: 'navigation',
    label: tr('Transfer buffer'),
    words: tr('connection, change, margin, minutes, public transport'),
  },
  {
    id: 'walking-tolerance',
    section: 'navigation',
    label: tr('Walking tolerance'),
    words: tr('less walking, distance, public transport'),
  },
  {
    id: 'maximum-transfers',
    section: 'navigation',
    label: tr('Maximum transfers'),
    words: tr('connections, changes, public transport'),
  },
  {
    id: 'bike-route',
    section: 'navigation',
    label: tr('Bicycle route to stops'),
    words: tr('cycling, quick, safer, flatter, public transport'),
  },
  {
    id: 'vehicle-plate',
    section: 'navigation',
    label: tr('Registration number (Norway)'),
    words: tr('licence plate, license, car, look up, vehicle'),
  },
  {
    id: 'vehicle-type',
    section: 'navigation',
    label: tr('Vehicle type'),
    words: tr(
      'car, height, width, cruising speed, motorhome, camper, caravan, van, truck, low bridge',
    ),
  },
  {
    id: 'tolls',
    section: 'navigation',
    label: tr('Tolls'),
    words: tr('toll class, price, cost, weight, fuel, petrol, diesel, hybrid, electric, hydrogen'),
  },
  {
    id: 'autopass',
    section: 'navigation',
    label: tr('AutoPASS agreement and tag'),
    words: tr('toll, discount'),
  },
  {
    id: 'direction-arrow',
    section: 'navigation',
    label: tr('Direction arrow'),
    words: tr('compass, GPS course, heading, position'),
  },
  {
    id: 'nav-widgets',
    section: 'navigation',
    label: tr('Navigation widgets'),
    words: tr('readouts, speed, arrival, ETA, altitude, distance, guidance'),
  },
  {
    id: 'mini-window',
    section: 'navigation',
    label: tr('Mini window'),
    words: tr('picture-in-picture, PiP, floating, keep guiding when you leave Atlas'),
    only: 'android',
  },
  {
    id: 'nav-diagnostics',
    section: 'navigation',
    label: tr('Record navigation diagnostics'),
    words: tr('log, trips, support, problem, clear logs'),
    only: 'android',
  },
  {
    id: 'diagnostics-upload',
    section: 'navigation',
    label: tr('Upload finished trips automatically'),
    words: tr('log, diagnostics, support, send'),
    only: 'android',
  },

  {
    id: 'draw-region',
    section: 'offline',
    label: tr('Draw custom region'),
    words: tr('download, area, rectangle, offline map'),
    only: 'android',
  },
  {
    id: 'region-auto-update',
    section: 'offline',
    label: tr('Auto-update on Wi-Fi'),
    words: tr('wifi, automatic, download, regions'),
    only: 'android',
  },
  {
    id: 'offline-charts',
    section: 'offline',
    label: tr('Nautical charts'),
    words: tr('sea, boat, download, refresh, delete'),
    only: 'android',
  },
  {
    id: 'offline-imagery',
    section: 'offline',
    label: tr('Satellite imagery'),
    words: tr('aerial, photo, download, delete'),
    only: 'android',
  },
  {
    id: 'offline-regions',
    section: 'offline',
    label: tr('Regions'),
    words: tr('download, offline map, storage, update, delete'),
    only: 'android',
  },

  {
    id: 'account',
    section: 'account',
    label: tr('Account & sync'),
    words: tr('sign in, sign out, log in, log out, register, email, invite code, server'),
  },
  {
    id: 'change-password',
    section: 'account',
    label: tr('Change password'),
    words: tr('account, security'),
    at: 'account',
  },
  {
    id: 'delete-account',
    section: 'account',
    label: tr('Delete account'),
    words: tr('remove, close, erase'),
    at: 'account',
  },
  {
    id: 'garmin',
    section: 'account',
    label: 'Garmin Connect',
    words: tr('watch, courses, activities, import, disconnect'),
  },
  {
    id: 'export',
    section: 'account',
    label: tr('Export all data'),
    words: tr('backup, copy, save, file, download, places, folders, tracks'),
  },

  {
    id: 'app-updates',
    section: 'system',
    label: tr('Check for updates'),
    words: tr('version, upgrade, new, install, restart'),
    only: 'android',
  },
  {
    id: 'data-sources',
    section: 'system',
    label: tr('Data sources'),
    words: tr('status, health, services, down, problem, version'),
  },
  {
    id: 'server',
    section: 'system',
    label: tr('Server'),
    words: tr('address, URL, self-hosted'),
    only: 'android',
  },
];

/** The ids of the rows that come from data: an overlay, and an activity profile. */
export const layerSettingId = (layerId: string): string => `layer:${layerId}`;
export const profileSettingId = (profileId: string): string => `profile:${profileId}`;

export interface SettingsHit {
  /** Unique among the hits. */
  readonly id: string;
  readonly section: SettingsSectionId;
  readonly label: string;
  /** The line under the label: the section it is in, or what a section holds. */
  readonly detail: string;
  /** The control to scroll to; null opens the section at its top. */
  readonly target: string | null;
}

/**
 * Written the way a hurried thumb writes it: no case, no accents, and `o` for `ø`, so `sprak`
 * finds Språk and `sjokart` finds Sjøkart.
 */
const fold = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae');

const wordsOf = (text: string): string[] =>
  fold(text)
    .split(/[\s,.;:/()&+\-–—…"“”'’]+/)
    .filter(Boolean);

/** Below this a match in the middle of a word is chance: `in` is in half the labels. */
const MIN_INNER_MATCH = 3;

interface Candidate extends SettingsHit {
  readonly words?: string;
  /** Running text: a last resort, after everything named for the query. */
  readonly description?: string;
  /** What the query may lean on but not consist of: `account export`. */
  readonly context?: string;
}

/** How good a match is, lowest best, or null for none. Every word of the query must be found. */
function rank(candidate: Candidate, query: readonly string[]): number | null {
  const label = fold(candidate.label);
  const labelWords = wordsOf(candidate.label);
  const words = wordsOf(candidate.words ?? '');
  const context = wordsOf(candidate.context ?? '');
  const description = wordsOf(candidate.description ?? '');
  const starts = (list: readonly string[], word: string) =>
    list.some((item) => item.startsWith(word));
  let total = 0;
  let own = false;
  for (const word of query) {
    const long = word.length >= MIN_INNER_MATCH;
    if (starts(labelWords, word)) own = true;
    else if (long && label.includes(word)) {
      own = true;
      total += 1;
    } else if (starts(context, word)) total += 1;
    else if (starts(words, word)) {
      own = true;
      total += 2;
    } else if (long && starts(description, word)) {
      own = true;
      total += 4;
    } else return null;
  }
  return own ? total : null;
}

/**
 * The settings a query finds, best first and otherwise in page order. A blank query finds nothing.
 *
 * Overlays and profiles are passed in because they are data: the server's catalog, and the
 * profiles this user has, their own included.
 */
export function searchSettings(
  platform: 'web' | 'android',
  query: string,
  data: {
    layers?: readonly Pick<LayerMeta, 'id' | 'title' | 'description'>[];
    profiles?: readonly { readonly id: string; readonly label: string }[];
  } = {},
): SettingsHit[] {
  const asked = wordsOf(query);
  if (asked.length === 0) return [];
  const candidates = settingsSectionsFor(platform).flatMap((section): Candidate[] => {
    const inSection = { section: section.id, detail: section.label, context: section.label };
    return [
      {
        id: `section:${section.id}`,
        section: section.id,
        label: section.label,
        detail: section.hint,
        // What it holds, so a control named for the query comes before the section around it.
        description: section.hint,
        target: null,
      },
      ...SETTINGS_ENTRIES.filter(
        (entry) => entry.section === section.id && (entry.only ?? platform) === platform,
      ).map((entry) => ({
        ...inSection,
        id: entry.id,
        label: entry.label,
        words: entry.words,
        target: entry.at ?? entry.id,
      })),
      ...(section.id === 'layers' ? (data.layers ?? []) : []).map((layer) => ({
        ...inSection,
        id: layerSettingId(layer.id),
        label: layer.title,
        description: layer.description,
        target: layerSettingId(layer.id),
      })),
      ...(section.id === 'profiles' ? (data.profiles ?? []) : []).map((profile) => ({
        ...inSection,
        id: profileSettingId(profile.id),
        label: profile.label,
        target: profileSettingId(profile.id),
      })),
    ];
  });
  return candidates
    .flatMap((candidate) => {
      const score = rank(candidate, asked);
      return score === null ? [] : [{ candidate, score }];
    })
    .sort((a, b) => a.score - b.score)
    .map(({ candidate: { id, section, label, detail, target } }) => ({
      id,
      section,
      label,
      detail,
      target,
    }));
}
