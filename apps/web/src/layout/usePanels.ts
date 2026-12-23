import { useExploreBrowse, useStatusAlerts } from '@atlas/app-hooks';
import type { CollectionRevealTarget, PlaceTarget, SettingsSectionId } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useDrawerEscape } from '../useDrawerEscape.js';

/**
 * The toolbar drawers. They are all `min(340px, 100vw - 24px)` wide and
 * anchored to one of the two top corners, so at phone width any two of them
 * cover each other — which makes "at most one is open" a property of the
 * layout, not a preference. One value carries it; five independent booleans
 * meant every toolbar button hand-closed a different subset of the others.
 */
export type PanelId = 'collections' | 'explore' | 'settings';

const DRAWER: Record<PanelId, string> = {
  settings: '.settings-panel',
  collections: '.sidebar',
  explore: '.explore-panel',
};

/**
 * Which drawer is open, what it was opened at, and the Explore results it puts on the map.
 *
 * `target`: the place whose card is open.
 */
export function usePanels(map: maplibregl.Map | null, target: PlaceTarget | null) {
  const [panel, setPanel] = useState<PanelId | null>(null);
  const toggle = useCallback(
    (id: PanelId) => setPanel((current) => (current === id ? null : id)),
    [],
  );
  const close = useCallback(() => setPanel(null), []);

  // Which tab Settings opens on. Only ever set by a deep link from elsewhere —
  // the panel owns its own tab once it is up, so this seeds the mount and is
  // not a second source of truth for what is showing.
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('appearance');
  const openSettings = useCallback((section: SettingsSectionId) => {
    setSettingsSection(section);
    setPanel('settings');
  }, []);
  // Sources that failed twice in a row, carry a finding, or are near their
  // quota: badged on the Settings button, so nobody has to open Status to learn
  // a layer died. GET /api/status never probes an upstream, so polling is free.
  const statusAlerts = useStatusAlerts('', true);
  // The ordinary opener. Resets the tab, so a Settings opened from the sidebar
  // never inherits the section a previous deep link asked for.
  const toggleSettings = useCallback(() => {
    // The badge points at System: open on it while there is something to see.
    setSettingsSection(statusAlerts.length > 0 ? 'system' : 'appearance');
    toggle('settings');
  }, [toggle, statusAlerts.length]);

  // What the Collections tree should reveal, by id, so a rename is followed.
  const [revealItem, setRevealItem] = useState<CollectionRevealTarget | null>(null);
  // Identity-stable: it sits in the Sidebar's reveal effect deps, where a fresh
  // arrow per render would re-run that effect on every render.
  const onRevealed = useCallback(() => setRevealItem(null), []);
  const openCollectionsAt = useCallback((item: CollectionRevealTarget) => {
    setRevealItem(item);
    setPanel('collections');
  }, []);

  const explore = useExploreBrowse(
    panel === 'explore',
    target ? { name: target.name, at: target.position } : null,
  );

  useDrawerEscape(panel !== null, () => {
    if (panel === 'explore') explore.clear();
    setPanel(null);
  });

  // Opening a drawer keeps the map where the user left it — unless the drawer
  // lands on the selected location, which is then panned sideways into the
  // middle of the map still in view. Only on opening: what the drawer itself
  // picks afterwards flies the map on its own terms.
  const targetRef = useRef(target);
  targetRef.current = target;
  useEffect(() => {
    const at = targetRef.current?.position;
    if (!map || !panel || !at) return;
    // Settings is lazy-loaded, so on its first opening the drawer appears a
    // few frames after the state says it is open; look for it for up to ~1 s.
    let frame = 0;
    let tries = 60;
    const place = () => {
      const drawer = document.querySelector(DRAWER[panel]);
      if (!drawer) {
        if (--tries > 0) frame = requestAnimationFrame(place);
        return;
      }
      const box = drawer.getBoundingClientRect();
      const view = map.getContainer().getBoundingClientRect();
      const point = map.project([at.lng, at.lat]);
      const x = view.left + point.x;
      const y = view.top + point.y;
      const clearance = 56;
      if (y < box.top || y > box.bottom) return;
      if (x < box.left - clearance || x > box.right + clearance) return;
      const coversLeft = box.left - view.left < view.right - box.right;
      const freeFrom = coversLeft ? box.right : view.left;
      const freeTo = coversLeft ? view.right : box.left;
      map.panBy([x - (freeFrom + freeTo) / 2, 0]);
    };
    frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [map, panel]);

  return {
    panel,
    /** One of the two drawers anchored top-left, where the potential bar also lives. */
    leftOpen: panel === 'collections' || panel === 'explore',
    toggle,
    close,
    settingsSection,
    openSettings,
    toggleSettings,
    statusAlerts,
    revealItem,
    /** Point an open Collections at a record, without opening it. */
    reveal: setRevealItem,
    onRevealed,
    openCollectionsAt,
    explore,
  };
}

export type Panels = ReturnType<typeof usePanels>;
