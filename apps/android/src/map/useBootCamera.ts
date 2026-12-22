import { decodeGeoLink, decodeMapLink, viewportBbox, type LatLng } from '@atlas/core';
import { planFromHash, type PotentialView, type StoredRoutePlan } from '@atlas/app-hooks';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, Linking } from 'react-native';
import type { RefObject } from 'react';

import { labelCellFor } from '../layers/useOverlayLabels';
import { DEFAULT_VIEW } from './MapScene';

/** Settings key for the persisted camera (device-local — `local.` never syncs). */
const CAMERA_SETTING = 'local.map.camera';
/** How long the camera must sit still before it is written back. */
const PERSIST_DEBOUNCE_MS = 800;

export interface MapView {
  center: LatLng;
  zoom: number;
}

export interface BootCameraSettings {
  status: string;
  getSetting: (key: string) => Promise<string | null>;
  setSetting: (key: string, value: string) => void;
}

export interface BootCamera {
  /**
   * Where the map should open. Null until resolved — the app holds at the
   * loading screen so the very first frame is already in the right place
   * (no flash of the default view before jumping).
   */
  initialView: MapView | null;
  /** Latest settled camera — feeds the search bias, share links and restyles. */
  viewRef: RefObject<MapView | null>;
  /** Rounded zoom, for controls that offer "zoom in to z14+" hints. */
  mapZoom: number;
  /** Snapped viewport key for on-map overlay labels (see labelCellFor). */
  labelCell: string | null;
  /**
   * The settled camera as a bbox — what the derived-potential surfaces are
   * prepared for. Derived rather than read off the map for the same reason
   * `labelCell` is: this binding exposes no `getVisibleBounds`.
   */
  mapViewport: PotentialView | null;
  /**
   * Where the map is looking, rounded to ~1 km. Coarse on purpose: it decides
   * which offline pack covers the view, and that answer must not re-render the
   * app on every pixel of a pan.
   */
  viewCenter: LatLng | null;
  onViewChange: (view: MapView) => void;
  /** Viewport bias for geocoding (web parity: SearchBox sends lat/lon). */
  getBias: () => Promise<LatLng | null>;
  /**
   * The route plan carried by a link — `undefined` until the launch URL has
   * been read, then the plan or null. Feeds `useRoutePlanPersistence`, whose
   * third state exists for exactly this: the launch URL arrives asynchronously
   * here, and the plan saved on the device must not win that race.
   */
  linkPlan: StoredRoutePlan | null | undefined;
}

/** Zoom for a `geo:` link that names a point but no `z=` — close enough to see the street. */
const GEO_LINK_ZOOM = 15;

/** What a link from outside asks the app to do, whichever dialect it came in. */
interface LinkIntent {
  /** Where to look; absent when the link is only text to search for. */
  view?: MapView;
  pin?: LatLng;
  /** The sender's name for `pin`. */
  label?: string;
  plan?: StoredRoutePlan | null;
  /** An address or place name another app handed over instead of a position. */
  query?: string;
}

/**
 * Read any link Android can deliver: an Atlas `#map=` link (https or `atlas:`),
 * or the `geo:` / `google.navigation:` hand-off other apps fire at whichever
 * map app is the default. Null when the URL is none of them.
 */
export function readLink(url: string): LinkIntent | null {
  const map = decodeMapLink(url);
  if (map) {
    return {
      view: { center: map.center, zoom: map.zoom },
      pin: map.pin,
      plan: map.route ? planFromHash(map.route) : null,
    };
  }
  const geo = decodeGeoLink(url);
  if (!geo) return null;
  if (geo.point) {
    return {
      view: { center: geo.point, zoom: geo.zoom ?? GEO_LINK_ZOOM },
      pin: geo.point,
      label: geo.label,
    };
  }
  return { query: geo.query };
}

/** What came with a link's pin. */
export interface LinkPin {
  label?: string;
  /** The zoom to fly to; absent for a launch link, whose view the map opens at. */
  zoom?: number;
  /** The link also carries a route plan, which is then what it is about. */
  withPlan: boolean;
}

/** Parse a persisted camera setting; null when absent or malformed. */
export function parseCameraSetting(raw: string | null): MapView | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { lat?: number; lng?: number; zoom?: number };
    if (![v.lat, v.lng, v.zoom].every((n) => typeof n === 'number' && Number.isFinite(n)))
      return null;
    return { center: { lat: v.lat!, lng: v.lng! }, zoom: v.zoom! };
  } catch {
    return null;
  }
}

