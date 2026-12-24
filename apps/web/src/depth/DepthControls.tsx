import { DEPTH_LOOKAHEAD_CHOICES, type BoatDepth } from '@atlas/app-hooks';
import {
  chartDepthText,
  DEPTH_DATUM_TEXT,
  DEPTH_MARGIN_RANGE_M,
  depthDatesLabel,
  depthLegend,
  DRAFT_MISSING_TEXT,
  DRAFT_RANGE_M,
  parseMetres,
  type LayerMeta,
  tr,
} from '@atlas/core';
import { useEffect, useId, useState } from 'react';

import './depthControls.css';

/** A length in metres, taken when it is finished. Out of range is said, not corrected. */
function MetresField({
  label,
  hint,
  value,
  range,
  onChange,
  onClear,
}: {
  label: string;
  hint: string;
  value: number | null;
  range: { readonly min: number; readonly max: number };
  onChange: (metres: number) => void;
  /** Present where the value may be unknown. */
  onClear?: () => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => setTyped(null), [value]);
  const metres = typed === null ? value : parseMetres(typed, range);
  const empty = typed !== null && typed.trim() === '';
  const wrong = typed !== null && metres === null && !(empty && onClear);
  const commit = () => {
    if (typed === null) return;
    if (metres !== null && metres !== value) onChange(metres);
    else if (empty) onClear?.();
    if (!wrong) setTyped(null);
  };
  return (
    <div className="depth-field">
      <label htmlFor={id}>{label}</label>
      <span className="depth-field-value">
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="–"
          value={typed ?? (value === null ? '' : String(value))}
          aria-invalid={wrong}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setTyped(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit();
          }}
        />
        <span aria-hidden="true">m</span>
      </span>
      <small id={`${id}-hint`} data-wrong={wrong || undefined}>
        {wrong ? tr('Give metres from {min} to {max}', { min: range.min, max: range.max }) : hint}
      </small>
    </div>
  );
}

/** The draft and the water wanted under it. Everything that judges a depth goes by these two. */
export function DraftFields({ depth }: { depth: BoatDepth }) {
  return (
    <div className="depth-fields" role="group" aria-label={tr('Your boat below the water')}>
      <MetresField
        label={tr('Draft')}
        hint={tr('Waterline to the lowest point')}
        value={depth.draftM}
        range={DRAFT_RANGE_M}
        onChange={depth.setDraftM}
        onClear={() => depth.setDraftM(null)}
      />
      <MetresField
        label={tr('Margin')}
        hint={tr('Water wanted under the boat')}
        value={depth.marginM}
        range={DEPTH_MARGIN_RANGE_M}
        onChange={depth.setMarginM}
      />
    </div>
  );
}

function DepthLegend({ safeM }: { safeM: number | null }) {
  return (
    <ul className="depth-legend" aria-label={tr('Shallow water legend')}>
      {depthLegend(safeM).map(({ key, label, color, hatched }) => (
        <li key={key}>
          <span
            className="depth-swatch"
            data-hatch={hatched ? (key === 'unknown' ? 'unknown' : 'shallow') : undefined}
            style={{ '--swatch': color } as React.CSSProperties}
          />
          {label}
        </li>
      ))}
    </ul>
  );
}

const dates = (meta: LayerMeta) => (meta.vectorTiles ? depthDatesLabel(meta.vectorTiles) : null);

/** The layer's part of the layer panel. */
export function DepthLayerDetails({ depth, meta }: { depth: BoatDepth; meta: LayerMeta }) {
  return (
    <div className="depth-details">
      {depth.safeM === null && <p className="depth-missing">{DRAFT_MISSING_TEXT}</p>}
      <DraftFields depth={depth} />
      <DepthLegend safeM={depth.safeM} />
      <p className="depth-note">
        {DEPTH_DATUM_TEXT} {dates(meta)}.
      </p>
    </div>
  );
}

/** The same in the quick switcher, where there is room for less. */
export function DepthQuickDetails({ depth, meta }: { depth: BoatDepth; meta: LayerMeta }) {
  return (
    <div className="depth-quick">
      {depth.safeM === null && <p className="depth-missing">{DRAFT_MISSING_TEXT}</p>}
      <DraftFields depth={depth} />
      <DepthLegend safeM={depth.safeM} />
      <p className="depth-note">{tr('Tide not included. {dates}.', { dates: dates(meta) })}</p>
    </div>
  );
}

/** What the boat screen warns of, how far ahead, and whether it is said aloud. */
export function DepthWatchSettings({ depth }: { depth: BoatDepth }) {
  return (
    <div className="depth-watch-settings">
      <DraftFields depth={depth} />
      <p className="depth-note">
        {depth.safeM === null
          ? tr('Without a draft there are no warnings of shallow water.')
          : tr('Warns of charted depths under {chartDepthText}. {depthDatumText}', {
              chartDepthText: chartDepthText(depth.safeM),
              depthDatumText: DEPTH_DATUM_TEXT,
            })}
      </p>
      <div className="depth-choice" role="group" aria-label={tr('Look ahead')}>
        <span>{tr('Look ahead')}</span>
        {DEPTH_LOOKAHEAD_CHOICES.map(({ metres, label }) => (
          <button
            key={metres}
            type="button"
            aria-pressed={depth.lookaheadM === metres}
            onClick={() => depth.setLookaheadM(metres)}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="depth-spoken">
        <span>{tr('Say dangers close ahead aloud')}</span>
        <input
          type="checkbox"
          checked={depth.spoken}
          onChange={(event) => depth.setSpoken(event.target.checked)}
        />
      </label>
    </div>
  );
}
