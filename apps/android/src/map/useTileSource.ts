import { bboxContains, isTileCoverage, tileCoverageContains, type LatLng } from '@atlas/core';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { LocalPack } from '../regions/packs';

/** Device-local preferences — `local.` keys never sync (see CLAUDE.md). */
const ONLINE_TILES_SETTING = 'local.map.online-tiles';
const OFFLINE_BADGE_SETTING = 'local.map.offline-badge';

export interface TileSourceSettings {
  status: string;
  getSetting: (key: string) => Promise<string | null>;
  setSetting: (key: string, value: string) => void;
}

export interface TileSource {
  /**
   * The downloaded pack whose basemap covers what the map is looking at, or
   * undefined when none does (nothing downloaded, or the view has left the
   * downloaded area — where pack tiles would draw a blank map).
   */
  coveringPack: LocalPack | undefined;
  /**
   * Whether `coveringPack` actually holds tiles under the view. False where
   * the pack's rectangle overhangs its region's border (Värmland inside the
   * Østlandet box): its tiles there are blank, so the map streams instead
   * whenever the server answers, and uses the pack only when it does not.
   */
  packHasTiles: boolean;
  /**
   * Stream tiles from the server even where a pack covers the view — the way
   * out for a pack the user knows is stale. Off by default.
   */
  preferOnline: boolean;
  setPreferOnline: (value: boolean) => void;
  /**
   * Whether the map corner shows the offline-tiles badge. On by default — it
   * is a small icon, and knowing the map is drawing from disk explains a stale
   * or label-less basemap — but it is pure status, so it can be switched off.
   */
  showOfflineBadge: boolean;
  setShowOfflineBadge: (value: boolean) => void;
}

/**
 * Whether a pack's basemap holds the region at `point`, not merely its
 * rectangle. A pack built before coverage existed has only the rectangle to
 * go on, and keeps claiming it — the behaviour it always had.
 */
export function packHoldsTiles(pack: LocalPack, point: LatLng): boolean {
  const coverage = pack.manifest.coverage;
  if (!isTileCoverage(coverage)) return bboxContains(pack.manifest.bbox, point);
  return tileCoverageContains(coverage, point);
}

/**
 * The downloaded pack that can draw `center` on its own. Assets (glyphs
 * and sprites) count as much as the tiles do: without them the offline style
 * renders a map with no labels or icons, which is worse than streaming.
 *
 * Among the packs whose rectangle contains the view, one that actually holds
 * tiles there wins — Oslo and Østlandet overlap, and either may be the one
 * whose region reaches a given border cell. Failing that, the first rectangle
 * match is still returned: offline, a pack with blank cells beside the border
 * is better than no map at all.
 */
export function packCoveringView(packs: LocalPack[], center: LatLng | null): LocalPack | undefined {
  if (!center) return undefined;
  const drawable = packs.filter(
    (pack) =>
      pack.manifest.files.basemap &&
      pack.manifest.files.assets &&
      bboxContains(pack.manifest.bbox, center),
  );
  return drawable.find((pack) => packHoldsTiles(pack, center)) ?? drawable[0];
}

/**
 * Which tiles the map should draw. Downloaded tiles win over streamed ones
 * wherever a pack covers the view: the basemap changes slowly, the user chose
 * when to download it, and re-streaming tiles already on disk spends mobile
 * data and battery for nothing. Only the basemap is decided here — search,
 * routing, elevation, weather and transit stay online-first, because those are
 * what actually benefit from being connected.
 */
export function useTileSource(
  settings: TileSourceSettings,
  packs: LocalPack[],
  center: LatLng | null,
): TileSource {
  const { status, getSetting, setSetting } = settings;
  const [preferOnline, setPreferOnlineState] = useState(false);
  const [showOfflineBadge, setShowOfflineBadgeState] = useState(true);

  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    void getSetting(ONLINE_TILES_SETTING).then((raw) => {
      if (!cancelled && raw != null) setPreferOnlineState(raw === 'true');
    });
    void getSetting(OFFLINE_BADGE_SETTING).then((raw) => {
      if (!cancelled && raw != null) setShowOfflineBadgeState(raw !== 'false');
    });
    return () => {
      cancelled = true;
    };
  }, [status, getSetting]);

  const setPreferOnline = useCallback(
    (value: boolean) => {
      setPreferOnlineState(value);
      setSetting(ONLINE_TILES_SETTING, String(value));
    },
    [setSetting],
  );

  const setShowOfflineBadge = useCallback(
    (value: boolean) => {
      setShowOfflineBadgeState(value);
      setSetting(OFFLINE_BADGE_SETTING, String(value));
    },
    [setSetting],
  );

  const coveringPack = useMemo(() => packCoveringView(packs, center), [packs, center]);
  const packHasTiles = Boolean(coveringPack && center && packHoldsTiles(coveringPack, center));
  return {
    coveringPack,
    packHasTiles,
    preferOnline,
    setPreferOnline,
    showOfflineBadge,
    setShowOfflineBadge,
  };
}