/**
 * Decides where the map opens, keeps track of where it is now, and remembers
 * that for next launch.
 *
 * A launch link (a shared https link, an `atlas:` deep link, or another app's
 * `geo:` hand-off) always wins over the persisted view: someone who tapped a
 * link to a place means to see that place. Links arriving while the app is
 * already running fly there instead. Either way a pin in the link is handed to
 * `onLinkPin` so the app can show its card, a route plan in it is published as
 * `linkPlan`, and a link that is only an address goes to `onLinkQuery` — the
 * map stays where it was, because nothing yet knows where that address is.
 */
export function useBootCamera(
  settings: BootCameraSettings,
  cameraRef: RefObject<CameraRef | null>,
  onLinkPin: (pin: LatLng, link: LinkPin) => void,
  onLinkQuery?: (query: string) => void,
): BootCamera {
  const { status, getSetting, setSetting } = settings;
  const [initialView, setInitialView] = useState<MapView | null>(null);
  const [mapZoom, setMapZoom] = useState(DEFAULT_VIEW.zoom);
  const [labelCell, setLabelCell] = useState<string | null>(null);
  const [mapViewport, setMapViewport] = useState<PotentialView | null>(null);
  const [viewCenter, setViewCenter] = useState<LatLng | null>(null);
  const [linkPlan, setLinkPlan] = useState<StoredRoutePlan | null | undefined>(undefined);
  const viewRef = useRef<MapView | null>(null);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Through a ref: the deep-link subscription is set up once, and must not be
  // torn down and rebuilt whenever the app re-renders with a fresh callback.
  const onLinkPinRef = useRef(onLinkPin);
  onLinkPinRef.current = onLinkPin;
  const onLinkQueryRef = useRef(onLinkQuery);
  onLinkQueryRef.current = onLinkQuery;

  // Resolve the boot camera once storage has settled.
  useEffect(() => {
    if (status === 'loading' || initialView !== null) return;
    let cancelled = false;
    void (async () => {
      const url = (await Linking.getInitialURL().catch(() => null)) ?? '';
      const launch = readLink(url);
      if (cancelled) return;
      // Always resolved, link or not: `undefined` is what holds the saved plan
      // back, so leaving it unset on the no-link path would strand the planner.
      setLinkPlan(launch?.plan ?? null);
      if (launch?.query) onLinkQueryRef.current?.(launch.query);
      if (launch?.view) {
        setInitialView(launch.view);
        if (launch.pin) {
          onLinkPinRef.current(launch.pin, {
            label: launch.label,
            withPlan: Boolean(launch.plan),
          });
        }
        return;
      }
      const saved = parseCameraSetting(await getSetting(CAMERA_SETTING));
      if (!cancelled) setInitialView(saved ?? DEFAULT_VIEW);
    })();
    return () => {
      cancelled = true;
    };
  }, [status, initialView, getSetting]);

  // Links arriving while the app is running: fly there, pin included.
  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => {
      const link = readLink(url);
      if (!link) return;
      if (link.query) onLinkQueryRef.current?.(link.query);
      const view = link.view;
      if (!view) return;
      // Only when the link carries one: a plain place link says nothing about
      // the plan the user has open, so it must not close it.
      if (link.plan) setLinkPlan(link.plan);
      // The pin's card covers part of the map, so its owner frames the pin.
      if (link.pin) {
        onLinkPinRef.current(link.pin, {
          label: link.label,
          zoom: view.zoom,
          withPlan: Boolean(link.plan),
        });
        return;
      }
      cameraRef.current?.flyTo({
        center: [view.center.lng, view.center.lat],
        zoom: view.zoom,
        duration: 900,
      });
    });
    return () => sub.remove();
  }, [cameraRef]);

  // Track the settled camera and persist it (debounced) as the boot view.
  const onViewChange = useCallback(
    (view: MapView) => {
      viewRef.current = view;
      setMapZoom(Math.round(view.zoom));
      setLabelCell(labelCellFor(view.center, view.zoom, Dimensions.get('window')));
      setMapViewport({
        bbox: viewportBbox(view.center, view.zoom, Dimensions.get('window')),
        zoom: view.zoom,
      });
      const lat = Math.round(view.center.lat * 100) / 100;
      const lng = Math.round(view.center.lng * 100) / 100;
      setViewCenter((prev) => (prev && prev.lat === lat && prev.lng === lng ? prev : { lat, lng }));
      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(() => {
        setSetting(
          CAMERA_SETTING,
          JSON.stringify({
            lat: Number(view.center.lat.toFixed(5)),
            lng: Number(view.center.lng.toFixed(5)),
            zoom: Number(view.zoom.toFixed(2)),
          }),
        );
      }, PERSIST_DEBOUNCE_MS);
    },
    [setSetting],
  );

  const getBias = useCallback(async () => viewRef.current?.center ?? null, []);

  return {
    initialView,
    viewRef,
    mapZoom,
    labelCell,
    mapViewport,
    viewCenter,
    onViewChange,
    getBias,
    linkPlan,
  };
}
