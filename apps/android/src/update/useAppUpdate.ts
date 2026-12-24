import { tr } from '@atlas/core';
import type { AppVersionResponse } from '@atlas/core';
import * as Application from 'expo-application';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import {
  addDownloadProgressListener,
  addInstallStatusListener,
  canInstallUpdates,
  inAppInstallSupported,
  installUpdate,
  openInstallSettings,
} from '../../modules/appupdate';
import { useServerOrigin } from '../serverOrigin';

/**
 * Where an in-app APK update is:
 * - `idle` — nothing running (an update may be on offer)
 * - `permission` — waiting for the user to allow "Install unknown apps"
 * - `downloading` — fetching the APK (see `progress`)
 * - `installing` — handed to Android; its "Update this app?" screen is next
 * - `error` — the last attempt failed (see `error`); tapping Update retries
 */
export type AppUpdatePhase = 'idle' | 'permission' | 'downloading' | 'installing' | 'error';

export interface AppUpdateState {
  /** Installed versionName/versionCode, for display. */
  current: string;
  /** Newer build published on the server, if any. */
  update: AppVersionResponse | null;
  phase: AppUpdatePhase;
  /** Download progress 0–1 while `downloading`. */
  progress: number;
  error: string | null;
  /**
   * Download and install the update inside Atlas. Binaries without the native
   * installer module open the APK URL in the browser instead.
   */
  download: () => void;
}

/**
 * Self-update check against the server's /api/app/version (an APK published
 * to `<dataDir>/app/` by infrastructure/packs/publish-apk.sh). Visible only
 * when the server has a build with a higher versionCode than this install.
 */
export function useAppUpdate(): AppUpdateState {
  const serverOrigin = useServerOrigin();
  const [update, setUpdate] = useState<AppVersionResponse | null>(null);
  const [phase, setPhase] = useState<AppUpdatePhase>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    let cancelled = false;
    fetch(`${serverOrigin}/api/app/version`, { signal: AbortSignal.timeout(5000) })
      .then((res) => (res.ok ? (res.json() as Promise<AppVersionResponse>) : null))
      .then((info) => {
        if (cancelled || !info) return;
        const installed = Number(Application.nativeBuildVersion ?? '0');
        if (info.versionCode > installed) setUpdate(info);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [serverOrigin]);

  useEffect(() => {
    const progressSub = addDownloadProgressListener((done, total) => {
      setProgress(total > 0 ? done / total : 0);
    });
    const statusSub = addInstallStatusListener((status, message) => {
      // `success` ends this process as Android replaces the app; nothing to show.
      if (status === 'cancelled') setPhase('idle');
      else if (status === 'failed') {
        setError(message ?? tr('Install failed'));
        setPhase('error');
      }
    });
    return () => {
      progressSub?.remove();
      statusSub?.remove();
    };
  }, []);

  const start = useCallback(() => {
    if (!update) return;
    setError(null);
    setProgress(0);
    setPhase('downloading');
    installUpdate(`${serverOrigin}${update.apkUrl}`, update.bytes, update.sha256).then(
      () => setPhase('installing'),
      (err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
        setPhase('error');
      },
    );
  }, [update, serverOrigin]);

  // Back from the "Install unknown apps" screen: carry on if it was allowed.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && phaseRef.current === 'permission' && canInstallUpdates()) start();
    });
    return () => sub.remove();
  }, [start]);

  const download = useCallback(() => {
    if (!update) return;
    if (phase === 'downloading' || phase === 'installing') return;
    if (!inAppInstallSupported()) {
      void Linking.openURL(`${serverOrigin}${update.apkUrl}`);
      return;
    }
    if (canInstallUpdates()) {
      start();
      return;
    }
    setPhase('permission');
    if (!openInstallSettings()) {
      setError(tr('Android settings did not open; allow Atlas to install apps there'));
      setPhase('error');
    }
  }, [update, phase, serverOrigin, start]);

  return {
    current: `${Application.nativeApplicationVersion ?? '?'} (${Application.nativeBuildVersion ?? '?'})`,
    update,
    phase,
    progress,
    error,
    download,
  };
}
