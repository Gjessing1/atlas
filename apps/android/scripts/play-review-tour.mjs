// Independent screen recipes: each starts from a cold launch, with existing app data retained.
import { REVIEW_LAYERS } from '../../../scripts/review-layers.mjs';

const tap = (id) => ({ tap: id });
const menu = (id) => [tap('open-menu'), tap(id)];
const collections = [...menu('open-favorites'), tap('favorites-sheet-handle')];
const settings = menu('open-settings');
const point = [{ mapPoint: true }];
const pin = [{ openPoint: '14/59.919/10.764' }];
const explore = menu('open-explore');
const coffee = [{ setView: '14/59.916/10.754' }, ...explore, tap('explore-coffee')];
const layerMenu = tap('layer-quick-toggle');
const layerCatalog = menu('open-layers');
const profileMenu = tap('map-profile-toggle');
const layerProfile = { Hike: 'hike', Curiosities: 'curiosities', Drive: 'drive' };
const route = [...pin, tap('destination-navigate')];
const preview = [{ gps: true }, ...route, { stopNavigationAfter: true }, tap('route-navigate')];
export const TOUR = [
  {
    area: 'Map',
    screens: [
      { name: 'home', title: 'Map and primary controls', steps: [] },
      {
        name: 'menu',
        title: 'Main menu',
        steps: [{ tap: 'open-menu' }],
        expect: 'main-menu-sheet',
      },
      { name: 'place', title: 'Picked place card', steps: point, expect: 'destination-sheet' },
      {
        name: 'pin-details',
        title: 'Dropped pin and map information',
        steps: [...pin, tap('destination-sheet-handle')],
        expect: 'destination-facts',
      },
      {
        name: 'pin-share',
        title: 'Pin sharing options',
        steps: [...pin, tap('destination-share')],
        expect: 'share-backdrop',
      },
    ],
  },
  {
    area: 'Search',
    screens: [
      {
        name: 'search',
        title: 'Search and recent places with keyboard',
        steps: [{ tap: 'search-open' }],
        expect: 'search-input',
      },
    ],
  },
  {
    area: 'Collections',
    screens: [
      {
        name: 'places',
        title: 'Places and folders',
        steps: [...collections, { tap: 'collections-view-folders' }],
        expect: 'collections-scroll',
      },
      {
        name: 'routes',
        title: 'Routes and courses',
        steps: [...collections, { tap: 'collections-view-courses' }],
        expect: 'collections-scroll',
      },
      {
        name: 'activities',
        title: 'Activities',
        steps: [...collections, { tap: 'collections-view-activities' }],
        expect: 'collections-scroll',
      },
      {
        name: 'folder',
        title: 'Places inside a folder',
        steps: [
          ...collections,
          tap('collections-view-folders'),
          { pickFirst: 'folder-open-', preferred: 'folder-open-review-outings' },
        ],
        expect: 'collections-folder-title',
      },
      {
        name: 'saved-pin',
        title: 'Saved pin and place details',
        steps: [
          ...collections,
          tap('collections-view-folders'),
          { pickFirst: 'quick-place-', preferred: 'favorite-review-park' },
        ],
        expect: 'destination-edit',
      },
      {
        name: 'route-details',
        title: 'Saved route and elevation profile',
        steps: [
          ...collections,
          tap('collections-view-courses'),
          {
            pickFirst: 'track-',
            excludePrefix: 'track-visible-',
            preferred: 'track-review-river-route',
          },
        ],
        expect: 'track-profile-distance',
      },
      {
        name: 'activity-details',
        title: 'Recorded activity and elevation profile',
        steps: [
          ...collections,
          tap('collections-view-activities'),
          {
            pickFirst: 'track-',
            excludePrefix: 'track-visible-',
            preferred: 'track-review-river-activity',
          },
        ],
        expect: 'track-profile-distance',
      },
    ],
  },
  {
    area: 'Explore',
    screens: [
      {
        name: 'categories',
        title: 'Nearby categories',
        steps: explore,
        expect: 'explore-more',
      },
      {
        name: 'more',
        title: 'All Explore categories',
        steps: [...explore, tap('explore-more')],
        expect: 'explore-reset-shortcuts',
      },
      {
        name: 'results',
        title: 'Nearby coffee results and map markers',
        steps: coffee,
        expect: 'explore-result-0',
      },
      {
        name: 'result-place',
        title: 'Place information from an Explore result',
        steps: [...coffee, tap('explore-result-0')],
        expect: 'destination-sheet',
      },
    ],
  },
  {
    area: 'Planner',
    screens: [
      {
        name: 'destination',
        title: 'Plan to a picked point',
        steps: [...point, { tap: 'destination-navigate' }],
        expect: 'route-sheet',
        note: 'The start may be empty when the emulator has no GPS fix. No navigation is started.',
      },
      {
        name: 'calculated',
        title: 'Calculated route with distance and duration',
        steps: [...route, { addRouteStart: true }, { waitText: ' · ETA ' }],
        expect: 'route-navigate',
      },
    ],
  },
  {
    area: 'Navigation',
    screens: [
      {
        name: 'route-choices',
        title: 'Navigation route choices',
        steps: preview,
        expect: 'route-choice-0',
        note: 'Uses the emulator location and live routing.',
      },
      {
        name: 'guidance',
        title: 'Active turn-by-turn guidance',
        steps: [...preview, tap('preview-go')],
        expect: 'stop-nav',
        note: 'Uses the emulator location and live routing.',
      },
    ],
  },
  {
    area: 'Layers',
    screens: [
      {
        name: 'catalog',
        title: 'Map layer catalog',
        steps: layerCatalog,
        expect: 'layers-sheet',
      },
      {
        name: 'quick-switcher',
        title: 'Map layer quick switcher',
        steps: [layerMenu],
        expect: 'layer-quick-search-toggle',
      },
      {
        name: 'quick-search',
        title: 'Searching the layer quick switcher',
        steps: [layerMenu, tap('layer-quick-search-toggle')],
        expect: 'layer-quick-search',
      },
      {
        name: 'quick-active',
        title: 'Active layer in the quick switcher',
        steps: [{ profile: 'explore' }, { enableLayer: 'lake-depth', showActive: true }],
        expect: 'layer-quick-active-lake-depth',
      },
      {
        name: 'layer-controls',
        title: 'Layer opacity, description and source',
        steps: [{ profile: 'explore' }, { enableLayer: 'lake-depth' }, ...layerCatalog],
        expect: 'layer-toggle-lake-depth',
      },
      ...REVIEW_LAYERS.map((layer) => ({
        name: layer.id,
        title: `${layer.title} on the map`,
        steps: [
          { profile: layer.profile ? layerProfile[layer.profile] : 'explore' },
          { setView: layer.view },
          { enableLayer: layer.id },
        ],
        expect: 'layer-quick-toggle',
      })),
    ],
  },
  {
    area: 'Profiles',
    screens: [
      {
        name: 'switcher',
        title: 'Map activity profile switcher',
        steps: [profileMenu],
        expect: 'map-profile-explore',
      },
      ...[
        ['cycle', 'bike', 'Cycle', '13/59.919/10.752'],
        ['ski', 'ski', 'Ski', '12/60.018/10.67'],
        ['fish-hunt', 'fishhunt', 'Fish & Hunt', '12/59.99/10.68'],
      ].map(([name, profile, label, view]) => ({
        name,
        title: `${label} map profile`,
        steps: [{ profile }, { setView: view }],
        expect: 'map-profile-toggle',
      })),
    ],
  },
  {
    area: 'Settings',
    screens: [
      { name: 'menu', title: 'Settings sections', steps: settings, expect: 'settings-close' },
      ...['appearance', 'profiles', 'navigation', 'offline', 'account', 'system'].map(
        (section) => ({
          name: section,
          title: `${section[0].toUpperCase()}${section.slice(1)} settings`,
          steps: [
            ...settings,
            { tap: 'settings-sheet-handle' },
            { scrollTo: `settings-open-${section}`, within: 'settings-sheet' },
          ],
          expect: 'settings-back',
        }),
      ),
    ],
  },
];
