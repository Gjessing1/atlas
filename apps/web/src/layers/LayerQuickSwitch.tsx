import {
  trData,
  groupLayerCatalog,
  MODELLED_LAYER_LABEL,
  NAUTICAL_CHART_ID,
  searchLayerGroups,
  SHALLOW_WATER_ID,
  type LayerGroup,
  type LayerMeta,
  tr,
  SEASON_AUTOMATIC,
  SEASON_OPTION,
} from '@atlas/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronIcon, CloseIcon, LayerGroupIcon, LayersIcon, SearchIcon } from '../icons.js';
import { DepthQuickDetails } from '../depth/DepthControls.js';
import { ChartQuickSwitches } from './ChartSwitches.js';
import type { LayerCatalog } from './useLayerCatalog.js';
import { useDismiss } from '../useDismiss.js';

interface LayerQuickSwitchProps {
  layers: LayerCatalog;
  /** Current map zoom — flags layers that won't draw yet at this zoom. */
  mapZoom: number;
  /** On phones the weather dock lifts the control grid. */
  dockOn: boolean;
}

/** The chosen variant of a layer that has one ("Severe · Plants"). */
function variantLabel(layers: LayerCatalog, meta: LayerMeta): string | null {
  if (!meta.options?.length) return null;
  const chosen = layers.optionsFor(meta);
  const labels = meta.options
    .filter((option) => option.key !== SEASON_OPTION || chosen[option.key] !== SEASON_AUTOMATIC)
    .map((option) => option.choices.find((choice) => choice.value === chosen[option.key])?.label)
    .filter((label): label is string => Boolean(label));
  return labels.length > 0 ? labels.join(' · ') : null;
}

/** One switchable row: title, the variant it is set to, a zoom hint, the switch. */
function LayerRow({
  layers,
  meta,
  mapZoom,
}: {
  layers: LayerCatalog;
  meta: LayerMeta;
  mapZoom: number;
}) {
  const on = layers.isOn(meta.id);
  // "Blank ≠ broken": say so before the user turns it on and sees nothing.
  const tooLowZoom = meta.minzoom !== undefined && mapZoom < meta.minzoom;
  const variant = on ? variantLabel(layers, meta) : null;
  const row = (
    <button
      type="button"
      className={`layer-switch-item${on ? ' layer-switch-item-on' : ''}`}
      role="switch"
      aria-checked={on}
      aria-label={meta.derived ? `${meta.title}, ${MODELLED_LAYER_LABEL}` : meta.title}
      onClick={() => layers.toggle(meta.id)}
    >
      <span className="layer-switch-label">
        {meta.title}
        {meta.derived && <span className="layer-switch-variant">{MODELLED_LAYER_LABEL}</span>}
        {variant && <span className="layer-switch-variant">{variant}</span>}
      </span>
      {on && tooLowZoom && (
        <span
          className="layer-switch-hint"
          title={tr('Zoom in to z{minzoom}+', { minzoom: meta.minzoom })}
        >
          z{meta.minzoom}+
        </span>
      )}
      <span
        className={`layer-switch-control${on ? ' layer-switch-control-on' : ''}`}
        aria-hidden="true"
      />
    </button>
  );
  if (on && meta.id === SHALLOW_WATER_ID) {
    return (
      <>
        {row}
        <DepthQuickDetails depth={layers.depth} meta={meta} />
      </>
    );
  }
  if (!on || meta.id !== NAUTICAL_CHART_ID) return row;
  return (
    <>
      {row}
      <ChartQuickSwitches layers={layers} />
    </>
  );
}

/**
 * Map-corner overlay switcher: one tap to turn a layer on or off without
 * opening the Collections sidebar. Deliberately a *switcher*, not a second
 * panel — opacity, descriptions, source links and the variant chips stay in
 * LayersPanel. Shares the same catalog state, so the two never disagree.
 *
 * Three levels, the same on Android (MapActivityControls):
 *
 * - **Active layers** first, with how many are on — what the map is showing
 *   is the question the switcher is opened for most often.
 * - **All layers** as one row per category (the `groupLayerCatalog` headings,
 *   the profile's own first), each opening its layers. A flat list of every
 *   switch reached thirty rows in Curiosities and had to scroll to find
 *   anything; categories keep the first screen short and the same every time.
 * - **Search** across the profile's whole catalog, always in view, for when
 *   you know the name and not the category.
 *
 * Points of interest and the base map sit at the foot below a rule: not
 * overlays, but the map they are drawn on — switching the base map off is what
 * makes a scanned 1826 sheet or any raster with holes readable.
 */
