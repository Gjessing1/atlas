import { tr } from '@atlas/core';
import type { LayerFilterSwitch as FilterSwitch } from '@atlas/app-hooks';
import { useRef, useState } from 'react';
import { FilterIcon } from '../icons.js';
import { useMenuPlacement } from '../layout/useMenuPlacement.js';
import { useDismiss } from '../useDismiss.js';

/**
 * **What is the map filtered to?** — the chips of the switched-on layers,
 * sitting with the other map-corner controls instead of three steps into the
 * Collections sidebar.
 *
 * The Fish & Hunt quarry switch is the model, and Curiosities is the profile
 * that needed the same move: every register in it is only readable filtered.
 * Alien species is a wall of dots until the risk chip cuts it down, the ore
 * register cannot answer "where is the gold" without the metal chip, and the
 * groundwater register is half suburban heat pumps. Those chips existed — in the
 * panel, behind a scroll — so the control the profile is *about* was the one
 * nobody found.
 *
 * A menu of chip rows rather than a visible row: several layers can be filtered
 * at once (each of the two alien-species chips is its own question), and the map
 * is what the screen is for. The trigger carries the current answer, so the
 * control still says what is on without being opened.
 *
 * `useLayerFilters` owns which filters exist and what they are set to, so
 * Android renders the identical model, and neither client can disagree with the
 * panel about what the map is drawing.
 */
export function LayerFilterSwitch({ filters }: { filters: FilterSwitch }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useDismiss(open, rootRef, () => setOpen(false));
  const placement = useMenuPlacement(open, rootRef);

  // Nothing on the map is filterable: hidden rather than shown empty, and
  // decided by the catalog rather than by naming profiles here.
  if (filters.groups.length === 0) return null;

  return (
    <div className="layer-filters" ref={rootRef}>
      {open && (
        <div
          style={placement}
          className="layer-filters-menu map-popover"
          role="group"
          aria-label={tr('Layer filters')}
        >
          {filters.groups.map((group) => (
            <div key={group.layer} className="layer-filters-group">
              <div className="layer-filters-layer">{group.title}</div>
              {group.filters.map((filter) => (
                <div key={filter.key} className="layer-filters-option">
                  <div className="layer-filters-label">{filter.label}</div>
                  <div
                    className="layer-filters-chips"
                    role="group"
                    aria-label={`${group.title} ${filter.label}`}
                  >
                    {filter.choices.map((choice) => (
                      <button
                        key={choice.value}
                        type="button"
                        role="radio"
                        aria-checked={choice.active}
                        className={`layer-chip${choice.active ? ' layer-chip-on' : ''}`}
                        title={choice.caption ?? choice.label}
                        onClick={() => filters.select(choice.layer, choice.key, choice.value)}
                      >
                        {choice.label}
                      </button>
                    ))}
                  </div>
                  {/* The caption is the point, not decoration: a filtered
                      register means nothing until you know what was cut. */}
                  {filter.activeCaption && (
                    <div className="layer-filters-caption">{filter.activeCaption}</div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      <button
        type="button"
        className={`layer-filters-toggle map-control has-tip${open ? ' layer-filters-toggle-open open' : ''}`}
        aria-expanded={open}
        aria-label={
          filters.summary
            ? tr('Layer filters: {summary}', { summary: filters.summary })
            : tr('Filter the layers on the map')
        }
        data-tip={filters.summary ?? tr('Filter the layers on the map')}
        onClick={() => setOpen((v) => !v)}
      >
        <FilterIcon size={18} />
        <span className="layer-filters-toggle-label">{filters.summary ?? tr('Filters')}</span>
      </button>
    </div>
  );
}
