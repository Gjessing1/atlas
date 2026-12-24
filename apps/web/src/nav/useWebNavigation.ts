import { tr } from '@atlas/core';
import {
  useNavigationController,
  type NavController,
  type NavOriginFix,
  type NavPlatform,
} from '@atlas/app-hooks';
import {
  enrichPlannedResult,
  httpElevationProfile,
  httpNvdbCameras,
  httpNvdbLanes,
  httpNvdbLimits,
  httpRouteProvider,
  httpTraceTransport,
  httpTraceRouteTransport,
} from '@atlas/routing';
import { httpRoadWeather, httpTrafficClosures, trafficAwareRouteProvider } from '@atlas/traffic';
import { useMemo } from 'react';

import { keepAwake, speak, toPosition } from './browserPlatform.js';

/** Promisified single geolocation fix. */
function currentPosition(timeout: number): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error(tr('This browser has no geolocation')));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, (err) => reject(new Error(err.message)), {
      enableHighAccuracy: true,
      timeout,
    });
  });
}

/**
 * Device orientation as a compass heading, where the browser has one. Chrome
 * on Android delivers `deviceorientationabsolute` (magnetometer-fused, no
 * permission prompt); a desktop browser has no compass and simply never fires,
 * which is the honest outcome — the puck keeps its route-tangent fallback
 * rather than pretending. iOS Safari gates orientation behind a per-site
 * permission that needs a user gesture and publishes `webkitCompassHeading`
 * on the ordinary `deviceorientation` event. Other browsers use the absolute
 * event and expose no accuracy field.
 */
function watchFacing(onFacing: (deg: number, accuracyDeg: number | null) => void): () => void {
  const absoluteHandler = (event: DeviceOrientationEvent) => {
    if (!event.absolute || event.alpha == null) return;
    // alpha is the device's rotation from north (counter-clockwise); the
    // compass heading is its inverse, corrected for a rotated screen.
    const screenDeg = screen.orientation?.angle ?? 0;
    onFacing((360 - event.alpha + screenDeg) % 360, null);
  };
  const safariHandler = (event: DeviceOrientationEvent) => {
    const safari = event as DeviceOrientationEvent & {
      webkitCompassHeading?: number;
      webkitCompassAccuracy?: number;
    };
    if (typeof safari.webkitCompassHeading !== 'number') return;
    const accuracy = safari.webkitCompassAccuracy;
    onFacing(
      safari.webkitCompassHeading,
      typeof accuracy === 'number' && Number.isFinite(accuracy)
        ? accuracy >= 0
          ? accuracy
          : 90
        : null,
    );
  };
  window.addEventListener('deviceorientationabsolute', absoluteHandler as EventListener);
  window.addEventListener('deviceorientation', safariHandler as EventListener);
  return () => {
    window.removeEventListener('deviceorientationabsolute', absoluteHandler as EventListener);
    window.removeEventListener('deviceorientation', safariHandler as EventListener);
  };
}

/**
 * iOS Safari exposes orientation only after this is called directly from a
 * tap. Merely installing the listener is silent, so Start/Resume invokes this
 * seam before doing any asynchronous route work. Other browsers need nothing.
 */
function prepareFacing(): Promise<void> {
  if (!('DeviceOrientationEvent' in window)) return Promise.resolve();
  const ctor = DeviceOrientationEvent as typeof DeviceOrientationEvent & {
    requestPermission?: () => Promise<'granted' | 'denied'>;
  };
  if (typeof ctor.requestPermission !== 'function') return Promise.resolve();
  return ctor.requestPermission.call(ctor).then(() => undefined);
}

/**
 * Turn-by-turn navigation for the web: the browser half of the shared
 * navigation controller. Fixes come from the geolocation watch, prompts from
 * the Web Speech API, and routes from the server — the trip logic itself is
 * `useNavigationController`, which Android drives through the same seam.
 */
export function useWebNavigation(): NavController {
  const platform = useMemo<NavPlatform>(() => {
    const trafficClosures = httpTrafficClosures();
    const roadWeather = httpRoadWeather();
    const provider = trafficAwareRouteProvider(httpRouteProvider(), trafficClosures, roadWeather);
    const trace = httpTraceTransport();
    const elevation = httpElevationProfile();
    return {
      provider: {
        route: async (query, signal) => {
          const result = await provider.route(query, signal);
          return query.details
            ? enrichPlannedResult(result, query, trace, elevation, signal)
            : result;
        },
      },
      trafficClosures,
      roadWeather,
      trace,
      traceRoute: httpTraceRouteTransport(),
      nvdbLimits: httpNvdbLimits(),
      nvdbLanes: httpNvdbLanes(),
      nvdbCameras: httpNvdbCameras(),
      currentFix: async (timeoutMs): Promise<NavOriginFix> => {
        const geo = await currentPosition(timeoutMs);
        return { fix: toPosition(geo), atMs: geo.timestamp };
      },
      watchFixes: (onFix) => {
        const id = navigator.geolocation.watchPosition(
          (geo) => onFix(toPosition(geo), geo.timestamp),
          () => {
            // A transient watch error is not fatal; the next fix resumes.
          },
          { enableHighAccuracy: true },
        );
        return Promise.resolve(() => navigator.geolocation.clearWatch(id));
      },
      speak,
      stopSpeaking: () => {
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      },
      keepAwake,
      watchFacing,
      prepareFacing,
    };
  }, []);

  return useNavigationController(platform);
}
