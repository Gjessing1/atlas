import { CHART_PARTS, tr } from '@atlas/core';

import './chartSwitches.css';
import type { LayerCatalog } from './useLayerCatalog.js';

/**
 * The nautical chart's three switches under its row in the quick switcher:
 * Kartverket's picture, everyone's layers on it, and Atlas's own explanations.
 * They live there and not on the map, because the chart is what the screen is for.
 */
export function ChartQuickSwitches({ layers }: { layers: LayerCatalog }) {
  const { chart, setChartPart } = layers;
  if (!chart) return null;
  return (
    <div className="chart-switches" role="group" aria-label={tr('Nautical chart shows')}>
      {CHART_PARTS.map((part) => (
        <button
          key={part.key}
          type="button"
          className={`layer-switch-item${chart[part.key] ? ' layer-switch-item-on' : ''}`}
          role="switch"
          aria-checked={chart[part.key]}
          onClick={() => setChartPart(part.key, !chart[part.key])}
        >
          <span className="layer-switch-label">{part.label}</span>
          <span
            className={`layer-switch-control${chart[part.key] ? ' layer-switch-control-on' : ''}`}
            aria-hidden="true"
          />
        </button>
      ))}
    </div>
  );
}

/** The same three in the chart's row of the layer panel, with what each one means. */
export function ChartSwitchRows({ layers }: { layers: LayerCatalog }) {
  const { chart, setChartPart } = layers;
  if (!chart) return null;
  return (
    <div className="chart-switch-rows" role="group" aria-label={tr('Nautical chart shows')}>
      {CHART_PARTS.map((part) => (
        <div key={part.key}>
          <label className="layer-toggle">
            <span className="layer-name">{part.label}</span>
            <input
              type="checkbox"
              checked={chart[part.key]}
              onChange={() => setChartPart(part.key, !chart[part.key])}
            />
            <span className="layer-toggle-control" aria-hidden="true" />
          </label>
          <div className="layer-desc">{part.caption}</div>
        </div>
      ))}
    </div>
  );
}
