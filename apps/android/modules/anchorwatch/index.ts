import type { AnchorAlarm, AnchorStatus } from '@atlas/navigation';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type { AnchorAlarm, AnchorStatus };

export interface AnchorCircle {
  lat: number;
  lng: number;
  /** 20–300 m. */
  radiusM: number;
}

/** What would keep the alarm from being heard or seen. Ask before the user goes to sleep. */
export interface AnchorReadiness {
  /** False: no alarm on the screen and no buttons to silence it. The sound still plays. */
  notifications: boolean;
  /** False (Android 14+): the alarm does not light the screen or show over the lock screen. */
  fullScreen: boolean;
  /** True is the bad answer: some phones end the watch at night to save power. */
  batteryOptimised: boolean;
  /** False: location is off, and `start` will refuse. */
  gps: boolean;
  /** True: battery saver is on and turns GPS off with the screen, so "position lost" will sound. */
  batterySaverStopsGps: boolean;
  /** True: the user has restricted Atlas in the background, which ends the watch. */
  backgroundRestricted: boolean;
}

export type AnchorSettings = 'notifications' | 'fullScreen' | 'battery' | 'location' | 'app';

interface AnchorWatchNativeModule {
  start(lat: number, lng: number, radiusM: number): Promise<void>;
  update(lat: number, lng: number, radiusM: number): Promise<void>;
  stop(): Promise<void>;
  silence(minutes: number): Promise<void>;
  acknowledgeEnded(): Promise<void>;
  testAlarm(): Promise<void>;
  alarmVolume(): { level: number; max: number };
  status(): AnchorStatus | null;
  readiness(): AnchorReadiness;
  openSettings(which: AnchorSettings): void;
  addListener(
    event: 'onStatus',
    listener: (event: { status: AnchorStatus | null }) => void,
  ): { remove(): void };
}

const native = requireOptionalNativeModule<AnchorWatchNativeModule>('AtlasAnchorWatch');

/**
 * The anchor alarm (docs/BOAT.md B14–B18). The watch runs in a native foreground service and goes on
 * with the screen off, the app swiped away or this JavaScript gone; everything here only gives it
 * orders and asks how it is.
 */
export interface AnchorWatchApi {
  /**
   * Resolves once the watch is really on. Rejects, with a message that can be shown, without
   * permission for precise location, with location turned off, or from the background. Replaces a
   * watch that is already running.
   */
  start(circle: AnchorCircle): Promise<void>;
  /** Move the point or change the radius; dragging is then judged afresh. */
  update(circle: AnchorCircle): Promise<void>;
  stop(): Promise<void>;
  /** Quiet the alarm that is raised (up to 30 min). With none raised it does nothing. */
  silence(minutes: number): Promise<void>;
  /** The user has been told that the system ended the watch. */
  acknowledgeEnded(): Promise<void>;
  /** The real alarm for about 3 s. Resolves when it is over. */
  testAlarm(): Promise<void>;
  /** `level` is 0 when the phone is set to mute alarms too. */
  alarmVolume(): { level: number; max: number };
  /** Null when no watch is on and none was ended behind the user's back. */
  status(): AnchorStatus | null;
  readiness(): AnchorReadiness;
  /** Open the system switch behind a `readiness` answer. */
  openSettings(which: AnchorSettings): void;
  /** Called at most about once a second; null when the watch is over. Returns the unsubscriber. */
  onStatus(listener: (status: AnchorStatus | null) => void): () => void;
}

function bridge(module: AnchorWatchNativeModule): AnchorWatchApi {
  return {
    start: ({ lat, lng, radiusM }) => module.start(lat, lng, radiusM),
    update: ({ lat, lng, radiusM }) => module.update(lat, lng, radiusM),
    stop: () => module.stop(),
    silence: (minutes) => module.silence(minutes),
    acknowledgeEnded: () => module.acknowledgeEnded(),
    testAlarm: () => module.testAlarm(),
    alarmVolume: () => module.alarmVolume(),
    status: () => module.status(),
    readiness: () => module.readiness(),
    openSettings: (which) => module.openSettings(which),
    onStatus: (listener) => {
      const subscription = module.addListener('onStatus', (event) => listener(event.status));
      return () => subscription.remove();
    },
  };
}

/** Null in app builds that predate the native module (and in unit tests). */
export const AnchorWatch: AnchorWatchApi | null = native ? bridge(native) : null;
