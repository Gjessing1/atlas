import { REVIEW_LAYERS } from '../../../scripts/review-layers.mjs';

const button = (name) => ({ role: 'button', name });
const tab = (name) => ({ role: 'tab', name });
const click = (selector, first = false) => ({ selector, first });
const settings = [button('Settings')];
const collections = [button('Collections')];
const library = [...collections, { library: true }];
const point = [{ mapPoint: true }];
const pin = [click('.place-marker')];
const pinView = '14/59.914/10.752&pin=59.919/10.764';
const explore = [button('Explore nearby places')];
const exploreResult = '.explore-results li button';
const layerMenu = click('.layer-switch-toggle');
const profileMenu = click('.profile-switch-trigger');
const profile = (name) => [profileMenu, { role: 'radio', name }];
const layerCatalog = [...settings, tab('Map layers')];
const enableLayer = (title) => ({ enableLayer: title });
const layerLabel = (title) => `.layer-switch-label:text-is("${title}")`;
const libraryItem = (title) => `.item-title:text-is("${title}")`;
// Short viewports can clip the search button above the map. Its keyboard
// interaction still reaches the filtered list, and the unfiltered capture
// preserves the layout as shown by the app.
const searchLayers = { ...button('Search layers'), key: 'Enter' };
const lakeOpacity = '.layers-active input[aria-label="Lake depth opacity"]';
const layerSearch = [layerMenu, searchLayers, { fill: 'Search available layers', value: 'lake' }];
const route = [...pin, button('Directions')];
const preview = [...route, button('Start navigation')];
export const TOUR = [
  {
    area: 'Map',
    screens: [
      { name: 'home', title: 'Map and primary controls', steps: [] },
      { name: 'place', title: 'Picked place card', steps: point, expect: '.place-card' },
      {
        name: 'pin-details',
        title: 'Dropped pin and map information',
        view: pinView,
        steps: pin,
        expect: '.place-card-facts',
      },
      {
        name: 'pin-share',
        title: 'Pin sharing options',
        view: pinView,
        steps: [...pin, button('Share')],
        expect: '.place-card-share',
      },
    ],
  },
  {
    area: 'Search',
    screens: [
      {
        name: 'search',
        title: 'Search field',
        steps: [{ focus: 'Search places' }],
        expect: '.searchbox',
      },
    ],
  },
  {
    area: 'Collections',
    screens: [
      ...['Places', 'Routes', 'Activities'].map((name) => ({
        name: name.toLowerCase(),
        title: name,
        steps: [...collections, tab(name)],
        expect: '.sidebar [role="tab"][aria-selected="true"]',
      })),
      ...[
        ['Places', '.sidebar .folder-name-text:text-is("Oslo outings")'],
        ['Routes', libraryItem('Akerselva riverside walk')],
        ['Activities', libraryItem('Saturday riverside run')],
      ].map(([name, expect]) => ({
        name: `${name.toLowerCase()}-populated`,
        title: `${name} with a sample library`,
        steps: [...library, tab(name)],
        expect,
        note: 'Synthetic review library.',
      })),
      {
        name: 'folder',
        title: 'Places inside a folder',
        steps: [...library, button('Oslo outings')],
        expect: libraryItem('Opera House steps'),
        note: 'Synthetic review library.',
      },
      {
        name: 'saved-pin',
        title: 'Saved pin and place details',
        steps: [
          ...library,
          button('Oslo outings'),
          click(`.item-name:has(${libraryItem('Opera House steps')})`),
        ],
        expect: '.place-card-facts',
        note: 'Synthetic review library.',
        waitForMap: true,
      },
      ...[
        [
          'route-details',
          'Routes',
          'Akerselva riverside walk',
          'Saved route and elevation profile',
        ],
        [
          'activity-details',
          'Activities',
          'Saturday riverside run',
          'Recorded activity and elevation profile',
        ],
      ].map(([name, view, item, title]) => ({
        name,
        title,
        steps: [...library, tab(view), button(item)],
        expect: '.elevation-chart',
        note: 'Synthetic review library.',
        waitForMap: true,
      })),
    ],
  },
  {
    area: 'Explore',
    screens: [
      {
        name: 'categories',
        title: 'Nearby categories and results',
        steps: explore,
        expect: '.explore-panel',
      },
      {
        name: 'more',
        title: 'All Explore categories',
        steps: [...explore, button('More…')],
        expect: '.explore-panel',
      },
      {
        name: 'results',
        title: 'Nearby coffee results and map markers',
        view: '14/59.916/10.754',
        steps: [...explore, tab('Coffee'), { wait: exploreResult, first: true }],
        expect: '.explore-results',
        waitForMap: true,
      },
      {
        name: 'result-place',
        title: 'Place information from an Explore result',
        view: '14/59.916/10.754',
        steps: [...explore, tab('Coffee'), click(exploreResult, true)],
        expect: '.place-card',
        waitForMap: true,
      },
    ],
  },
  {
    area: 'Planner',
    screens: [
      {
        name: 'destination',
        title: 'Plan to a picked point',
        steps: [...point, button('Directions')],
        expect: '.route-panel',
        note: 'One destination with no GPS start. No navigation is started.',
      },
      {
        name: 'calculated',
        title: 'Calculated route with distance and duration',
        view: pinView,
        gps: true,
        steps: route,
        expect: '.route-stats',
        waitForMap: true,
      },
    ],
  },
  {
    area: 'Navigation',
    screens: [
      {
        name: 'route-choices',
        title: 'Navigation route choices',
        view: pinView,
        gps: true,
        steps: preview,
        expect: '.nav-preview-choices',
        waitForMap: true,
        note: 'Uses a fixed browser location and live routing.',
      },
      {
        name: 'guidance',
        title: 'Active turn-by-turn guidance',
        view: pinView,
        gps: true,
        steps: [...preview, button('Start')],
        expect: '.nav-banner',
        waitForMap: true,
        note: 'Uses a fixed browser location and live routing.',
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
        expect: '.layers-section',
      },
      {
        name: 'quick-switcher',
        title: 'Map layer quick switcher',
        steps: [layerMenu],
        expect: '.layer-switch-menu',
      },
      {
        name: 'quick-search',
        title: 'Searching the layer quick switcher',
        steps: layerSearch,
        expect: layerLabel('Lake depth'),
      },
      {
        name: 'quick-active',
        title: 'Active layer in the quick switcher',
        view: '13/59.971/10.728',
        steps: [...layerSearch, enableLayer('Lake depth')],
        expect: `.layer-switch-active ${layerLabel('Lake depth')}`,
        waitForMap: true,
      },
      {
        name: 'layer-controls',
        title: 'Layer opacity, description and source',
        steps: [
          ...layerSearch,
          enableLayer('Lake depth'),
          layerMenu,
          ...layerCatalog,
          { scroll: lakeOpacity },
        ],
        expect: lakeOpacity,
        waitForMap: true,
      },
      ...REVIEW_LAYERS.map((layer) => ({
        name: layer.id,
        title: `${layer.title} on the map`,
        view: layer.view,
        steps: [
          ...(layer.profile ? profile(layer.profile) : []),
          layerMenu,
          searchLayers,
          { fill: 'Search available layers', value: layer.title },
          enableLayer(layer.title),
          { wait: `.layer-switch-active ${layerLabel(layer.title)}` },
          layerMenu,
        ],
        expect:
          layer.id === 'weather-temperature'
            ? '[aria-label="Temperature timeline"]'
            : '.layer-switch-toggle',
        waitForMap: true,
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
        expect: '.profile-switch-menu',
      },
      ...[
        ['Cycle', '13/59.919/10.752'],
        ['Ski', '12/60.018/10.67'],
        ['Fish & Hunt', '12/59.99/10.68'],
      ].map(([name, view]) => ({
        name: name === 'Fish & Hunt' ? 'fish-hunt' : name.toLowerCase(),
        title: `${name} map profile`,
        view,
        steps: profile(name),
        expect: `.profile-switch-trigger[aria-label="Map profile: ${name}"]`,
        waitForMap: true,
      })),
    ],
  },
  {
    area: 'Settings',
    screens: [
      ...['Appearance', 'Activity profiles', 'Navigation', 'Account & data', 'System'].map(
        (name) => ({
          name: name.split(' ')[0].toLowerCase(),
          title: `${name} settings`,
          steps: [...settings, tab(name)],
          expect: '.settings-panel',
        }),
      ),
    ],
  },
];
