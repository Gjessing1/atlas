import { optionChoiceSections, tr, type LayerMeta } from '@atlas/core';
import { POTENTIAL_TARGET_KEY, type PotentialSeasonChoice } from '@atlas/app-hooks';
import { useId } from 'react';
import './potentialSettings.css';

/**
 * The colours of a surface as they look on the map: over the map's own water, at the opacity it is
 * drawn with. The raw palette on a white panel promises an orange the map does not show.
 */
export function PotentialLegend({ meta, opacity }: { meta: LayerMeta; opacity: number }) {
  const legend = meta.derived?.legend ?? [];
  const ramp = meta.derived?.ramp;
  if (legend.length === 0) return null;
  return (
    <div
      className="potential-legend"
      role="group"
      aria-label={tr('{title} legend', { title: meta.title })}
    >
      {ramp ? (
        <>
          <span>{tr('Low')}</span>
          <span className="potential-legend-water">
            <span
              className="potential-legend-ramp"
              style={{ background: `linear-gradient(to right, ${ramp.join(', ')})`, opacity }}
            />
          </span>
          <span>{tr('High')}</span>
        </>
      ) : (
        legend.map((band) => (
          <span key={band.key} className="potential-legend-band">
            <span className="potential-legend-water potential-legend-swatch">
              <span className="potential-legend-ramp" style={{ background: band.color, opacity }} />
            </span>
            {band.label}
          </span>
        ))
      )}
    </div>
  );
}

/** What the estimates rest on and leave out, for whoever asks. */
function AboutEstimates({ meta, caption }: { meta: LayerMeta; caption?: string }) {
  const about = meta.derived?.about ?? [];
  if (about.length === 0) return null;
  return (
    <details className="potential-about">
      <summary>
        {meta.derived?.vocabulary === 'fishing'
          ? tr('About fishing estimates and data sources')
          : tr('About these estimates and data sources')}
      </summary>
      {caption && <p>{caption}</p>}
      {about.map((text) => (
        <p key={text}>{text}</p>
      ))}
      <p>{meta.attribution}</p>
    </details>
  );
}

/**
 * One surface's own settings: species, season, how strongly it is drawn, and what its colours mean.
 * The map's Fish & Hunt menu and the layer list show the same one.
 */
export function PotentialSettings({
  meta,
  target,
  onTarget,
  season,
  from,
  opacity,
  onOpacity,
}: {
  meta: LayerMeta;
  target: string;
  /** Absent where the species is chosen beside this block. */
  onTarget?: (value: string) => void;
  season: PotentialSeasonChoice | null;
  /** The bank or a boat, where the surface is asked. */
  from: PotentialSeasonChoice | null;
  opacity: number;
  onOpacity: (opacity: number) => void;
}) {
  const id = useId();
  const choices = meta.options?.find((option) => option.key === POTENTIAL_TARGET_KEY)?.choices;
  const percent = Math.round(opacity * 100);
  return (
    <div className="potential-settings">
      {onTarget && choices && (
        <>
          <label htmlFor={`${id}-species`}>{tr('Species')}</label>
          <select
            id={`${id}-species`}
            value={target}
            onChange={(event) => onTarget(event.currentTarget.value)}
          >
            {optionChoiceSections(choices).map((section) => {
              const options = section.choices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ));
              return section.group ? (
                <optgroup key={section.group} label={section.group}>
                  {options}
                </optgroup>
              ) : (
                options
              );
            })}
          </select>
        </>
      )}
      {season && (
        <>
          <label htmlFor={`${id}-season`}>{tr('Season')}</label>
          <select
            id={`${id}-season`}
            value={season.value}
            onChange={(event) => season.set(event.currentTarget.value)}
          >
            {season.choices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </>
      )}
      {from && (
        <>
          <label htmlFor={`${id}-from`}>{tr('Fishing from')}</label>
          <select
            id={`${id}-from`}
            value={from.value}
            onChange={(event) => from.set(event.currentTarget.value)}
          >
            {from.choices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </>
      )}
      <label htmlFor={`${id}-opacity`}>{tr('Opacity')}</label>
      <span className="potential-opacity">
        <input
          id={`${id}-opacity`}
          type="range"
          min={10}
          max={100}
          step={5}
          value={percent}
          aria-valuetext={`${percent} %`}
          onChange={(event) => onOpacity(Number(event.currentTarget.value) / 100)}
        />
        <output htmlFor={`${id}-opacity`}>{percent} %</output>
      </span>
      <PotentialLegend meta={meta} opacity={opacity} />
      <AboutEstimates
        meta={meta}
        caption={choices?.find((choice) => choice.value === target)?.caption}
      />
    </div>
  );
}
