import {
  atlasShareUrl,
  placeTargetTitle,
  savedPlaceAt,
  shareFormats,
  type LatLng,
  type ShareFormat,
} from '@atlas/core';
import type { PlaceRecord } from '@atlas/storage';
import type maplibregl from 'maplibre-gl';
import { useCallback, useMemo, useState } from 'react';

import type { UserData } from '../storage/useUserData.js';
import type { PlaceSelection } from './usePlaceSelection.js';

/**
 * Carry out whichever format the card's chooser produced (the list itself is
 * `shareFormats`, shared with Android).
 *
 * 'send' prefers the OS share sheet where the browser has one — that is what
 * puts the location into the recipient's messaging and maps apps rather than
 * into a page only Atlas users can open. Without one, or when it fails for
 * any reason other than being dismissed, the same text goes to the clipboard
 * so the user still gets something they can paste.
 */
async function share(format: ShareFormat): Promise<'shared' | 'copied'> {
  if (format.action === 'send' && navigator.share) {
    try {
      await navigator.share({ title: format.title, text: format.payload });
      return 'shared';
    } catch (err) {
      // A dismissed share sheet is not a failure — say nothing and stop.
      if (err instanceof DOMException && err.name === 'AbortError') return 'shared';
    }
  }
  await navigator.clipboard.writeText(format.payload);
  return 'copied';
}

/** Saving, editing and sharing what the place card is showing. */
export function usePlaceActions(
  map: maplibregl.Map | null,
  data: UserData,
  selection: PlaceSelection,
) {
  const { places, savePlace } = data;
  const { target } = selection;
  // By id, so a rename or a delete elsewhere — here, or on another device mid-edit — is
  // followed: a deleted place closes the editor instead of leaving a stale copy in it.
  const [editId, setEditId] = useState<string | null>(null);
  const editing = useMemo(
    () => (editId ? (places.find((place) => place.id === editId) ?? null) : null),
    [editId, places],
  );
  const closeEditor = useCallback(() => setEditId(null), []);

  // The saved place *at* the card's spot, if any — so a POI the user already
  // saved offers "★ Saved" rather than a second, duplicate entry.
  const saved = useMemo(
    () => (target ? savedPlaceAt(places, target.position) : undefined),
    [target, places],
  );

  const save = useCallback(() => {
    if (!target) return;
    const name = placeTargetTitle(target);
    // A bare pin has no name to save — `placeTargetTitle` falls back to its
    // coordinates, which is not what the user would have called it. Saving is
    // still what they asked for, so it happens either way; the editor then
    // opens on the new place so naming it is the next keystroke rather than a
    // hunt through the sidebar. Anything that arrived with a name (a POI, a
    // search hit, a spot) is already called the right thing and is left alone.
    const needsName = !target.name?.trim();
    void savePlace({
      name,
      lat: target.position.lat,
      lng: target.position.lng,
      address: target.source === 'search' ? target.address : undefined,
      // What kind of place it is, as the card said: the library row shows it.
      category: target.kind,
    }).then((place) => {
      if (place && needsName) setEditId(place.id);
    });
    // No sidebar pop-open: the button flipping to "Edit" is the confirmation,
    // and the sidebar would slide in over the card the user is still reading.
  }, [target, savePlace]);

  // A link to this exact spot, independent of where the camera happens to sit
  // (the address bar's hash follows the map, which is not what "share this
  // place" means).
  const linkTo = useCallback(
    (at: LatLng) =>
      atlasShareUrl(
        `${window.location.origin}${window.location.pathname}`,
        at,
        Math.max(map?.getZoom() ?? 14, 14),
      ),
    [map],
  );
  const shareUrl = useCallback(
    () => (target ? linkTo(target.position) : window.location.href),
    [target, linkTo],
  );
  // A place row's Share: its Atlas link, sent the way the card's Atlas link option sends it.
  const sharePlace = useCallback(
    (place: PlaceRecord) => {
      const point = { lat: place.lat, lng: place.lng };
      const link = shareFormats(point, place.name, linkTo(point)).find(
        (format) => format.key === 'link',
      );
      return link ? share(link) : Promise.resolve<'copied'>('copied');
    },
    [linkTo],
  );

  return { saved, save, editing, edit: setEditId, closeEditor, share, shareUrl, sharePlace };
}

export type PlaceActions = ReturnType<typeof usePlaceActions>;
