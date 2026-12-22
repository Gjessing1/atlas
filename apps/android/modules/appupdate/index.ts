import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

/** What Android's installer did with a committed update session. */
export type InstallStatus = 'pendingUser' | 'success' | 'cancelled' | 'failed';

interface AppUpdateNativeModule {
  forgetLaunchLink(): void;
  canInstall(): boolean;
  openInstallSettings(): boolean;
  install(url: string, bytes: number, sha256: string | null): Promise<void>;
  addListener(
    event: 'onDownloadProgress',
    listener: (payload: { bytesDone: number; bytesTotal: number }) => void,
  ): EventSubscription;
  addListener(
    event: 'onInstallStatus',
    listener: (payload: { status: InstallStatus; message: string | null }) => void,
  ): EventSubscription;
}

/**
 * In-app APK install (download, verify, hand to Android's package installer).
 * Null in binaries that predate the module — those fall back to opening the
 * APK URL in the browser — and in unit tests.
 */
const Native = requireOptionalNativeModule<AppUpdateNativeModule>('AtlasAppUpdate');

export function inAppInstallSupported(): boolean {
  return Native != null;
}

/** Whether the user has allowed Atlas to install apps (Android 8+ asks once). */
export function canInstallUpdates(): boolean {
  try {
    return Native?.canInstall() === true;
  } catch {
    return false;
  }
}

/** Open Atlas's "Install unknown apps" switch in system settings. */
export function openInstallSettings(): boolean {
  try {
    return Native?.openInstallSettings() === true;
  } catch {
    return false;
  }
}

/**
 * Download the APK, check its size (and SHA-256 when known) and commit it to
 * an installer session. Resolves once committed; the outcome follows through
 * {@link addInstallStatusListener}. Rejects on a download/verify failure.
 */
export async function installUpdate(url: string, bytes: number, sha256?: string): Promise<void> {
  if (!Native) throw new Error('In-app install is not available in this build');
  await Native.install(url, bytes, sha256 ?? null);
}

export function addDownloadProgressListener(
  listener: (bytesDone: number, bytesTotal: number) => void,
): EventSubscription | null {
  return (
    Native?.addListener('onDownloadProgress', (p) => listener(p.bytesDone, p.bytesTotal)) ?? null
  );
}

export function addInstallStatusListener(
  listener: (status: InstallStatus, message: string | null) => void,
): EventSubscription | null {
  return Native?.addListener('onInstallStatus', (p) => listener(p.status, p.message)) ?? null;
}

/** Forget the link the app was opened with, so a restart does not open it again. */
export function forgetLaunchLink(): void {
  Native?.forgetLaunchLink();
}
