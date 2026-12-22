import maplibregl from 'maplibre-gl';

/**
 * The map credits as a ⓘ that starts closed.
 *
 * MapLibre's compact mode opens expanded and folds only on the first drag. It
 * does so when the first credit arrives, not when the control is added — ours
 * comes after the empty boot style — so the fold has to follow that moment. A
 * ⓘ the reader opens afterwards stays open: only the switch into compact folds.
 */
export function collapsedAttribution(): maplibregl.AttributionControl {
  const control = new maplibregl.AttributionControl({ compact: true });
  const update = control._updateCompact;
  control._updateCompact = () => {
    const container = control._container;
    const wasCompact = container.classList.contains('maplibregl-compact');
    update();
    if (wasCompact) return;
    container.classList.remove('maplibregl-compact-show');
    // A <details>: without this it is folded to the eye and open to a screen reader.
    container.removeAttribute('open');
  };
  return control;
}
