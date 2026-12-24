import {
  useLayerFilters,
  type MapProfileController,
  type MapProfilePreferencesController,
  type MeasureController,
  type PotentialTargetSwitch as PotentialTargets,
} from '@atlas/app-hooks';
import { MAP_3D_PITCH_DEG, tr } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useState } from 'react';

import {
  BoatIcon,
  CrosshairIcon,
  DirectionsIcon,
  NavArrowIcon,
  NorthIcon,
  RulerIcon,
} from '../icons.js';
import { LayerFilterSwitch } from '../layers/LayerFilterSwitch.js';
import { LayerQuickSwitch } from '../layers/LayerQuickSwitch.js';
import { MapProfileSwitch } from '../layers/MapProfileSwitch.js';
import { TerrainControl } from '../layers/TerrainControl.js';
import type { LayerCatalog } from '../layers/useLayerCatalog.js';
import { PotentialTargetSwitch } from '../potential/PotentialTargetSwitch.js';

/** Turns the reset-north needle with the map. */
function useMapBearing(map: maplibregl.Map | null): number {
  const [bearing, setBearing] = useState(() => map?.getBearing() ?? 0);
  useEffect(() => {
    if (!map) return;
    const onRotate = () => setBearing(map.getBearing());
    onRotate();
    map.on('rotate', onRotate);
    return () => {
      map.off('rotate', onRotate);
    };
  }, [map]);
  return bearing;
}

/**
 * The bottom-right controls, in three clusters by what they are for. Top: the two primary
 * modes — which activity the map is set up for and what it draws. Middle: the secondary tools
 * (3D view, measuring). Bottom, nearest the corner a pointer rests in: the navigation
 * utilities — zoom, orientation and position. One column owns them all so catalog- or
 * profile-dependent rows above (quarry, filters) push the stack up instead of overlapping it.
 */
export function MapControls({
  map,
  layers,
  mapZoom,
  dockOn,
  targets,
  profiles,
  profilePreferences,
  onPickProfile,
  onCustomizeProfiles,
  terrain3d,
  onToggleTerrain,
  measure,
  onLocate,
  onFollowPosition,
  boating,
  onPlanRoute,
}: {
  map: maplibregl.Map | null;
  layers: LayerCatalog;
  mapZoom: number;
  /** The weather dock is up, so the column stands above it. */
  dockOn: boolean;
  targets: PotentialTargets;
  profiles: MapProfileController;
  profilePreferences: MapProfilePreferencesController;
  onPickProfile: (id: string) => void;
  onCustomizeProfiles: () => void;
  terrain3d: boolean;
  onToggleTerrain: () => void;
  measure: MeasureController;
  onLocate: () => void;
  onFollowPosition: () => void;
  /** The Boat profile: following the position opens the boat screen. */
  boating: boolean;
  onPlanRoute: () => void;
}) {
  const bearing = useMapBearing(map);
  // The chips of whatever is currently drawn, for every layer the quarry switch does not own.
  // What makes Curiosities readable — every register in it is a filtered register.
  const filters = useLayerFilters(layers);
  return (
    <div className={`map-control-grid${dockOn ? ' map-control-grid-weather' : ''}`}>
      {/* The Fish & Hunt sub-profile, one row above the layers it tunes.
          Renders nothing in the other profiles — their catalogs carry no
          derived surface. */}
      <PotentialTargetSwitch targets={targets} />
      {/* What the layers that *are* on are filtered to. Renders nothing
          when none of them has a variant to pick. */}
      <LayerFilterSwitch filters={filters} />
      <div className="map-control-primary">
        <LayerQuickSwitch layers={layers} mapZoom={mapZoom} dockOn={dockOn} />
      </div>
      {/* The profile sits at the foot of the column, beside locate and
          follow: beside the layers button it hung halfway up the map. */}
      <div className="map-control-profile">
        <MapProfileSwitch
          active={profiles.profile.id}
          current={profiles.profile}
          profiles={profilePreferences.visibleProfiles}
          onPick={onPickProfile}
          onCustomize={onCustomizeProfiles}
        />
      </div>
      <div className="map-control-group" role="group" aria-label={tr('Map tools')}>
        {/* On land a trip is planned to a place, from its card. At sea there is
            only water to point at, so the plan starts here. */}
        {boating && (
          <button
            type="button"
            className="map-control has-tip"
            aria-label={tr('Plan a boat route')}
            data-tip={tr('Plan a boat route')}
            onClick={onPlanRoute}
          >
            <DirectionsIcon size={19} />
          </button>
        )}
        <TerrainControl enabled={terrain3d} basemap={layers.basemapOn} onToggle={onToggleTerrain} />
        <button
          type="button"
          className={`map-measure-control map-control has-tip${measure.open ? ' on' : ''}`}
          aria-label={tr('Measure distance and radius')}
          data-tip={tr('Measure distance and radius')}
          aria-pressed={measure.open}
          onClick={measure.toggleOpen}
        >
          <RulerIcon size={19} />
        </button>
      </div>
      <div className="map-control-utilities">
        <div
          className="map-control-group map-zoom-controls"
          role="group"
          aria-label={tr('Map view')}
        >
          <button
            type="button"
            className="map-control map-zoom-step has-tip"
            aria-label={tr('Zoom in')}
            data-tip={tr('Zoom in')}
            onClick={() => map?.zoomIn()}
          >
            +
          </button>
          <button
            type="button"
            className="map-control map-zoom-step has-tip"
            aria-label={tr('Zoom out')}
            data-tip={tr('Zoom out')}
            onClick={() => map?.zoomOut()}
          >
            −
          </button>
          {/* The needle turns with the map, so it says which way is north
              before it is clicked. */}
          <button
            type="button"
            className="map-control has-tip"
            aria-label={tr('Reset north')}
            data-tip={terrain3d ? tr('Reset north and tilt') : tr('Reset north')}
            onClick={() => map?.easeTo({ bearing: 0, pitch: terrain3d ? MAP_3D_PITCH_DEG : 0 })}
          >
            <NorthIcon size={20} style={{ transform: `rotate(${-bearing}deg)` }} />
          </button>
        </div>
        {/* Locate and follow are both "put the map on me" — once, or
            continuously with no destination. Follow spent a full row inside
            the route planner until v0.173.0, where it read as a routing
            option, but it plans nothing. */}
        <div className="map-control-group" role="group" aria-label={tr('My position')}>
          <button
            type="button"
            className="map-locate-control map-control has-tip"
            aria-label={tr('Find my location')}
            data-tip={tr('Find my location')}
            onClick={onLocate}
          >
            <CrosshairIcon size={19} />
          </button>
          <button
            type="button"
            className="map-follow-control map-control has-tip"
            aria-label={
              boating ? tr('Open the boat screen') : tr('Follow my position without a destination')
            }
            data-tip={boating ? tr('Boat screen') : tr('Follow my position')}
            onClick={onFollowPosition}
          >
            {boating ? <BoatIcon size={20} /> : <NavArrowIcon size={19} />}
          </button>
        </div>
      </div>
    </div>
  );
}
