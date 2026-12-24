import { tr } from '@atlas/core';

interface TerrainControlProps {
  enabled: boolean;
  basemap: boolean;
  onToggle: () => void;
}

/**
 * The map's 2D/3D switch, offered in every activity: 3D raises the DEM terrain
 * and stands the buildings up from their OSM heights. Android has the same
 * switch for buildings; MapLibre Native has no terrain mesh to raise.
 */
export function TerrainControl({ enabled, basemap, onToggle }: TerrainControlProps) {
  const label = enabled ? tr('Switch to 2D map') : tr('Switch to 3D view');
  const tip = enabled ? label : tr('3D view: terrain and buildings');
  return (
    <button
      type="button"
      className={`map-terrain-control map-control has-tip${enabled ? ' on' : ''}`}
      aria-label={label}
      aria-pressed={enabled}
      data-tip={basemap ? tip : tr('Turn on the base map to use the 3D view')}
      disabled={!basemap}
      onClick={onToggle}
    >
      {/* The label is the icon: "3D" says what the switch does at a glance,
          and the tooltip says which way it goes. */}
      <span aria-hidden="true">3D</span>
    </button>
  );
}
