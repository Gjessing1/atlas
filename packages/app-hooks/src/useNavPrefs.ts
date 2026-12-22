import {
  defaultNavWidgetsFor,
  defineSetting,
  isNavWidgetId,
  MAX_NAV_WIDGETS,
  type NavWidgetId,
} from '@atlas/core';
import type { RoutingProfile } from '@atlas/routing';
import type { HeadingSource } from '@atlas/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

/**
 * Navigation preferences that survive across trips. Device-local by design —
 * a phone mounted in a car and a desktop planning the same drive disagree on
 * purpose, and `local.` keys are excluded from sync.
 */
/** Null until the traveller has touched the switch: the controller's own default stands. */
const MUTED_SETTING = defineSetting<boolean | null>({
  key: 'local.nav.muted',
  scope: 'local',
  defaultValue: null,
  decode: (raw) => raw === 'true',
  encode: String,
});
const followSetting = (key: string, defaultValue: NavFollowMode) =>
  defineSetting<NavFollowMode>({
    key,
    scope: 'local',
    defaultValue,
    decode: (raw) => (raw === 'north' || raw === 'course' ? raw : undefined),
    encode: (mode) => mode,
  });
const FOLLOW_SETTING = followSetting('local.nav.follow', 'course');
/**
 * Walking modes keep their own orientation preference: OsmAnd defaults
 * pedestrians to north-up (the walker turns on the spot constantly — a map
 * that spun with them would be unreadable) while course-up stays the right
 * driving default, and one shared key would make each trip clobber the other
 * mode's choice.
 */
const FOLLOW_WALK_SETTING = followSetting('local.nav.follow.walk', 'north');
/** The user's saved strip, or null while the mode's defaults apply. */
const WIDGETS_SETTING = defineSetting<NavWidgetId[] | null>({
  key: 'local.nav.widgets',
  scope: 'local',
  defaultValue: null,
  decode: parseStoredWidgets,
  encode: (widgets) => JSON.stringify(widgets),
});
const HEADING_SOURCE_SETTING = defineSetting<HeadingSource>({
  key: 'local.nav.heading-source',
  scope: 'local',
  defaultValue: 'auto',
  decode: (raw) => (raw === 'auto' || raw === 'compass' || raw === 'gps' ? raw : undefined),
  encode: (source) => source,
});

export type NavFollowMode = 'course' | 'north';

/** Modes where the traveller is a pedestrian, not a vehicle. */
const isWalking = (profile: RoutingProfile): boolean =>
  profile === 'foot' || profile === 'hike' || profile === 'run';

export type NavPrefsSettings = SettingsAccess;

/** The slice of a navigation controller these preferences own or read. */
export interface NavPrefsTarget {
  muted: boolean;
  setMuted: (muted: boolean) => void;
  /** Travel mode of the current trip — picks the orientation/widget defaults. */
  profile: RoutingProfile;
  headingSource: HeadingSource;
  setHeadingSource: (source: HeadingSource) => void;
}

export interface NavPrefsController {
  /** Map orientation while navigating: direction of travel, or north-up. */
  followMode: NavFollowMode;
  setFollowMode: (mode: NavFollowMode) => void;
  toggleFollowMode: () => void;
  /** Direction-arrow input for walking, running and cycling guidance. */
  headingSource: HeadingSource;
  setHeadingSource: (source: HeadingSource) => void;
  /** Curated readouts shown during guidance, in display order. */
  widgets: NavWidgetId[];
  toggleWidget: (widget: NavWidgetId) => void;
}

/** Parse a stored widget strip; null when nothing (valid) was ever saved. */
function parseStoredWidgets(raw: string): NavWidgetId[] | null {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return null;
    const widgets: NavWidgetId[] = [];
    for (const item of value) {
      if (isNavWidgetId(item) && !widgets.includes(item)) widgets.push(item);
      if (widgets.length === MAX_NAV_WIDGETS) break;
    }
    return widgets;
  } catch {
    return null;
  }
}

