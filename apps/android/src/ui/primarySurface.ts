import type { CollectionRevealTarget, LatLng, SettingsSectionId } from '@atlas/core';
import { useMemo, useReducer } from 'react';

/**
 * The one sheet that owns the screen, or null for the bare map.
 *
 * These used to be a boolean each, so nothing but the order of the taps kept
 * two of them from being open at once — and a link or a finished request, which
 * nobody orders, could stack one on another. What a surface is *about* (the
 * section, the record, the text) lives on its variant, so it cannot outlive the
 * opening it belonged to.
 *
 * Not here, because each can genuinely share the screen with one of these: the
 * destination card, the planner and guidance, the share chooser, the measuring
 * tool, and the Fish & Hunt lists (`FieldSheet`).
 */
export type PrimarySurface =
  | { kind: 'menu' }
  /** `query`: text another app handed over, searched as soon as it opens. */
  | { kind: 'search'; query: string | null }
  | ({ kind: 'explore' } & FromMenu)
  /** `reveal`: the record to open at; cleared once the list has shown it. */
  | ({ kind: 'collections'; reveal: CollectionRevealTarget | null } & FromMenu)
  | ({ kind: 'layers' } & FromMenu)
  | ({ kind: 'settings'; section: SettingsSectionId | null } & FromMenu)
  | ({ kind: 'weather'; at: LatLng } & FromMenu)
  | { kind: 'edit-place'; placeId: string };

/** Set when the ☰ menu opened the surface: system Back then returns to the menu. */
interface FromMenu {
  fromMenu?: boolean;
}

export type PrimarySurfaceKind = PrimarySurface['kind'];

/** Which Fish & Hunt list is open. They work the map together with a card. */
export type FieldSheet = 'spots' | 'stands' | 'shore';

export type PrimarySurfaceAction =
  /** Something the user asked for: replaces whatever is open. */
  | { type: 'open'; surface: PrimarySurface }
  /** A request that finished on its own: never takes over an open sheet. */
  | { type: 'open-if-idle'; surface: PrimarySurface }
  /** Closes only the named surface, so a late close cannot dismiss its successor. */
  | { type: 'close'; kind: PrimarySurfaceKind }
  /** System Back on the named surface: to the menu that opened it, else to the map. */
  | { type: 'back'; kind: PrimarySurfaceKind }
  | { type: 'clear' }
  | { type: 'revealed' }
  | { type: 'aim-weather'; at: LatLng };

export function primarySurfaceReducer(
  current: PrimarySurface | null,
  action: PrimarySurfaceAction,
): PrimarySurface | null {
  switch (action.type) {
    case 'open':
      return action.surface;
    case 'open-if-idle':
      return current ?? action.surface;
    case 'close':
      return current?.kind === action.kind ? null : current;
    case 'back':
      if (current?.kind !== action.kind) return current;
      return 'fromMenu' in current && current.fromMenu ? { kind: 'menu' } : null;
    case 'clear':
      return null;
    case 'revealed':
      return current?.kind === 'collections' && current.reveal
        ? { ...current, reveal: null }
        : current;
    case 'aim-weather':
      return current?.kind === 'weather' ? { ...current, at: action.at } : current;
  }
}

/**
 * Whether the surface stands on the live map, taking the place of the idle
 * controls. The others are modal: the controls stay mounted under their dimmed
 * backdrop and keep their own state.
 */
export function replacesMapChrome(surface: PrimarySurface | null): boolean {
  switch (surface?.kind) {
    case 'menu':
    case 'search':
    case 'explore':
    case 'collections':
      return true;
    default:
      return false;
  }
}

export interface PrimarySurfaceController {
  surface: PrimarySurface | null;
  open: (surface: PrimarySurface) => void;
  openIfIdle: (surface: PrimarySurface) => void;
  close: (kind: PrimarySurfaceKind) => void;
  back: (kind: PrimarySurfaceKind) => void;
  clear: () => void;
  /** The collections list has shown the record it was opened at. */
  revealed: () => void;
  /** Move an open forecast to another point; does nothing while it is closed. */
  aimWeather: (at: LatLng) => void;
}

/** The single coordinator that taps, links and finished requests all go through. */
export function usePrimarySurface(): PrimarySurfaceController {
  const [surface, dispatch] = useReducer(primarySurfaceReducer, null);
  const actions = useMemo(
    () => ({
      open: (next: PrimarySurface) => dispatch({ type: 'open', surface: next }),
      openIfIdle: (next: PrimarySurface) => dispatch({ type: 'open-if-idle', surface: next }),
      close: (kind: PrimarySurfaceKind) => dispatch({ type: 'close', kind }),
      back: (kind: PrimarySurfaceKind) => dispatch({ type: 'back', kind }),
      clear: () => dispatch({ type: 'clear' }),
      revealed: () => dispatch({ type: 'revealed' }),
      aimWeather: (at: LatLng) => dispatch({ type: 'aim-weather', at }),
    }),
    [],
  );
  return { surface, ...actions };
}