export function LayerQuickSwitch({ layers, mapZoom, dockOn }: LayerQuickSwitchProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
    setQuery('');
    setCategory(null);
  };
  useDismiss(open, rootRef, close);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const toggle = toggleRef.current;
    if (!open || !root || !toggle) return;
    const grid = root.closest('.map-control-grid');
    const measure = () => {
      const { top } = toggle.getBoundingClientRect();
      root.style.setProperty('--layer-trigger-top', `${top}px`);
      root.style.setProperty('--layer-menu-above', `${top - 20}px`);
      root.style.setProperty('--layer-menu-below', `${window.innerHeight - top - 12}px`);
    };
    const observer = new ResizeObserver(measure);
    if (grid) observer.observe(grid);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [open, dockOn]);

  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [query, category]);

  const groups = useMemo(
    () => groupLayerCatalog(layers.catalog, layers.profileId),
    [layers.catalog, layers.profileId],
  );
  // A profile switch can take the open category's heading away.
  useEffect(() => {
    if (category && !groups.some((group) => group.name === category)) setCategory(null);
  }, [category, groups]);

  if (layers.catalog.length === 0) return null;

  const searching = query.trim().length > 0;
  const results = searching ? searchLayerGroups(groups, query) : [];
  const activeLayers = layers.catalog.filter((meta) => layers.isOn(meta.id));
  const openGroup: LayerGroup | undefined = groups.find((group) => group.name === category);
  const activeCount = activeLayers.length + (layers.poiOn ? 1 : 0);

  return (
    <div className="layer-switch" ref={rootRef}>
      {open && (
        <div className="layer-switch-menu map-popover" role="group" aria-label={tr('Map layers')}>
          <div className="layer-switch-menu-head">
            <strong>{tr('Layers')}</strong>
            <button
              type="button"
              className="layer-switch-close"
              aria-label={tr('Close layers')}
              onClick={() => {
                close();
                toggleRef.current?.focus();
              }}
            >
              <CloseIcon size={18} />
            </button>
          </div>
          <label className="layer-search-field">
            <SearchIcon size={16} />
            <input
              className="layer-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder={tr('Search layers…')}
              aria-label={tr('Search layers')}
            />
          </label>

          <div className="layer-switch-menu-body" ref={listRef}>
            {searching ? (
              <>
                {results.map((group) => (
                  <div key={group.name} className="layer-switch-group">
                    <div className="layer-switch-heading">{trData(group.name)}</div>
                    {group.layers.map((meta) => (
                      <LayerRow key={meta.id} layers={layers} meta={meta} mapZoom={mapZoom} />
                    ))}
                  </div>
                ))}
                {results.length === 0 && (
                  <p className="layer-switch-empty">{tr('No layers match.')}</p>
                )}
              </>
            ) : openGroup ? (
              <div className="layer-switch-group layer-switch-category-open">
                <button
                  type="button"
                  className="layer-switch-back"
                  onClick={() => setCategory(null)}
                  aria-label={tr('Back to all layers from {name}', { name: openGroup.name })}
                >
                  <ChevronIcon className="layer-switch-back-chevron" size={16} />
                  <LayerGroupIcon group={openGroup.name} size={18} />
                  <span>{openGroup.name}</span>
                </button>
                {openGroup.layers.map((meta) => (
                  <LayerRow key={meta.id} layers={layers} meta={meta} mapZoom={mapZoom} />
                ))}
              </div>
            ) : (
              <>
                <div className="layer-switch-group layer-switch-active">
                  <div className="layer-switch-heading layer-switch-heading-row">
                    <span>{tr('Active layers')}</span>
                    <span className="layer-switch-heading-count">
                      {activeLayers.length > 0
                        ? tr('{count} enabled', { count: activeLayers.length })
                        : tr('None')}
                    </span>
                  </div>
                  {activeLayers.map((meta) => (
                    <LayerRow
                      key={`active-${meta.id}`}
                      layers={layers}
                      meta={meta}
                      mapZoom={mapZoom}
                    />
                  ))}
                </div>
                <div className="layer-switch-group layer-switch-categories">
                  <div className="layer-switch-heading">{tr('All layers')}</div>
                  {groups.map((group) => {
                    const on = group.layers.filter((meta) => layers.isOn(meta.id)).length;
                    return (
                      <button
                        key={group.name}
                        type="button"
                        className="layer-switch-item layer-switch-category"
                        onClick={() => setCategory(group.name)}
                        aria-label={
                          on > 0
                            ? tr('{name}, {on} on', { name: trData(group.name), on })
                            : trData(group.name)
                        }
                      >
                        <LayerGroupIcon group={group.name} size={18} />
                        <span className="layer-switch-label">{trData(group.name)}</span>
                        {on > 0 && <span className="layer-switch-category-count">{on}</span>}
                        <ChevronIcon className="layer-switch-category-chevron" size={16} />
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <div className="layer-switch-group layer-switch-base">
              <button
                type="button"
                className={`layer-switch-item${layers.poiOn ? ' layer-switch-item-on' : ''}`}
                role="switch"
                aria-checked={layers.poiOn}
                onClick={() => layers.setPoiOn(!layers.poiOn)}
                title={tr('Show points of interest and category filters')}
              >
                <LayerGroupIcon group={tr('points of interest')} size={18} />
                <span className="layer-switch-label">{tr('Points of interest')}</span>
                <span
                  className={`layer-switch-control${layers.poiOn ? ' layer-switch-control-on' : ''}`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                className={`layer-switch-item${layers.basemapOn ? ' layer-switch-item-on' : ''}`}
                role="switch"
                aria-checked={layers.basemapOn}
                onClick={() => layers.setBasemapOn(!layers.basemapOn)}
                title={tr('Draw the ordinary map under the overlays')}
              >
                <LayerGroupIcon group={tr('base map')} size={18} />
                <span className="layer-switch-label">{tr('Base map')}</span>
                <span
                  className={`layer-switch-control${layers.basemapOn ? ' layer-switch-control-on' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </div>
      )}
      <button
        ref={toggleRef}
        type="button"
        className={`layer-switch-toggle map-control has-tip${activeCount > 0 ? ' layer-switch-toggle-on' : ''}${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-label={
          activeCount > 0 ? tr('Map layers ({activeCount} on)', { activeCount }) : tr('Map layers')
        }
        data-tip={tr('Map layers')}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <LayersIcon size={18} />
        {activeCount > 0 && <span className="layer-switch-count">{activeCount}</span>}
      </button>
    </div>
  );
}
