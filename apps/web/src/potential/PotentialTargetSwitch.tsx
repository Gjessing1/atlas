import { tr } from '@atlas/core';
import { useRef, useState } from 'react';
import { FishHuntIcon } from '../icons.js';
import { useMenuPlacement } from '../layout/useMenuPlacement.js';
import { useDismiss } from '../useDismiss.js';
import { PotentialSettings } from './PotentialSettings.js';
import { SPOTS_BUTTON } from './SpotsPanel.js';
import type { FishHunt } from './useFishHunt.js';

/**
 * The Fish & Hunt menu, directly above the layer quick switch: **what are you after?**
 *
 * With nothing drawn it opens on the species, because picking one is what makes the surface mean
 * anything. Choosing one switches its surface on and every other derived surface off;
 * `usePotentialTarget` owns that rule, and Android renders the identical model from the same hook.
 * With a surface drawn it opens on that surface's own controls, so nothing about fishing takes up
 * the map until it is asked for.
 *
 * The species are a menu of their own within it: three surfaces deep and thirty animals long, under
 * the catalog's own headings (deer, forest grouse…), so the list is scanned by kind.
 */
export function PotentialTargetSwitch({ hunt }: { hunt: FishHunt }) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    setPicking(false);
  };

  useDismiss(open, rootRef, close);
  const placement = useMenuPlacement(open, rootRef);

  // Nothing derived in this profile's catalog — outside Fish & Hunt, or on a
  // server with no derive service. Hidden rather than shown empty.
  const { targets } = hunt;
  if (targets.groups.length === 0) return null;

  const { active, surface } = targets;

  return (
    <div className="quarry-switch" ref={rootRef}>
      {open && (
        <div
          style={placement}
          className="quarry-switch-menu map-popover"
          role="group"
          aria-label={tr('Fish & game')}
        >
          {active && surface && !picking ? (
            <SurfaceControls hunt={hunt} onPick={() => setPicking(true)} onDone={close} />
          ) : (
            <>
              {!active && <ShoreAction hunt={hunt} onDone={close} />}
              <SpeciesList targets={targets} onDone={close} />
            </>
          )}
        </div>
      )}
      <button
        type="button"
        className={`quarry-switch-toggle map-control has-tip${active ? ' quarry-switch-toggle-on' : ''}${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-label={
          active
            ? tr('Fish & game: {label}, {layerTitle}', {
                label: active.label,
                layerTitle: active.layerTitle,
              })
            : tr('Fish & game potential')
        }
        data-tip={active ? active.layerTitle : tr('Pick what you are after')}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <FishHuntIcon size={19} />
        <span className="quarry-switch-toggle-label">
          {targets.summary ?? tr('What to look for')}
        </span>
      </button>
    </div>
  );
}

/** Straight to the shore in view: the surface and its ranked places in one tap. */
function ShoreAction({ hunt: { openShore }, onDone }: { hunt: FishHunt; onDone: () => void }) {
  if (!openShore) return null;
  return (
    <button
      type="button"
      className="quarry-switch-item quarry-switch-action"
      onClick={() => {
        openShore();
        onDone();
      }}
    >
      {tr('Shore fishing')}
    </button>
  );
}

/** The drawn surface's controls: what it is tuned for, the shortlist, and how it looks. */
function SurfaceControls({
  hunt,
  onPick,
  onDone,
}: {
  hunt: FishHunt;
  onPick: () => void;
  onDone: () => void;
}) {
  const { targets, preparation } = hunt;
  const { active, surface } = targets;
  if (!active || !surface) return null;
  // Too far out, or outside Norway: nothing to rank, and the status pill says so.
  const rankable = preparation.status !== 'zoom-in' && preparation.status !== 'outside';
  return (
    <>
      <button type="button" className="quarry-switch-item quarry-switch-current" onClick={onPick}>
        <span className="quarry-switch-label">
          <strong>{active.label}</strong>
          <small>{active.layerTitle}</small>
        </span>
        <span className="quarry-switch-change">{tr('Change')}</span>
      </button>
      {!hunt.spotsOpen && rankable && (
        <button
          type="button"
          className="quarry-switch-item quarry-switch-action"
          onClick={() => {
            hunt.setSpotsOpen(true);
            onDone();
          }}
        >
          {SPOTS_BUTTON[hunt.vocabulary ?? 'fishing']}
        </button>
      )}
      {hunt.vocabulary === 'fishing' && <ShoreAction hunt={hunt} onDone={onDone} />}
      <div className="quarry-switch-settings">
        <PotentialSettings
          meta={surface}
          target={active.value}
          season={targets.season}
          from={targets.from}
          opacity={targets.opacity ?? 1}
          onOpacity={targets.setOpacity}
        />
      </div>
      <button
        type="button"
        className="quarry-switch-item quarry-switch-clear"
        onClick={() => {
          targets.clear();
          onDone();
        }}
      >
        {tr('Turn the surface off')}
      </button>
    </>
  );
}

function SpeciesList({ targets, onDone }: { targets: FishHunt['targets']; onDone: () => void }) {
  return targets.groups.map((group) => (
    <div key={group.layer} className="quarry-switch-group">
      <div className="quarry-switch-group-title">{group.title}</div>
      {group.sections.map((section) => (
        <div
          key={section.group ?? ''}
          className="quarry-switch-section"
          role="group"
          aria-label={section.group ? `${group.title}: ${section.group}` : group.title}
        >
          {section.group && <div className="quarry-switch-section-title">{section.group}</div>}
          {section.choices.map((choice) => (
            <button
              key={`${choice.layer}:${choice.value}`}
              type="button"
              role="radio"
              aria-checked={choice.active}
              className={`quarry-switch-item${choice.active ? ' quarry-switch-item-on' : ''}`}
              title={choice.caption ?? choice.label}
              onClick={() => {
                targets.select(choice.layer, choice.value);
                onDone();
              }}
            >
              <span className="quarry-switch-check" aria-hidden="true">
                {choice.active ? '✓' : ''}
              </span>
              <span className="quarry-switch-label">{choice.label}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  ));
}