/**
 * Loads and persists the nav preferences shared by both apps: voice mute, map
 * orientation and the widget strip.
 *
 * Mute is owned by the navigation controller (the banner's button toggles it
 * there, and voice prompts read it); this hook only mirrors it to storage and
 * restores it at startup. The orientation is owned here, because the two apps
 * feed it to different camera implementations — and it is kept per mode
 * *class*: driving modes and walking modes each remember their own choice,
 * with walking defaulting to north-up. Widgets follow the same shape: one
 * saved strip wins everywhere, but until the user curates one the defaults
 * track the trip's mode (a hike leads with climb, not speed).
 */
export function useNavPrefs(settings: NavPrefsSettings, nav: NavPrefsTarget): NavPrefsController {
  const driveFollow = usePersistedSetting(settings, FOLLOW_SETTING);
  const walkFollow = usePersistedSetting(settings, FOLLOW_WALK_SETTING);
  const customWidgets = usePersistedSetting(settings, WIDGETS_SETTING);
  const headingSource = usePersistedSetting(settings, HEADING_SOURCE_SETTING);
  const muted = usePersistedSetting(settings, MUTED_SETTING);

  const { value: followMode, setValue: setFollow } = isWalking(nav.profile)
    ? walkFollow
    : driveFollow;
  const widgets = customWidgets.value ?? defaultNavWidgetsFor(nav.profile);

  // Read through a ref: a controller that hands out a fresh setMuted each
  // render would otherwise re-run the restore effects and clobber a live toggle.
  const navRef = useRef(nav);
  navRef.current = nav;

  // The controller owns these two; hand it the stored value once it is known.
  // An edit made before that is already part of the value (it was replayed onto
  // the stored row), so this cannot undo what the user just did.
  const storedMuted = useRef(muted.value);
  storedMuted.current = muted.value;
  useEffect(() => {
    if (muted.loaded && storedMuted.current !== null) navRef.current.setMuted(storedMuted.current);
  }, [muted.loaded]);
  const storedHeading = useRef(headingSource.value);
  storedHeading.current = headingSource.value;
  useEffect(() => {
    if (headingSource.loaded) navRef.current.setHeadingSource(storedHeading.current);
  }, [headingSource.loaded]);

  const setFollowMode = useCallback((mode: NavFollowMode) => void setFollow(mode), [setFollow]);
  const toggleFollowMode = useCallback(
    () => void setFollow((mode) => (mode === 'course' ? 'north' : 'course')),
    [setFollow],
  );

  const { setValue: saveHeadingSource } = headingSource;
  const setHeadingSource = useCallback(
    (source: HeadingSource) => {
      navRef.current.setHeadingSource(source);
      void saveHeadingSource(source);
    },
    [saveHeadingSource],
  );

  // The first toggle materialises the mode's defaults as a saved strip; from
  // then on the one curated strip applies to every mode.
  const { setValue: saveWidgets } = customWidgets;
  const toggleWidget = useCallback(
    (widget: NavWidgetId) => {
      const { profile } = navRef.current;
      void saveWidgets((saved) => {
        const current = saved ?? defaultNavWidgetsFor(profile);
        if (current.includes(widget)) return current.filter((item) => item !== widget);
        return current.length < MAX_NAV_WIDGETS ? [...current, widget] : [...current];
      });
    },
    [saveWidgets],
  );

  // Mute is toggled through the controller (banner button); persist the result
  // rather than wrapping every caller. Skip the initial value so a restored
  // preference isn't immediately written back over itself.
  const prevMuted = useRef(nav.muted);
  const { setValue: saveMuted } = muted;
  useEffect(() => {
    if (prevMuted.current === nav.muted) return;
    prevMuted.current = nav.muted;
    if (storedMuted.current !== nav.muted) void saveMuted(nav.muted);
  }, [nav.muted, saveMuted]);

  return {
    followMode,
    setFollowMode,
    toggleFollowMode,
    headingSource: nav.headingSource,
    setHeadingSource,
    widgets,
    toggleWidget,
  };
}
