import {
  trData,
  groupLayerCatalog,
  layerSettingId,
  MODELLED_LAYER_LABEL,
  mapProfile,
  NAUTICAL_CHART_ID,
  optionChoiceSections,
  searchLayerGroups,
  SHALLOW_WATER_ID,
  type LayerMeta,
  type LayerOption,
  tr,
} from '@atlas/core';
import { POTENTIAL_TARGET_KEY, potentialFrom, potentialSeason } from '@atlas/app-hooks';
import { useState } from 'react';
import { ChartSwitchRows } from './ChartSwitches.js';
import { DepthLayerDetails } from '../depth/DepthControls.js';
import { PotentialSettings } from '../potential/PotentialSettings.js';
import type { LayerCatalog } from './useLayerCatalog.js';

/**
 * A layer's variant picker (`LayerMeta.options`) — which species a wildlife
 * layer draws today, and the target a derived surface is tuned for next.
 *
 * The caption under the row is the point, not decoration: a surface or a
 * filtered layer is meaningless without knowing what it is tuned for, so the
 * picker is the one place that can teach it.
 */
function LayerOptionChips({
  layers,
  meta,
  option,
}: {
  layers: LayerCatalog;
  meta: LayerMeta;
  option: LayerOption;
}) {
  const selected = layers.optionsFor(meta)[option.key];
  const caption = option.choices.find((choice) => choice.value === selected)?.caption;
  // One chip row per heading: thirty targets in one wrapped row read as a wall.
  return (
    <div className="layer-options">
      {optionChoiceSections(option.choices).map((section) => (
        <div
          key={section.group ?? ''}
          className="layer-options-row"
          role="group"
          aria-label={`${meta.title} ${option.label}${section.group ? `: ${section.group}` : ''}`}
        >
          {section.group && <span className="layer-options-group">{section.group}</span>}
          {section.choices.map((choice) => (
            <button
              key={choice.value}
              type="button"
              className={choice.value === selected ? 'layer-chip layer-chip-on' : 'layer-chip'}
              aria-pressed={choice.value === selected}
              onClick={() => layers.setOption(meta, option.key, choice.value)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      ))}
      {caption && <div className="layer-desc">{caption}</div>}
    </div>
  );
}

interface LayersPanelProps {
  layers: LayerCatalog;
  /** Current map zoom (rounded is fine) — drives the live "zoom in" hints. */
  mapZoom: number;
}

/**
 * The map-layers section of the Sidebar: the curated overlay catalog grouped
 * by theme, with visibility, opacity, a source link and honest coverage/zoom
 * notes ("blank ≠ broken"). Groups are always expanded — a short curated list
 * beats collapsible trees.
 */
export function LayersPanel({ layers, mapZoom }: LayersPanelProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  if (layers.catalog.length === 0) return null;

  const groups = groupLayerCatalog(layers.catalog, layers.profileId);
  const searching = query.trim().length > 0;
  const visibleGroups = searchLayerGroups(groups, query);
  const activeLayers = layers.catalog.filter((meta) => layers.isOn(meta.id));
  const visibleIds = new Set(visibleGroups.flatMap((group) => group.layers.map((meta) => meta.id)));
  const visibleActiveLayers = searching
    ? activeLayers.filter((meta) => visibleIds.has(meta.id))
    : activeLayers;
  const availableGroups = visibleGroups
    .map((group) => ({
      ...group,
      layers: group.layers.filter((meta) => !layers.isOn(meta.id)),
    }))
    .filter((group) => group.layers.length > 0);
  const note = mapProfile(layers.profileId).note;

  const layerRow = (meta: LayerMeta, key: string) => {
    const on = layers.isOn(meta.id);
    const opacity = layers.opacityFor(meta.id);
    return (
      <div key={key} className="layer-row" data-setting={layerSettingId(meta.id)}>
        <label className="layer-toggle">
          <span className="layer-name">
            {meta.title}
            {meta.derived && <span className="layer-switch-variant">{MODELLED_LAYER_LABEL}</span>}
          </span>
          <input type="checkbox" checked={on} onChange={() => layers.toggle(meta.id)} />
          <span className="layer-toggle-control" aria-hidden="true" />
        </label>
        {on && !meta.derived && (
          <input
            type="range"
            className="layer-opacity"
            min={10}
            max={100}
            value={Math.round(opacity * 100)}
            onChange={(e) => layers.setOpacity(meta.id, Number(e.target.value) / 100)}
            aria-label={tr('{title} opacity', { title: meta.title })}
            title={tr('Opacity')}
          />
        )}
        <div className="layer-desc">
          {meta.description}{' '}
          {meta.metadataUrl && (
            <a href={meta.metadataUrl} target="_blank" rel="noreferrer">
              {tr('source')}
            </a>
          )}
        </div>
        {on && meta.derived && (
          <div className="layer-potential">
            <PotentialSettings
              meta={meta}
              target={layers.optionsFor(meta)[POTENTIAL_TARGET_KEY] ?? ''}
              onTarget={(value) => layers.setOption(meta, POTENTIAL_TARGET_KEY, value)}
              season={potentialSeason(meta, layers)}
              from={potentialFrom(meta, layers)}
              opacity={opacity}
              onOpacity={(value) => layers.setOpacity(meta.id, value)}
            />
          </div>
        )}
        {on &&
          !meta.derived &&
          meta.options?.map((option) => (
            <LayerOptionChips key={option.key} layers={layers} meta={meta} option={option} />
          ))}
        {on && meta.id === NAUTICAL_CHART_ID && <ChartSwitchRows layers={layers} />}
        {on && meta.id === SHALLOW_WATER_ID && (
          <DepthLayerDetails depth={layers.depth} meta={meta} />
        )}
        {on && meta.minzoom !== undefined && mapZoom < meta.minzoom && (
          <div className="layer-hint">
            {tr('Zoom in to z{minzoom}+ to see this layer.', { minzoom: meta.minzoom })}
          </div>
        )}
        {/* The chart's note is Atlas's own words, so it goes with that switch. */}
        {on &&
          meta.coverageNote &&
          (meta.id !== NAUTICAL_CHART_ID || layers.chart?.explanations !== false) && (
            <div className="layer-hint">{meta.coverageNote}</div>
          )}
      </div>
    );
  };

  return (
    <section className="layers-section" aria-label={tr('Map layers')}>
      <div className="layers-title-row">
        <div className="layers-title">{tr('Map layers')}</div>
        <button
          type="button"
          className="layer-search-toggle"
          aria-label={tr('Search layers')}
          aria-expanded={searchOpen}
          onClick={() => {
            setSearchOpen((value) => !value);
            if (searchOpen) setQuery('');
          }}
        >
          ⌕
        </button>
      </div>
      {searchOpen && (
        <input
          className="layer-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder={tr('Search layers')}
          aria-label={tr('Search available layers')}
          autoFocus
        />
      )}
      {note && <p className="layers-profile-note">{note}</p>}
      <div className="layer-row" data-setting="poi-layer">
        <label className="layer-toggle">
          <span className="layer-name">{tr('Points of interest')}</span>
          <input
            type="checkbox"
            checked={layers.poiOn}
            onChange={() => layers.setPoiOn(!layers.poiOn)}
          />
          <span className="layer-toggle-control" aria-hidden="true" />
        </label>
        <div className="layer-desc">
          {tr(
            'Show OSM places, then filter them from the map with pills for groceries, shops, museums, food, services and outdoor destinations — this profile only.',
          )}
        </div>
      </div>
      {/* The map the overlays are drawn on, above the overlays themselves.
          Switching it off is the honest way to read a raster with holes in it —
          a 1826 amtskart sheet, a bathymetry survey's edge — because today's
          coloured land fills those holes and reads as part of the old map. */}
      <div className="layer-row" data-setting="base-map">
        <label className="layer-toggle">
          <span className="layer-name">{tr('Base map')}</span>
          <input
            type="checkbox"
            checked={layers.basemapOn}
            onChange={() => layers.setBasemapOn(!layers.basemapOn)}
          />
          <span className="layer-toggle-control" aria-hidden="true" />
        </label>
        <div className="layer-desc">
          {tr(
            'Roads, land and place names under the overlays. Turn it off to read a historic map or any overlay with gaps on its own — this profile only.',
          )}
        </div>
      </div>
      {visibleActiveLayers.length > 0 && (
        <div className="layers-active">
          <div className="layers-group">{tr('Active')}</div>
          {visibleActiveLayers.map((meta) => layerRow(meta, `active-${meta.id}`))}
        </div>
      )}
      {availableGroups.map((group) => (
        <div key={group.name}>
          <div className="layers-group">{trData(group.name)}</div>
          {group.layers.map((meta) => layerRow(meta, meta.id))}
        </div>
      ))}
    </section>
  );
}
