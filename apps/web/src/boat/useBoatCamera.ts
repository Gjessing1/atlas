import type { BoatController } from '@atlas/app-hooks';
import { FOLLOW_CAMERA_EASE_MS } from '@atlas/navigation';
import type maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** What the panel covers, in px from the map's own edges. */
export interface BoatInset {
  left: number;
  bottom: number;
}

const NO_INSET: BoatInset = { left: 0, bottom: 0 };
/** How far down the open map the boat sits: below the middle with the course up. */
const AHEAD = 0.68;
/** Ten minutes at cruising speed fit on the screen here. */
const START_ZOOM = 13;
/** A view already somewhere in this range is one the user chose. */
const KEEP_ZOOM = { min: 11.5, max: 17 };
/** Closer than this the chart is a blur: Kartverket draws nothing finer. */
const MOB_ZOOM = { min: 10, max: 15.5 };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The zoom that puts `distanceM` on `px` pixels, in steps so it holds still between them. */
export function zoomForDistance(distanceM: number, px: number, lat: number): number {
  const metresPerPx = 78_271.517 * Math.cos((lat * Math.PI) / 180);
  const zoom = Math.log2((metresPerPx * px) / Math.max(distanceM, 1));
  return clamp(Math.floor(zoom * 2) / 2, MOB_ZOOM.min, MOB_ZOOM.max);
}

/** Measures the boat panel, which stands beside the map or below it by the screen's shape. */
export function useBoatInset(): { inset: BoatInset; panelRef: (el: HTMLElement | null) => void } {
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [inset, setInset] = useState(NO_INSET);
  useLayoutEffect(() => {
    if (!panel) {
      setInset(NO_INSET);
      return;
    }
    const measure = () => {
      const host = panel.offsetParent?.getBoundingClientRect();
      if (!host) return;
      const box = panel.getBoundingClientRect();
      const beside = getComputedStyle(panel).getPropertyValue('--boat-beside').trim() === '1';
      const next = beside
        ? { left: Math.round(box.right - host.left), bottom: 0 }
        : { left: 0, bottom: Math.round(host.bottom - box.top) };
      setInset((now) => (now.left === next.left && now.bottom === next.bottom ? now : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [panel]);
  return { inset, panelRef: setPanel };
}

export interface BoatCamera {
  /** The user has panned away; `recentre` brings the boat back. */
  freed: boolean;
  recentre: () => void;
  zoomBy: (step: 1 | -1) => void;
}

/**
 * Keeps the boat in the open part of the map: below the middle with the course
 * up, in the middle with north up. A pan frees the map (B8). Zooming does not:
 * it is the commonest thing done to a chart under way.
 */
export function useBoatCamera(
  map: maplibregl.Map | null,
  boat: Pick<BoatController, 'phase' | 'fix' | 'mapBearing' | 'orientation' | 'mob'>,
  inset: BoatInset,
): BoatCamera {
  const { phase, fix, mapBearing, orientation, mob } = boat;
  const on = phase === 'on';
  const [freed, setFreed] = useState(false);
  /** Bumped to move the camera now instead of on the next fix. */
  const [nudge, setNudge] = useState(0);
  /** Two fingers or a wheel are at work; a camera move now would take the gesture away. */
  const busy = useRef(false);
  const wantedZoom = useRef<number | null>(null);
  /** A zoom of the user's own ends the automatic one on the way back to a person. */
  const ownZoom = useRef(false);
  const settled = useRef(false);

  const marked = mob !== null;
  useEffect(() => {
    settled.current = false;
    ownZoom.current = false;
    wantedZoom.current = null;
    setFreed(false);
  }, [on, marked]);

  useEffect(() => {
    if (!map || !on) return;
    const free = (event: { originalEvent?: unknown }) => {
      const touches = (event.originalEvent as TouchEvent | undefined)?.touches;
      // A pinch drags the map a little as well.
      if (event.originalEvent && (touches?.length ?? 1) < 2) setFreed(true);
    };
    const zooming = (event: { originalEvent?: unknown }) => {
      if (!event.originalEvent) return;
      busy.current = true;
      ownZoom.current = true;
      wantedZoom.current = null;
    };
    const rest = () => {
      busy.current = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.key.startsWith('Arrow') || event.defaultPrevented) return;
      const from = event.target instanceof Element ? event.target : null;
      if (!from?.closest('input, textarea, select, button, a')) setFreed(true);
    };
    map.on('dragstart', free);
    map.on('rotatestart', free);
    map.on('zoomstart', zooming);
    map.on('moveend', rest);
    window.addEventListener('keydown', onKeyDown, true);
    // A wet two-finger zoom should not also turn the chart.
    map.touchZoomRotate.disableRotation();
    return () => {
      map.off('dragstart', free);
      map.off('rotatestart', free);
      map.off('zoomstart', zooming);
      map.off('moveend', rest);
      window.removeEventListener('keydown', onKeyDown, true);
      busy.current = false;
      // Gone already when the whole app unmounts.
      if (!map.style) return;
      map.touchZoomRotate.enableRotation();
      map.easeTo({ bearing: 0, pitch: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    };
  }, [map, on]);

  const mobDistanceM = mob?.distanceM ?? null;
  useEffect(() => {
    if (!map || !on || freed || !fix || busy.current) return;
    const { clientWidth, clientHeight } = map.getContainer();
    const width = clientWidth - inset.left;
    const height = clientHeight - inset.bottom;
    // A person may be in any direction, so then the boat stands in the middle.
    const down = orientation === 'course-up' && !marked ? AHEAD : 0.5;
    let zoom = wantedZoom.current;
    if (mobDistanceM !== null && !ownZoom.current) {
      zoom = zoomForDistance(mobDistanceM, Math.min(width, height) * 0.38, fix.lat);
    } else if (!settled.current && zoom === null) {
      const now = map.getZoom();
      if (now < KEEP_ZOOM.min || now > KEEP_ZOOM.max) zoom = START_ZOOM;
    }
    settled.current = true;
    if (zoom !== null) wantedZoom.current = zoom;
    map.easeTo({
      center: fix,
      ...(zoom === null ? {} : { zoom }),
      ...(mapBearing === null ? {} : { bearing: mapBearing }),
      pitch: 0,
      padding: {
        top: Math.max(0, (2 * down - 1) * height),
        right: 0,
        bottom: inset.bottom,
        left: inset.left,
      },
      duration: FOLLOW_CAMERA_EASE_MS,
      // Linear, so one second's move runs into the next.
      easing: (t) => t,
    });
  }, [map, on, freed, fix, mapBearing, orientation, inset, marked, mobDistanceM, nudge]);

  const recentre = useCallback(() => {
    setFreed(false);
    ownZoom.current = false;
    setNudge((n) => n + 1);
  }, []);
  const following = on && !freed && fix !== null;
  const zoomBy = useCallback(
    (step: 1 | -1) => {
      if (!map) return;
      const zoom = clamp(
        Math.round((wantedZoom.current ?? map.getZoom()) + step),
        map.getMinZoom(),
        map.getMaxZoom(),
      );
      ownZoom.current = true;
      if (!following) {
        map.easeTo({ zoom, duration: 300 });
        return;
      }
      wantedZoom.current = zoom;
      setNudge((n) => n + 1);
    },
    [map, following],
  );

  return { freed: freed && fix !== null, recentre, zoomBy };
}
