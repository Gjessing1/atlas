/**
 * The numbered Explore results on the map, shared by web and Android.
 *
 * They belong to the open panel, and stay for as long as the card of a result picked from
 * them is open. Once that card changes subject or closes, the browse is over.
 */

import { clampExploreRadiusM, haversineM, type LatLng, type SearchResult } from '@atlas/core';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { ExploreArea } from './useExplore.js';

export interface ExploreBrowse {
  results: SearchResult[];
  setResults: (results: SearchResult[]) => void;
  /** This result's card is being opened: keep the rest of the set beside it. */
  keepFor: (result: SearchResult) => void;
  /** No card holds the set any longer; the panel may still. */
  release: () => void;
  /** Take the results off the map. */
  clear: () => void;
}

const placeKey = (name: string, at: LatLng) => `${name}/${at.lat.toFixed(6)}/${at.lng.toFixed(6)}`;

/** `open`: the Explore panel is up. `card`: the place whose card is open. */
export function useExploreBrowse(
  open: boolean,
  card: { name?: string; at: LatLng } | null,
): ExploreBrowse {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selection, setSelection] = useState<string | null>(null);
  const cardKey = card?.name ? placeKey(card.name, card.at) : null;

  useEffect(() => {
    if (!selection || cardKey === selection) return;
    setSelection(null);
    setResults([]);
  }, [cardKey, selection]);
  // Something else can replace the panel without its own close button being pressed.
  useEffect(() => {
    if (!open && selection === null) {
      setResults((current) => (current.length > 0 ? [] : current));
    }
  }, [open, selection]);

  const keepFor = useCallback(
    (result: SearchResult) => setSelection(placeKey(result.name, result.position)),
    [],
  );
  const release = useCallback(() => setSelection(null), []);
  const clear = useCallback(() => {
    setSelection(null);
    setResults([]);
  }, []);
  return { results, setResults, keepFor, release, clear };
}

/** The circle Explore searches for a viewport: its middle, out to its north-east corner. */
export function exploreAreaOf(bbox: readonly [number, number, number, number]): ExploreArea {
  const [west, south, east, north] = bbox;
  const center = { lat: (south + north) / 2, lng: (west + east) / 2 };
  return { center, radiusM: clampExploreRadiusM(haversineM(center, { lat: north, lng: east })) };
}

/** The viewport's Explore area, for telling whether the results shown are stale. */
export function useExploreArea(
  viewport: { bbox: readonly [number, number, number, number] } | null,
): ExploreArea | null {
  return useMemo(() => (viewport ? exploreAreaOf(viewport.bbox) : null), [viewport]);
}
