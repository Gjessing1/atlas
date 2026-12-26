import { lakeBiteLabel, type useLakeBite } from '@atlas/app-hooks';
import { fmtClock, tr, trData, type LatLng } from '@atlas/core';
import {
  contributingFactors,
  lakeCard,
  type LakeCard,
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

interface LakeActions {
  /** When to go, from the forecast. */
  bite?: ReturnType<typeof useLakeBite>;
  /** Open the stronger spot the card points at. */
  onBetter?: (at: LatLng) => void;
  /** Rank the lake this point lies in. */
  onLakeSpots?: () => void;
}

/** The answer for a lake, in the order someone standing there needs it: why, where, when, how sure. */
function LakeAdvice({ card, bite, onBetter, onLakeSpots }: { card: LakeCard } & LakeActions) {
  const { better, confidence } = card;
  return (
    <>
      <p className="potential-explain-summary">{card.why}</p>
      <dl className="lake-advice">
        {card.advice && (
          <div>
            <dt>{tr('Where')}</dt>
            <dd>{card.advice}</dd>
          </div>
        )}
        {bite && (
          <div>
            <dt>{tr('When')}</dt>
            <dd>{lakeBiteLabel(bite, fmtClock)}</dd>
          </div>
        )}
        <div>
          <dt>{tr('In this lake')}</dt>
          <dd>{card.compared}</dd>
        </div>
        <div>
          <dt>{tr('Based on')}</dt>
          <dd className={`lake-confidence lake-confidence-${confidence.level}`}>
            {confidence.label}
          </dd>
        </div>
      </dl>
      {((better && onBetter) || onLakeSpots) && (
        <div className="lake-actions">
          {better && onBetter && (
            <button type="button" onClick={() => onBetter(better.position)}>
              {better.text}
            </button>
          )}
          {onLakeSpots && (
            <button type="button" onClick={onLakeSpots}>
              {tr('Best spots in this lake')}
            </button>
          )}
        </div>
      )}
    </>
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
  at,
  bite,
  onBetter,
  onLakeSpots,
}: ({ data: PotentialExplainResponse; spot?: never } | { data?: never; spot: PotentialSpot }) & {
  targetLabel?: string;
  at?: LatLng;
} & LakeActions) {
  const [showSources, setShowSources] = useState(false);
  const card = data ? lakeCard(data, at) : null;
  const factors = card?.factors ?? contributingFactors((data ?? spot).factors);

  return (
    <section className="potential-explain">
      <div className="potential-explain-head">
        <strong>{trData((data ?? spot).bandLabel ?? '')}</strong>
        <span className="potential-explain-target">{targetLabel ?? data?.target}</span>
      </div>
      {card ? (
        <LakeAdvice card={card} bite={bite} onBetter={onBetter} onLakeSpots={onLakeSpots} />
      ) : (
        <p className="potential-explain-summary">
          {data
            ? data.standout || data.unscored
              ? trData(data.summary)
              : data.contrast
            : spot.reason}
        </p>
      )}
      {(!card || showSources) && factors.length > 0 && (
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
      {(!card || showSources) && data && data.missing.length > 0 && (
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
          {card
            ? tr('How this was worked out')
            : tr('Built from {count} sources', { count: data.inputs.length })}
        </button>
      )}
      {card && showSources && (
        <ul className="potential-explain-facts">
          {[card.confidence.text, ...card.lake].map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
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
