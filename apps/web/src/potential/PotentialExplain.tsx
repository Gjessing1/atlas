import { tr, trData } from '@atlas/core';
import {
  contributingFactors,
  lakeFacts,
  type PotentialExplainResponse,
  type PotentialSpot,
} from '@atlas/potential';
import { useState } from 'react';

/** Why there is no estimate here: on the map it looks just like water that scored low. */
export function PotentialAbsence({ label, text }: { label: string; text: string }) {
  return (
    <section className="potential-explain">
      <div className="potential-explain-head">
        <strong>{label}</strong>
      </div>
      <p className="potential-explain-summary">{text}</p>
    </section>
  );
}

/**
 * Why this point scores what it does — D4's *nothing scores without saying why*,
 * inside the place card (FISH-HUNT-ENGINE.md D4, "tap to explain").
 *
 * Three rules shape what is on screen here, and each is there because the
 * alternative would be a lie of a familiar kind:
 *
 * - **The headline is a word, never a number.** "Prime" compares the spot with
 *   the water around it. A percentage would claim a precision the model does
 *   not have; the scores stay in the response, for working on the model.
 * - **When the contrast gate found no standout, the card says so** in place of
 *   the reasoning, or beside it for a lake, which always has a best place to start.
 * - **Missing inputs are named as unknown, never folded into the score.** A
 *   lake with no depth survey is not a bad lake.
 *
 * The factor rows deliberately reuse the weather card's shape: a spot is
 * "prime structure" *and* "best window 05:10–08:00", and the two halves should
 * read as one thought rather than as two systems bolted together.
 */
export function PotentialExplain({
  data,
  spot,
  /** The target's display name, which only the catalog row knows. */
  targetLabel,
}: ({ data: PotentialExplainResponse; spot?: never } | { data?: never; spot: PotentialSpot }) & {
  targetLabel?: string;
}) {
  const [showSources, setShowSources] = useState(false);
  const factors = contributingFactors((data ?? spot).factors);
  const facts = data ? lakeFacts(data) : [];

  return (
    <section className="potential-explain">
      <div className="potential-explain-head">
        <strong>{trData((data ?? spot).bandLabel ?? '')}</strong>
        <span className="potential-explain-target">{targetLabel ?? data?.target}</span>
      </div>
      <p className="potential-explain-summary">
        {data
          ? data.standout || data.unscored || data.lake
            ? trData(data.summary)
            : data.contrast
          : spot.reason}
      </p>
      {facts.length > 0 && (
        <ul className="potential-explain-facts">
          {facts.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      )}
      {factors.length > 0 && (
        <ul className="factor-list">
          {factors.map((factor) => (
            <li key={factor.key}>
              <span className={`factor-dot factor-${factor.rating}`} />
              <div>
                <span className="factor-label">{factor.label}</span>
                <span className="factor-detail">{factor.detail}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && data.missing.length > 0 && (
        <p className="potential-explain-missing">
          {tr('No ')}
          {data.missing.map((m) => m.toLowerCase()).join(', ')}
          {tr(' data here — unknown, not poor.')}
        </p>
      )}
      {data?.notes.map((note) => (
        <p className="potential-explain-note" key={note}>
          {note}
        </p>
      ))}
      {/* Provenance, folded away: the manifest records which service answered
          for this cell and when, which is what makes a six-month-old surface
          auditable instead of mysterious. */}
      {data && (
        <button
          type="button"
          className="potential-explain-sources"
          aria-expanded={showSources}
          onClick={() => setShowSources((open) => !open)}
        >
          {tr('Built from {count} sources', { count: data.inputs.length })}
        </button>
      )}
      {data && showSources && (
        <ul className="potential-explain-inputs">
          {data.inputs.map((input) => (
            <li key={input.id}>
              <span className={input.ok ? 'input-ok' : 'input-failed'}>{input.label}</span>
              <span>{input.ok ? input.detail : tr('did not answer')}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
