import { tr } from '@atlas/core';
import type { MapProfile } from '@atlas/core';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { CheckIcon, ChevronIcon, mapProfileIcon, SlidersIcon } from '../icons.js';
import { useDismiss } from '../useDismiss.js';

interface MapProfileSwitchProps {
  /** Id of the active profile. */
  active: string;
  /**
   * The active profile itself — it can be one the user hid from this list,
   * and the trigger still has to say which map is on.
   */
  current: MapProfile;
  profiles: readonly MapProfile[];
  /**
   * Pick a profile. App handles it rather than the hook alone, because a pick
   * also moves the route planner's travel mode — an explicit user action, not
   * an effect that could fight a restored plan or a share link.
   */
  onPick: (id: string) => void;
  /** Open Settings at the profile editor (order, visibility, own profiles). */
  onCustomize: () => void;
}

/**
 * Compact activity picker beside the layer control, with the same list of
 * labelled profiles Android opens from its active-profile button, in the
 * user's order and with their own profiles among the built-ins. The way to
 * change that list sits at its foot, where someone looking for a missing
 * profile already is.
 */
export function MapProfileSwitch({
  active,
  profiles,
  current: currentProfile,
  onPick,
  onCustomize,
}: MapProfileSwitchProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const current = profiles.find((profile) => profile.id === active) ?? currentProfile;
  const CurrentIcon = mapProfileIcon(current.icon);

  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => {
    // Hand focus back to the trigger only when it was inside the menu, so a
    // click on the map is not followed by the page scrolling to the corner.
    const hadFocus = menu.current?.contains(document.activeElement) ?? false;
    setOpen(false);
    if (hadFocus) trigger.current?.focus();
  };
  useDismiss(open, root, close);

  // Opening lands on the current profile, like a native select.
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }, [open]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'ArrowDown'
        ? (at + 1) % items.length
        : event.key === 'ArrowUp'
          ? (at - 1 + items.length) % items.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus();
  };

  return (
    <div className="profile-switch" ref={root}>
      <button
        ref={trigger}
        type="button"
        className={`profile-switch-trigger map-control has-tip${open ? ' open' : ''}`}
        aria-label={tr('Map profile: {label}', { label: current.label })}
        aria-expanded={open}
        aria-haspopup="true"
        data-tip={tr('Change map profile')}
        onClick={() => setOpen((value) => !value)}
      >
        <CurrentIcon size={20} />
        <span className="profile-switch-label">{current.label}</span>
        <ChevronIcon className="profile-switch-chevron" size={16} />
      </button>
      {open && (
        <div ref={menu} className="profile-switch-menu map-popover">
          <div className="profile-switch-heading" id="profile-switch-heading">
            {tr('Map profiles')}
          </div>
          <div role="radiogroup" aria-label={tr('Map profile')} onKeyDown={onMenuKeyDown}>
            {profiles.map((profile) => {
              const selected = profile.id === active;
              const Icon = mapProfileIcon(profile.icon);
              return (
                <button
                  key={profile.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  className={`profile-switch-item map-popover-item${selected ? ' profile-switch-item-on' : ''}`}
                  onClick={() => {
                    onPick(profile.id);
                    close();
                  }}
                >
                  <Icon size={20} />
                  <span>{profile.label}</span>
                  {selected && <CheckIcon className="profile-switch-check" size={18} />}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="profile-switch-customize map-popover-item"
            onClick={() => {
              setOpen(false);
              onCustomize();
            }}
          >
            <SlidersIcon size={18} />
            <span>{tr('Customise profiles')}</span>
            <ChevronIcon className="profile-switch-customize-chevron" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
