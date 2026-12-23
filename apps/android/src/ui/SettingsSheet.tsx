import {
  fmtClock,
  fmtDistanceM,
  isImageryPack,
  layersForProfile,
  mapProfile,
  MAP_PROFILE_ICONS,
  MAP_PROFILES,
  MAX_CUSTOM_PROFILES,
  MAX_NAV_WIDGETS,
  MAX_PROFILE_LABEL,
  type MapProfileIcon,
  NAV_WIDGETS,
  packFileEntries,
  settingsSectionsFor,
  type RegionPackManifest,
  type SettingsSectionId,
} from '@atlas/core';
import type { AtlasStorage } from '@atlas/storage';
import { describeStorageUnavailable } from '@atlas/storage';
import {
  alertsSummary,
  groupUpstreams,
  overallSummary,
  statusAlerts,
  sweepSummary,
  upstreamDetail,
  useStatus,
  type MapStyleEditorController,
  type MapProfilePreferencesController,
  type NavPrefsController,
  type VehicleProfileController,
  type RegionPackJobsController,
  type StorageAvailability,
  type ThemeModeController,
  type TransitPreferencesController,
  type TransferMonitor,
  useTransferActive,
} from '@atlas/app-hooks';
import type { UpstreamHealth } from '@atlas/core';
import { formatLogDuration } from '@atlas/navigation';
import {
  lookupVehicleRegistry,
  normalizePlate,
  registryAppliedNote,
  registrySummary,
  vehicleFromRegistry,
} from '@atlas/routing';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Pressable } from './Pressable';

import type { TileSource } from '../map/useTileSource';
import type { OverlaysController } from '../layers/useOverlays';
import { packJobAction, packJobLabel } from '../regions/downloads';
import type { LocalPack } from '../regions/packs';
import { deletePack, fetchAvailableRegions } from '../regions/packs';
import type { NavPipController } from '../nav/useNavigationPip';
import type { NavDiagnosticTrip } from '../nav/diagnostics';
import type { NavigationDiagnosticsController } from '../nav/useNavigationDiagnostics';
import type { OfflinePrefsController } from '../regions/useOfflinePrefs';
import type { PackDownloadsController } from '../regions/usePackDownloads';
import { closeEngine } from '../routing/offlineRouting';
import { defaultServerOrigin, setServerOrigin, useServerOrigin } from '../serverOrigin';
import type { SyncState } from '../sync/useSync';
import type { GarminState } from '@atlas/app-hooks';
import { useAppUpdate } from '../update/useAppUpdate';
import { JS_VERSION, useOtaUpdate } from '../update/useOtaUpdate';
import { BottomSheet } from './BottomSheet';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import { LayersContent } from './LayersSheet';
import { mapProfileIcon } from './modeIcons';
import { theme } from './theme';
import { TransferProgress } from './TransferProgress';

const STATUS_LABEL: Record<SyncState['status'], string> = {
  unavailable: 'Server has no accounts configured',
  signedOut: 'Signed out',
  idle: 'Synced',
  syncing: 'Syncing…',
  offline: 'Offline — will retry',
  authExpired: 'Session expired',
  error: 'Sync error',
};

/**
 * Password rotation, kept collapsed until asked for — it is rare, and the
 * common case (checking sync status) should not be buried under a form. Web's
 * twin, down to the warning about other devices.
 */
function ChangePasswordForm({ sync }: { sync: SyncState }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (!open) {
    return (
      <Pressable onPress={() => setOpen(true)} testID="change-password-open">
        <Text style={styles.linkAction}>Change password</Text>
        {done ? <Text style={styles.muted}>Password changed.</Text> : null}
      </Pressable>
    );
  }

  const submit = () => {
    if (!current || !next || busy) return;
    setBusy(true);
    setProblem(null);
    void sync.changePassword(current, next).then((err) => {
      setBusy(false);
      setProblem(err);
      if (!err) {
        setDone(true);
        setCurrent('');
        setNext('');
        setOpen(false);
      }
    });
  };

  return (
    <View style={styles.subForm}>
      <TextInput
        style={styles.input}
        placeholder="Current password"
        secureTextEntry
        value={current}
        onChangeText={setCurrent}
        testID="current-password"
      />
      <TextInput
        style={styles.input}
        placeholder="New password (min 8 characters)"
        secureTextEntry
        value={next}
        onChangeText={setNext}
        testID="new-password"
      />
      <Text style={styles.muted}>Your other devices will be signed out.</Text>
      {problem ? <Text style={styles.error}>{problem}</Text> : null}
      <View style={styles.buttonRow}>
        <Pressable
          style={[styles.button, busy && styles.buttonDisabled]}
          disabled={busy}
          onPress={submit}
          testID="change-password-submit"
        >
          <Text style={styles.buttonText}>Change password</Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.buttonQuiet]}
          disabled={busy}
          onPress={() => setOpen(false)}
        >
          <Text style={styles.buttonQuietText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Account deletion: server-side data only, behind the password *and* a typed
 * confirmation. Local places and tracks survive — the app just goes back to
 * anonymous local-only — and the copy says so, because on a phone this is the
 * button pressed by someone who means "stop syncing", not "erase my maps".
 */
function DeleteAccountForm({ sync }: { sync: SyncState }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (!open) {
    return (
      <Pressable onPress={() => setOpen(true)} testID="delete-account-open">
        <Text style={styles.linkDanger}>Delete account</Text>
      </Pressable>
    );
  }

  const submit = () => {
    if (!password || confirm !== 'DELETE' || busy) return;
    setBusy(true);
    setProblem(null);
    void sync.deleteAccount(password).then((err) => {
      setBusy(false);
      setProblem(err);
      if (!err) setOpen(false);
    });
  };

  return (
    <View style={styles.subForm}>
      <Text style={styles.muted}>
        Deletes your account and everything synced to the server. Places and tracks on this phone
        stay — export them first if this is your only copy.
      </Text>
      <TextInput
        style={styles.input}
        placeholder="Password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        testID="delete-account-password"
      />
      <TextInput
        style={styles.input}
        placeholder="Type DELETE to confirm"
        autoCapitalize="characters"
        value={confirm}
        onChangeText={setConfirm}
        testID="delete-account-confirm"
      />
      {problem ? <Text style={styles.error}>{problem}</Text> : null}
      <View style={styles.buttonRow}>
        <Pressable
          style={[
            styles.button,
            styles.buttonDanger,
            (busy || confirm !== 'DELETE' || !password) && styles.buttonDisabled,
          ]}
          disabled={busy || confirm !== 'DELETE' || !password}
          onPress={submit}
          testID="delete-account-submit"
        >
          <Text style={styles.buttonText}>Delete account</Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.buttonQuiet]}
          disabled={busy}
          onPress={() => setOpen(false)}
        >
          <Text style={styles.buttonQuietText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

function AccountSection({ sync, storage }: { sync: SyncState; storage: StorageAvailability }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = useCallback(
    async (mode: 'login' | 'register', account: string = email) => {
      setBusy(true);
      setMessage(null);
      const problem = await sync.signIn(account.trim(), password, mode, invite.trim() || undefined);
      setBusy(false);
      setMessage(problem);
      if (!problem) {
        setPassword('');
        setInvite('');
      }
    },
    [sync, email, password, invite],
  );

  if (sync.availability === 'disabled') {
    return <Text style={styles.muted}>{STATUS_LABEL.unavailable}.</Text>;
  }
  // Unknown is not "unavailable": the probe failed (offline, timeout, server
  // hiccup) and keeps retrying — offer a retry instead of a false verdict.
  // A signed-in session still works normally, so only signed-out shows it.
  if (sync.availability === 'unreachable' && !sync.email) {
    return (
      <View>
        <Text style={styles.muted}>Couldn’t reach the server to check sync availability.</Text>
        <View style={styles.buttonRow}>
          <Pressable style={styles.button} onPress={sync.retryProbe}>
            <Text style={styles.buttonText}>Retry</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  if (sync.email) {
    return (
      <View>
        <Text style={styles.rowText}>{sync.email}</Text>
        <Text style={styles.muted}>
          {STATUS_LABEL[sync.status]}
          {sync.lastSyncAt ? ` · ${fmtClock(sync.lastSyncAt)}` : ''}
        </Text>
        {sync.error ? <Text style={styles.error}>{sync.error}</Text> : null}
        {/* What is still only on this phone. "Synced" answers when the last
            push happened; this answers whether anything is waiting, which is
            the question someone about to lose the device is actually asking. */}
        <Text style={styles.muted}>
          {sync.pending === 0
            ? 'All changes are on the server'
            : `${sync.pending} change${sync.pending === 1 ? '' : 's'} waiting to upload`}
        </Text>
        {/* A failure that has since recovered still gets said out loud — a sync
            that silently stopped working is what this line is here to catch. */}
        {sync.lastError && sync.status !== 'error' && sync.status !== 'authExpired' ? (
          <Text style={styles.muted}>
            Last problem {fmtClock(sync.lastError.at)}: {sync.lastError.message}
          </Text>
        ) : null}
        {/* An expired session can only be cured by the password. Sync now
            just failed the same way again, and Sign out was the only other
            way forward — this keeps the account, its outbox included. */}
        {sync.status === 'authExpired' ? (
          <TextInput
            style={styles.input}
            placeholder="Password"
            secureTextEntry
            autoComplete="current-password"
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={() => void submit('login', sync.email!)}
            testID="account-reauth-password"
          />
        ) : null}
        {sync.status === 'authExpired' && message ? (
          <Text style={styles.error}>{message}</Text>
        ) : null}
        <View style={styles.buttonRow}>
          {sync.status === 'authExpired' ? (
            <Pressable
              style={styles.button}
              disabled={busy || password.length === 0}
              onPress={() => void submit('login', sync.email!)}
              testID="account-reauth"
            >
              <Text style={styles.buttonText}>{busy ? 'Signing in…' : 'Sign in again'}</Text>
            </Pressable>
          ) : (
            <Pressable style={styles.button} onPress={sync.syncNow} testID="sync-now">
              <Text style={styles.buttonText}>Sync now</Text>
            </Pressable>
          )}
          <Pressable style={[styles.button, styles.buttonQuiet]} onPress={sync.signOut}>
            <Text style={styles.buttonQuietText}>Sign out</Text>
          </Pressable>
        </View>
        <View style={styles.accountManage}>
          <ChangePasswordForm sync={sync} />
          <DeleteAccountForm sync={sync} />
        </View>
      </View>
    );
  }
  return (
    <View>
      <TextInput
        style={styles.input}
        placeholder="Email"
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        testID="account-email"
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        testID="account-password"
      />
      {/* An invite-gated server refuses a registration without a code, and the
          Atlas instance this app ships pointed at is exactly that — without
          this field Register could only ever fail here, which is how it stood
          until the parity checklist asked the question. */}
      {sync.registration === 'invite' ? (
        <TextInput
          style={styles.input}
          placeholder="Invite code (new accounts only)"
          autoCapitalize="none"
          value={invite}
          onChangeText={setInvite}
          testID="account-invite"
        />
      ) : null}
      {message ? <Text style={styles.error}>{message}</Text> : null}
      <View style={styles.buttonRow}>
        <Pressable
          style={styles.button}
          disabled={busy || !sync.ready}
          onPress={() => void submit('login')}
          testID="account-signin"
        >
          <Text style={styles.buttonText}>Sign in</Text>
        </Pressable>
        {/* The server decides whether new accounts are possible; don't offer a
            button it will refuse. */}
        {sync.registration !== 'closed' ? (
          <Pressable
            style={[styles.button, styles.buttonQuiet]}
            disabled={busy || !sync.ready}
            onPress={() => void submit('register')}
            testID="account-register"
          >
            <Text style={styles.buttonQuietText}>Register</Text>
          </Pressable>
        ) : null}
        {busy ? <ActivityIndicator /> : null}
      </View>
      {sync.registration === 'closed' ? (
        <Text style={styles.muted}>This server is not accepting new accounts.</Text>
      ) : null}
      {/* A storage failure disables sign-in (an account's data syncs into the
          local database), so it has to be said here rather than left as an
          "Opening local storage…" that never finishes. */}
      {storage.status === 'error' ? (
        <View>
          <Text style={styles.error}>
            {describeStorageUnavailable(storage.errorReason ?? 'failed')}
          </Text>
          <Pressable style={[styles.button, styles.buttonQuiet]} onPress={storage.retry}>
            <Text style={styles.buttonQuietText}>Try again</Text>
          </Pressable>
        </View>
      ) : !sync.ready ? (
        <Text style={styles.muted}>Opening local storage…</Text>
      ) : null}
    </View>
  );
}

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(bytes > 100 * 1024 * 1024 ? 0 : 1)} MB`;
}

function RegionsSection({
  packs,
  onPacksChanged,
  jobs,
  downloads,
  offlinePrefs,
  onDrawRegion,
}: {
  packs: LocalPack[];
  onPacksChanged: () => void;
  jobs: RegionPackJobsController;
  downloads: PackDownloadsController;
  offlinePrefs: OfflinePrefsController;
  onDrawRegion: () => void;
}) {
  const [regions, setRegions] = useState<RegionPackManifest[] | null>(null);
  const [regionsError, setRegionsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAvailableRegions()
      .then((r) => {
        if (!cancelled) setRegions(r);
      })
      .catch(() => {
        if (!cancelled) setRegionsError('Server unreachable — downloaded regions still work.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const remove = useCallback(
    async (id: string) => {
      setRegionsError(null);
      try {
        // A download still running for this pack would keep writing into the
        // staging directory we are about to remove.
        downloads.cancel(id);
        // The routing engine may hold this pack's tile extract open (mmap) —
        // release it before deleting the files under it.
        await closeEngine();
        await deletePack(id);
        downloads.dismiss(id);
      } catch (err) {
        setRegionsError(
          `Deleting the pack failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      onPacksChanged();
    },
    [onPacksChanged, downloads],
  );

  const local = new Map(packs.map((p) => [p.manifest.id, p]));
  const rowsById = new Map<string, RegionPackManifest>();
  for (const region of regions ?? []) rowsById.set(region.id, region);
  for (const job of jobs.jobs) {
    if (job.manifest) rowsById.set(job.manifest.id, job.manifest);
  }
  // Keep installed custom packs manageable after their temporary server
  // artifact and job history expire.
  for (const pack of packs) {
    if (!rowsById.has(pack.manifest.id)) rowsById.set(pack.manifest.id, pack.manifest);
  }
  const rows = [...rowsById.values()];
  const pendingJobs = jobs.jobs.filter((job) => !job.manifest);
  const activeDownloads = new Map(downloads.jobs.map((job) => [job.id, job]));
  // A pack that is neither published nor a region job — an area kept offline
  // from the layer panel — has no row of its own until it finishes
  // installing. Without this, a user sent here to watch a download would find
  // the screen saying nothing about it.
  const unlistedDownloads = downloads.jobs.filter((job) => !rowsById.has(job.id));
  // Imagery is its own download — a country of satellite mosaic, with none of
  // a region's map, search or routing — so it is listed apart from the regions
  // rather than sorted in among them as if it were one.
  const imageryRows = rows.filter(isImageryPack);
  const regionRows = rows.filter((region) => !isImageryPack(region));

  const packRow = (region: RegionPackManifest) => {
    const totalBytes = packFileEntries(region).reduce((s, { file }) => s + file.bytes, 0);
    const installed = local.get(region.id);
    const active = activeDownloads.get(region.id);
    const action = active ? packJobAction(active) : null;
    return (
      <View key={region.id} style={styles.regionRow}>
        <View style={styles.regionInfo}>
          <Text style={styles.rowText}>{region.name}</Text>
          <Text style={active?.phase === 'failed' ? styles.error : styles.muted}>
            {active
              ? packJobLabel(active)
              : `${mb(totalBytes)}${region.custom ? ' · custom' : ''}${
                  installed
                    ? installed.manifest.version < region.version
                      ? ' · update available'
                      : ' · downloaded'
                    : ''
                }`}
          </Text>
        </View>
        {active ? (
          action === null ? (
            <ActivityIndicator />
          ) : (
            <Pressable
              style={[styles.button, action === 'cancel' && styles.buttonQuiet]}
              onPress={() =>
                action === 'cancel' ? downloads.cancel(region.id) : downloads.start(region)
              }
              testID={`region-${action}-${region.id}`}
            >
              <Text style={action === 'cancel' ? styles.buttonQuietText : styles.buttonText}>
                {action === 'cancel' ? 'Cancel' : action === 'resume' ? 'Resume' : 'Retry'}
              </Text>
            </Pressable>
          )
        ) : installed && installed.manifest.version >= region.version ? (
          <Pressable
            style={[styles.button, styles.buttonQuiet]}
            onPress={() => void remove(region.id)}
            testID={`region-delete-${region.id}`}
          >
            <Text style={styles.buttonQuietText}>Delete</Text>
          </Pressable>
        ) : (
          <Pressable
            style={styles.button}
            onPress={() => downloads.start(region)}
            testID={`region-download-${region.id}`}
          >
            <Text style={styles.buttonText}>{installed ? 'Update' : 'Download'}</Text>
          </Pressable>
        )}
      </View>
    );
  };

  return (
    <View>
      <Text style={styles.muted}>
        Draw any rectangle on the map. Atlas extracts its map tiles in the background and adds
        routing and search from the smallest published region that fully contains it.
      </Text>
      <View style={styles.buttonRow}>
        <Pressable style={styles.button} onPress={onDrawRegion} testID="region-draw">
          <Text style={styles.buttonText}>Draw custom region</Text>
        </Pressable>
      </View>
      <View style={styles.switchRow}>
        <Text style={styles.rowText}>Auto-update on Wi-Fi</Text>
        <Switch
          value={offlinePrefs.autoUpdate}
          onValueChange={offlinePrefs.setAutoUpdate}
          testID="region-auto-update"
        />
      </View>
      <Text style={styles.muted}>
        Downloads keep running when you leave Atlas, and continue where they stopped if the
        connection drops. Rebuilt regions are fetched again automatically over Wi-Fi.
      </Text>
      {regionsError ? <Text style={styles.muted}>{regionsError}</Text> : null}
      {jobs.error ? <Text style={styles.error}>{jobs.error}</Text> : null}
      <Text style={styles.subheading}>Satellite imagery</Text>
      <Text style={styles.muted}>
        Online, the satellite layer streams Esri’s detailed imagery, which may not be stored. For
        when there is no connection, keep Kartverket’s 10 m Sentinel-2 mosaic of mainland Norway —
        the sharpest imagery Atlas is allowed to save — and the layer falls back to it by itself.
      </Text>
      {imageryRows.map(packRow)}
      {imageryRows.length === 0 && regions !== null && !regionsError ? (
        <Text style={styles.muted}>Not published on this server yet.</Text>
      ) : null}
      <Text style={styles.subheading}>Regions</Text>
      {pendingJobs.map((job) => (
        <View key={job.id} style={styles.regionRow}>
          <View style={styles.regionInfo}>
            <Text style={styles.rowText}>{job.name}</Text>
            <Text style={job.status === 'failed' ? styles.error : styles.muted}>
              {job.status === 'failed' ? job.error || job.detail : job.detail}
            </Text>
          </View>
          {job.status === 'failed' ? (
            <Text style={styles.error}>Failed</Text>
          ) : (
            <Text style={styles.rowText}>{Math.round(job.progress * 100)}%</Text>
          )}
        </View>
      ))}
      {unlistedDownloads.map((job) => (
        <View key={job.id} style={styles.regionRow}>
          <View style={styles.regionInfo}>
            <Text style={styles.rowText}>{job.name}</Text>
            <Text style={job.phase === 'failed' ? styles.error : styles.muted}>
              {packJobLabel(job)}
            </Text>
          </View>
          {packJobAction(job) === 'cancel' ? (
            <Pressable
              style={[styles.button, styles.buttonQuiet]}
              onPress={() => downloads.cancel(job.id)}
              testID={`region-cancel-${job.id}`}
            >
              <Text style={styles.buttonQuietText}>Cancel</Text>
            </Pressable>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      ))}
      {regionRows.length === 0 && pendingJobs.length === 0 && !regionsError ? (
        <Text style={styles.muted}>{regions === null ? 'Loading…' : 'No regions published.'}</Text>
      ) : null}
      {regionRows.map(packRow)}
    </View>
  );
}

function ServerSection({ storage }: { storage: AtlasStorage | null }) {
  const origin = useServerOrigin();
  const [draft, setDraft] = useState(origin);
  const [message, setMessage] = useState<string | null>(null);

  // Keep the field in step with the live origin when it isn't being edited
  // (e.g. after hydration, or a reset).
  useEffect(() => {
    setDraft(origin);
  }, [origin]);

  const save = useCallback(async () => {
    if (!storage) return;
    const problem = await setServerOrigin(storage, draft);
    setMessage(problem ?? 'Saved — reconnecting to the new server.');
  }, [storage, draft]);

  const reset = useCallback(async () => {
    if (!storage) return;
    await setServerOrigin(storage, '');
    setMessage('Reset to the default server.');
  }, [storage]);

  const dirty = draft.trim().replace(/\/+$/, '') !== origin;
  const isDefault = origin === defaultServerOrigin();

  return (
    <View>
      <TextInput
        style={styles.input}
        placeholder={defaultServerOrigin()}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={draft}
        onChangeText={(t) => {
          setDraft(t);
          setMessage(null);
        }}
        testID="server-origin"
      />
      {message ? <Text style={styles.muted}>{message}</Text> : null}
      <View style={styles.buttonRow}>
        <Pressable
          style={[styles.button, !storage || !dirty ? styles.buttonDisabled : null]}
          disabled={!storage || !dirty}
          onPress={() => void save()}
          testID="server-save"
        >
          <Text style={styles.buttonText}>Save</Text>
        </Pressable>
        {!isDefault ? (
          <Pressable
            style={[styles.button, styles.buttonQuiet]}
            disabled={!storage}
            onPress={() => void reset()}
            testID="server-reset"
          >
            <Text style={styles.buttonQuietText}>Reset to default</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** The dot's colour per health level — same five words the web panel uses. */
const HEALTH_COLOR: Record<UpstreamHealth, string> = {
  ok: '#3faa63',
  degraded: theme.warning,
  down: theme.danger,
  unknown: theme.icon,
};

/**
 * Server & upstream health (web parity). The phone talks to the same
 * upstreams as the browser and fails just as silently, so it gets the same
 * answer to "is it me, the server, or Kartverket?" — fetched only while the
 * sheet is open.
 */
function StatusSection({ visible }: { visible: boolean }) {
  const origin = useServerOrigin();
  const status = useStatus(origin, visible);
  const [showAllSources, setShowAllSources] = useState(false);
  const sources = status.data?.sources ?? [];
  const affected = sources
    .filter((source) => source.health === 'down' || source.health === 'degraded')
    .sort((a, b) => (a.health === 'down' ? 0 : 1) - (b.health === 'down' ? 0 : 1));
  const other = sources.filter(
    (source) => source.health !== 'down' && source.health !== 'degraded',
  );
  const renderSource = (source: (typeof sources)[number]) => (
    <View key={source.id} style={styles.statusRow} testID={`status-${source.id}`}>
      <View style={[styles.statusDot, { backgroundColor: HEALTH_COLOR[source.health] }]} />
      <Text style={styles.statusName} numberOfLines={1}>
        {source.label}
      </Text>
      <Text
        style={[styles.statusDetail, source.warning || source.alert ? styles.statusWarning : null]}
        numberOfLines={3}
      >
        {upstreamDetail(source)}
      </Text>
    </View>
  );

  const alerts = statusAlerts(status.data);

  return (
    <View>
      {alerts.length > 0 ? (
        <View style={styles.statusAlerts} testID="status-alerts">
          <Text style={styles.statusAlertsTitle}>{alertsSummary(alerts)}</Text>
          {alerts.map((a) => (
            <Text key={a.id} style={styles.statusAlertLine}>
              <Text style={styles.statusAlertLabel}>{a.label}</Text> — {a.alert}
            </Text>
          ))}
        </View>
      ) : null}
      {affected.length > 0 ? (
        <View style={styles.statusGroup}>
          <Text style={styles.statusGroupName}>Needs attention</Text>
          {affected.map(renderSource)}
        </View>
      ) : null}
      <View style={styles.buttonRow}>
        <Pressable
          style={[styles.button, styles.buttonQuiet, status.loading && styles.buttonDisabled]}
          disabled={status.loading}
          onPress={status.refresh}
          testID="status-refresh"
        >
          <Text style={styles.buttonQuietText}>{status.loading ? 'Checking…' : 'Refresh'}</Text>
        </Pressable>
        {status.data ? (
          <View style={styles.statusOverall}>
            <View
              style={[styles.statusDot, { backgroundColor: HEALTH_COLOR[status.data.overall] }]}
            />
            <Text style={styles.rowText}>{overallSummary(status.data)}</Text>
          </View>
        ) : null}
      </View>
      {/*
        Re-probing spends requests on national services that owe us nothing, so
        it stays an explicit press. Refresh above only reads what the server
        already knows; this makes it go and ask.
      */}
      <Pressable
        style={[styles.button, styles.buttonQuiet, status.checking && styles.buttonDisabled]}
        disabled={status.checking}
        onPress={status.check}
        testID="status-check"
      >
        <Text style={styles.buttonQuietText}>
          {status.checking ? 'Checking upstreams…' : 'Re-check every upstream now'}
        </Text>
      </Pressable>
      {status.error && !status.data ? (
        <Text style={styles.error}>Status unavailable — {status.error}.</Text>
      ) : null}
      {!status.data && !status.error ? <Text style={styles.muted}>Loading…</Text> : null}
      {status.data && other.length > 0 ? (
        <Pressable
          style={[styles.button, styles.buttonQuiet]}
          onPress={() => setShowAllSources((current) => !current)}
          accessibilityRole="button"
          accessibilityState={{ expanded: showAllSources }}
          testID="status-show-sources"
        >
          <Text style={styles.buttonQuietText}>
            {showAllSources ? 'Hide' : 'Show'} other {other.length} data sources
          </Text>
        </Pressable>
      ) : null}
      {status.data && showAllSources
        ? groupUpstreams(other).map(([group, sources]) => (
            <View key={group} style={styles.statusGroup}>
              <Text style={styles.statusGroupName}>{group}</Text>
              {sources.map(renderSource)}
            </View>
          ))
        : null}
      {status.data && showAllSources ? (
        <>
          <Text style={styles.muted}>{sweepSummary(status.data)}</Text>
          <Text style={styles.muted}>
            Backend build {status.data.gitSha === 'dev' ? 'dev' : status.data.gitSha.slice(0, 8)}.
            The server checks every data source by itself a few times a day, and also learns from
            what the app actually uses.
          </Text>
        </>
      ) : null}
    </View>
  );
}

function UpdateSection() {
  const { current, update, phase, progress, error, download } = useAppUpdate();
  const ota = useOtaUpdate();
  const busy = phase === 'downloading' || phase === 'installing';
  return (
    <View>
      <Text style={styles.muted}>
        Version {JS_VERSION} · app binary {current}
      </Text>
      {update ? (
        // Full APK (native change on the server side — higher versionCode).
        <>
          <View style={styles.buttonRow}>
            <Pressable
              style={styles.button}
              disabled={busy}
              onPress={download}
              testID="app-update-download"
            >
              <Text style={styles.buttonText}>
                {phase === 'downloading'
                  ? `Downloading ${update.versionName}… ${Math.round(progress * 100)} %`
                  : phase === 'installing'
                    ? `Installing ${update.versionName}…`
                    : `Update to ${update.versionName} (${mb(update.bytes)})`}
              </Text>
            </Pressable>
          </View>
          {phase === 'permission' ? (
            <Text style={styles.muted}>
              Allow Atlas to install apps, then come back — the update starts by itself.
            </Text>
          ) : null}
          {phase === 'installing' ? (
            <Text style={styles.muted}>
              Confirm in Android&apos;s installer. Atlas closes while it updates; open it again
              afterwards.
            </Text>
          ) : null}
          {phase === 'error' ? (
            <Text style={styles.muted}>Update failed: {error}. Tap Update to try again.</Text>
          ) : null}
        </>
      ) : null}
      {ota.enabled ? (
        ota.status === 'ready' ? (
          <View style={styles.buttonRow}>
            <Pressable style={styles.button} onPress={ota.restart} testID="ota-restart-settings">
              <Text style={styles.buttonText}>Restart to finish update</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.buttonRow}>
            <Pressable
              style={[styles.button, styles.buttonQuiet]}
              disabled={ota.status === 'checking' || ota.status === 'downloading'}
              onPress={ota.check}
              testID="ota-check"
            >
              <Text style={styles.buttonQuietText}>
                {ota.status === 'checking'
                  ? 'Checking…'
                  : ota.status === 'downloading'
                    ? 'Downloading…'
                    : 'Check for updates'}
              </Text>
            </Pressable>
            {/* The update restart's own path, minus the update: the device
                regression has no update server to stage one from. */}
            <Pressable
              style={[styles.button, styles.buttonQuiet]}
              onPress={ota.restart}
              testID="app-restart"
            >
              <Text style={styles.buttonQuietText}>Restart app</Text>
            </Pressable>
            {ota.status === 'uptodate' ? <Text style={styles.muted}>Up to date.</Text> : null}
            {ota.status === 'error' ? <Text style={styles.muted}>Check failed.</Text> : null}
          </View>
        )
      ) : !update ? (
        <Text style={styles.muted}>Up to date.</Text>
      ) : null}
    </View>
  );
}

/**
 * The tile source, stated plainly and with the one lever that changes it.
 * Downloaded tiles are the default wherever a pack reaches, so the switch is
 * the exception — for a pack the user knows has gone stale — not the everyday
 * control it used to be as a map-view toggle.
 */
function TilesSection({ tiles }: { tiles: TileSource }) {
  return (
    <View>
      <View style={styles.switchRow}>
        <Text style={styles.rowText}>Always stream map tiles</Text>
        <Switch
          value={tiles.preferOnline}
          onValueChange={tiles.setPreferOnline}
          testID="prefer-online-tiles"
        />
      </View>
      <Text style={styles.muted}>
        {tiles.preferOnline
          ? 'Tiles come from the server; downloaded regions are used only when it is unreachable.'
          : tiles.coveringPack && tiles.packHasTiles
            ? `Drawing downloaded tiles from ${tiles.coveringPack.manifest.name}.`
            : 'Downloaded regions are used automatically wherever they cover the map.'}
      </Text>
      <View style={styles.switchRow}>
        <Text style={styles.rowText}>Show offline map badge</Text>
        <Switch
          value={tiles.showOfflineBadge}
          onValueChange={tiles.setShowOfflineBadge}
          testID="offline-badge-toggle"
        />
      </View>
      <Text style={styles.muted}>
        A small cloud icon beside map contributions while downloaded tiles are in use.
      </Text>
    </View>
  );
}

const STYLE_COLORS = [
  ['landColor', 'Land'],
  ['waterColor', 'Water'],
  ['roadColor', 'Roads'],
  ['pathColor', 'Paths & tracks'],
] as const;

const MAP_COLOR_SWATCHES = [
  '#f5f3ee',
  '#d8d2c4',
  '#abc9dc',
  '#65a9d0',
  '#d49b5f',
  '#a94f4b',
  '#e11d48',
  '#f97316',
  '#f59e0b',
  '#16a34a',
  '#0d9488',
  '#2563eb',
  '#7c3aed',
  '#475569',
  '#262b31',
  '#eef2f5',
] as const;

function StyleColorInput({
  editor,
  colorKey,
  label,
}: {
  editor: MapStyleEditorController;
  colorKey: (typeof STYLE_COLORS)[number][0];
  label: string;
}) {
  const current = editor.value[colorKey] ?? '';
  const [draft, setDraft] = useState(current);
  useEffect(() => setDraft(current), [current]);
  const commit = () => {
    const normalized = draft.trim().toLowerCase();
    if (normalized === '') editor.setColor(colorKey, null);
    else if (/^#[0-9a-f]{6}$/.test(normalized)) editor.setColor(colorKey, normalized);
    else setDraft(current);
  };
  return (
    <View style={styles.styleColorBlock}>
      <View style={styles.styleColorRow}>
        <Text style={styles.rowText}>{label}</Text>
        <View style={styles.styleColorValue}>
          <View
            style={[
              styles.styleColorPreview,
              { backgroundColor: current || MAP_COLOR_SWATCHES[0] },
            ]}
          />
          <TextInput
            style={[styles.input, styles.styleColorInput]}
            value={draft}
            onChangeText={setDraft}
            onEndEditing={commit}
            onSubmitEditing={commit}
            placeholder="Atlas default"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={7}
            testID={`style-${colorKey}`}
          />
        </View>
      </View>
      <View style={styles.mapColorPalette}>
        {MAP_COLOR_SWATCHES.map((candidate) => (
          <Pressable
            key={candidate}
            style={[
              styles.mapColorSwatch,
              { backgroundColor: candidate },
              current === candidate && styles.mapColorSwatchOn,
            ]}
            accessibilityRole="radio"
            accessibilityState={{ checked: current === candidate }}
            accessibilityLabel={`${label} ${candidate}`}
            onPress={() => editor.setColor(colorKey, candidate)}
            testID={`style-${colorKey}-${candidate}`}
          />
        ))}
        <Pressable
          style={[styles.mapColorDefault, !current && styles.mapColorDefaultOn]}
          onPress={() => editor.setColor(colorKey, null)}
          testID={`style-${colorKey}-default`}
        >
          <Text style={styles.mapColorDefaultText}>Default</Text>
        </Pressable>
      </View>
    </View>
  );
}

function ScaleChoices({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: number;
  choices: number[];
  onChange: (value: number) => void;
}) {
  return (
    <View style={styles.styleScale}>
      <Text style={styles.rowText}>{label}</Text>
      <View style={styles.themeRow}>
        {choices.map((choice) => (
          <Pressable
            key={choice}
            style={[styles.styleScaleOption, value === choice && styles.themeOptionOn]}
            onPress={() => onChange(choice)}
          >
            <Text style={[styles.themeOptionText, value === choice && styles.themeOptionTextOn]}>
              {Math.round(choice * 100)}%
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function MapStyleSection({ editor }: { editor: MapStyleEditorController }) {
  return (
    <View>
      <Text style={styles.muted}>Pick a swatch or enter any #RRGGBB colour.</Text>
      {STYLE_COLORS.map(([key, label]) => (
        <StyleColorInput key={key} editor={editor} colorKey={key} label={label} />
      ))}
      <ScaleChoices
        label="Label size"
        value={editor.value.labelScale}
        choices={[0.75, 1, 1.25, 1.5]}
        onChange={editor.setLabelScale}
      />
      <ScaleChoices
        label="Points of interest"
        value={editor.value.poiScale}
        choices={[0.5, 1, 1.25, 1.5]}
        onChange={editor.setPoiScale}
      />
      <View style={styles.buttonRow}>
        <Pressable style={[styles.button, styles.buttonQuiet]} onPress={editor.reset}>
          <Text style={styles.buttonQuietText}>Reset map style</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Name, icon and — while creating — the profile it works like. */
function ProfileIdentityForm({
  initialLabel,
  initialIcon,
  base,
  onBaseChange,
  submitLabel,
  onSubmit,
  onCancel,
  testPrefix,
}: {
  initialLabel: string;
  initialIcon: MapProfileIcon;
  base?: string;
  onBaseChange?: (base: string) => void;
  submitLabel: string;
  onSubmit: (label: string, icon: MapProfileIcon) => void;
  onCancel: () => void;
  testPrefix: string;
}) {
  const [label, setLabel] = useState(initialLabel);
  const [icon, setIcon] = useState<MapProfileIcon>(initialIcon);
  return (
    <View style={styles.profileForm}>
      <TextInput
        style={styles.input}
        value={label}
        onChangeText={setLabel}
        maxLength={MAX_PROFILE_LABEL}
        placeholder="Name, e.g. Trail run"
        placeholderTextColor={theme.textMuted}
        testID={`${testPrefix}-name`}
      />
      {base !== undefined && onBaseChange ? (
        <>
          <Text style={styles.muted}>Works like</Text>
          <View style={styles.profileLayers}>
            {MAP_PROFILES.map((profile) => {
              const on = profile.id === base;
              return (
                <Pressable
                  key={profile.id}
                  style={[styles.profileLayer, on && styles.profileLayerOn]}
                  onPress={() => {
                    onBaseChange(profile.id);
                    setIcon(profile.icon);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  testID={`${testPrefix}-base-${profile.id}`}
                >
                  <Text style={[styles.themeOptionText, on && styles.themeOptionTextOn]}>
                    {profile.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}
      <Text style={styles.muted}>Icon</Text>
      <View style={styles.profileIcons}>
        {MAP_PROFILE_ICONS.map((key) => {
          const Icon = mapProfileIcon(key);
          const on = key === icon;
          return (
            <Pressable
              key={key}
              style={[styles.profileIcon, on && styles.profileLayerOn]}
              onPress={() => setIcon(key)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`Icon: ${key}`}
              testID={`${testPrefix}-icon-${key}`}
            >
              <Icon color={on ? theme.accent : theme.icon} size={20} />
            </Pressable>
          );
        })}
      </View>
      <View style={styles.buttonRow}>
        <Pressable
          style={[styles.button, !label.trim() && styles.buttonDisabled]}
          disabled={!label.trim()}
          onPress={() => onSubmit(label, icon)}
          testID={`${testPrefix}-save`}
        >
          <Text style={styles.buttonText}>{submitLabel}</Text>
        </Pressable>
        <Pressable style={[styles.button, styles.buttonQuiet]} onPress={onCancel}>
          <Text style={styles.buttonQuietText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

function ProfileSection({
  preferences,
  overlays,
  activeProfileId,
  onPickProfile,
}: {
  preferences: MapProfilePreferencesController;
  overlays: OverlaysController;
  activeProfileId: string;
  onPickProfile: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newBase, setNewBase] = useState('hike');
  const all = preferences.profiles;

  // Match the device-local quick state to a profile's defaults, so a reset
  // shows at once instead of waiting for the next profile switch.
  const applyDefaults = (profileId: string) => {
    const defaults = new Set(mapProfile(profileId).defaultLayers ?? []);
    for (const layer of layersForProfile(overlays.allCatalog, profileId)) {
      overlays.setProfileOn(profileId, layer.id, defaults.has(layer.id));
    }
  };

  return (
    <View>
      <Text style={styles.muted}>
        Order the map switcher, hide the activities you never use, make profiles of your own and
        choose the layers each one starts with. These choices sync with your account; quick layer
        changes stay on this device.
      </Text>
      {all.map((profile, index) => {
        const Icon = mapProfileIcon(profile.icon);
        const visible = preferences.value.visible.includes(profile.id);
        const onlyVisible = visible && preferences.value.visible.length === 1;
        const preferred = new Set(preferences.preferredLayers(profile.id));
        const offered = layersForProfile(overlays.allCatalog, profile.id);
        const base = mapProfile(profile.base);
        return (
          <View style={styles.profileCard} key={profile.id}>
            <View style={styles.profileHead}>
              <View style={[styles.profileName, !visible && styles.profileNameHidden]}>
                <Icon color={theme.icon} size={21} />
                <View style={styles.profileNameText}>
                  <Text style={styles.rowText} numberOfLines={1}>
                    {profile.label}
                  </Text>
                  {profile.custom ? <Text style={styles.muted}>Like {base.label}</Text> : null}
                </View>
              </View>
              <View style={styles.profileOrder}>
                <Pressable
                  style={[styles.profileOrderButton, index === 0 && styles.buttonDisabled]}
                  disabled={index === 0}
                  onPress={() => preferences.move(profile.id, -1)}
                  accessibilityRole="button"
                  accessibilityLabel={`Move ${profile.label} up`}
                  testID={`profile-up-${profile.id}`}
                >
                  <Text style={styles.profileOrderGlyph}>↑</Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.profileOrderButton,
                    index === all.length - 1 && styles.buttonDisabled,
                  ]}
                  disabled={index === all.length - 1}
                  onPress={() => preferences.move(profile.id, 1)}
                  accessibilityRole="button"
                  accessibilityLabel={`Move ${profile.label} down`}
                  testID={`profile-down-${profile.id}`}
                >
                  <Text style={styles.profileOrderGlyph}>↓</Text>
                </Pressable>
              </View>
              <Switch
                value={visible}
                disabled={onlyVisible}
                onValueChange={(on) => preferences.setVisible(profile.id, on)}
                accessibilityLabel={`Show ${profile.label} in the map switcher`}
                testID={`profile-visible-${profile.id}`}
              />
            </View>
            {editing === profile.id && profile.custom ? (
              <ProfileIdentityForm
                initialLabel={profile.label}
                initialIcon={profile.icon}
                submitLabel="Save"
                onSubmit={(label, icon) => {
                  preferences.updateCustom(profile.id, { label, icon });
                  setEditing(null);
                }}
                onCancel={() => setEditing(null)}
                testPrefix={`profile-edit-${profile.id}`}
              />
            ) : null}
            <View style={styles.profileLayers}>
              {offered.map((layer) => {
                const on = preferred.has(layer.id);
                return (
                  <Pressable
                    key={layer.id}
                    style={[styles.profileLayer, on && styles.profileLayerOn]}
                    onPress={() => {
                      const next = new Set(preferred);
                      if (on) next.delete(layer.id);
                      else next.add(layer.id);
                      preferences.setPreferredLayers(profile.id, [...next]);
                      overlays.setProfileOn(profile.id, layer.id, !on);
                    }}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    testID={`profile-layer-${profile.id}-${layer.id}`}
                  >
                    <Text style={[styles.themeOptionText, on && styles.themeOptionTextOn]}>
                      {on ? '✓ ' : ''}
                      {layer.title}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.profileActions}>
              <Pressable
                disabled={!preferences.customizedLayers(profile.id)}
                onPress={() => {
                  applyDefaults(profile.id);
                  preferences.resetProfile(profile.id);
                }}
                accessibilityRole="button"
                testID={`profile-reset-${profile.id}`}
              >
                <Text
                  style={[
                    styles.profileAction,
                    !preferences.customizedLayers(profile.id) && styles.profileActionOff,
                  ]}
                >
                  Reset to defaults
                </Text>
              </Pressable>
              {profile.custom ? (
                <>
                  <Pressable
                    onPress={() => setEditing(editing === profile.id ? null : profile.id)}
                    accessibilityRole="button"
                    testID={`profile-rename-${profile.id}`}
                  >
                    <Text style={styles.profileAction}>Rename or change icon</Text>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      Alert.alert('Delete profile', `Delete the profile “${profile.label}”?`, [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: () => {
                            if (activeProfileId === profile.id) onPickProfile(profile.base);
                            preferences.deleteCustom(profile.id);
                          },
                        },
                      ])
                    }
                    accessibilityRole="button"
                    testID={`profile-delete-${profile.id}`}
                  >
                    <Text style={[styles.profileAction, styles.profileActionDanger]}>Delete</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          </View>
        );
      })}
      {creating ? (
        <View style={styles.profileCard}>
          <Text style={styles.rowText}>New profile</Text>
          <Text style={styles.muted}>
            A profile of your own borrows the map, layers and travel mode of the one it works like;
            you choose its name, icon and starting layers.
          </Text>
          <ProfileIdentityForm
            initialLabel=""
            initialIcon={mapProfile(newBase).icon}
            base={newBase}
            onBaseChange={setNewBase}
            submitLabel="Create profile"
            onSubmit={(label, icon) => {
              preferences.createCustom({ label, icon, base: newBase });
              setCreating(false);
            }}
            onCancel={() => setCreating(false)}
            testPrefix="profile-new"
          />
        </View>
      ) : null}
      <View style={styles.buttonRow}>
        {!creating ? (
          <Pressable
            style={[
              styles.button,
              preferences.value.custom.length >= MAX_CUSTOM_PROFILES && styles.buttonDisabled,
            ]}
            disabled={preferences.value.custom.length >= MAX_CUSTOM_PROFILES}
            onPress={() => setCreating(true)}
            testID="profile-new"
          >
            <Text style={styles.buttonText}>New profile</Text>
          </Pressable>
        ) : null}
        <Pressable
          style={[styles.button, styles.buttonQuiet]}
          onPress={() => {
            const resetAll = () => {
              for (const profile of all) applyDefaults(profile.id);
              if (preferences.value.custom.some((custom) => custom.id === activeProfileId)) {
                onPickProfile(mapProfile(activeProfileId).id);
              }
              preferences.reset();
            };
            if (preferences.value.custom.length === 0) {
              resetAll();
              return;
            }
            Alert.alert('Reset every profile', 'Your own profiles will be deleted.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Reset', style: 'destructive', onPress: resetAll },
            ]);
          }}
          testID="profile-reset-all"
        >
          <Text style={styles.buttonQuietText}>Reset all profiles</Text>
        </Pressable>
      </View>
    </View>
  );
}

function diagnosticSize(bytes: number): string {
  if (bytes < 1024) return bytes === 0 ? 'Nothing recorded yet' : `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const TRIP_OUTCOME_LABEL: Record<string, string> = {
  arrived: 'arrived',
  'ended-early': 'ended early',
  failed: 'failed to start',
  interrupted: 'interrupted',
};

/** "14:43 · 27m 41s · 34.2 km · 2 reroutes · ended early" */
function tripSummaryLine(trip: NavDiagnosticTrip): string {
  const parts: string[] = [];
  if (trip.durationMs > 0) parts.push(formatLogDuration(trip.durationMs));
  if (trip.distanceM > 0) parts.push(fmtDistanceM(trip.distanceM));
  if (trip.routeChanges > 0) {
    parts.push(`${trip.routeChanges} reroute${trip.routeChanges === 1 ? '' : 's'}`);
  }
  parts.push(diagnosticSize(trip.bytes));
  parts.push(TRIP_OUTCOME_LABEL[trip.outcome ?? ''] ?? 'recording');
  return parts.join(' · ');
}

/**
 * One recorded trip, with the three things that can be done to it.
 *
 * Per trip rather than per log: a single file meant the drive a report was
 * about had usually been overwritten by the next one before anybody asked for
 * it, so the list is the feature — it is how the traveller says
 * *which* drive went wrong.
 */
function DiagnosticTripRow({
  trip,
  diagnostics,
  onMessage,
}: {
  trip: NavDiagnosticTrip;
  diagnostics: NavigationDiagnosticsController;
  onMessage: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const startedMs = Date.parse(trip.startedAt);
  const when = Number.isFinite(startedMs)
    ? `${new Date(startedMs).toLocaleDateString()} ${fmtClock(startedMs)}`
    : trip.startedAt;

  return (
    <View style={styles.tripRow} testID={`nav-diagnostics-trip-${trip.id}`}>
      <Text style={styles.rowText} numberOfLines={1}>
        {when}
        {trip.profile ? ` · ${trip.profile}` : ''}
      </Text>
      <Text style={styles.muted} numberOfLines={1}>
        {tripSummaryLine(trip)}
      </Text>
      {trip.uploaded ? (
        <Text style={styles.muted} numberOfLines={1}>
          Uploaded · reference {trip.uploaded}
        </Text>
      ) : trip.uploadError ? (
        <Text style={styles.error} numberOfLines={2}>
          {trip.uploadError}
        </Text>
      ) : null}
      <View style={styles.buttonRow}>
        <Pressable
          style={[styles.button, (busy || trip.uploaded !== null) && styles.buttonDisabled]}
          disabled={busy || trip.uploaded !== null}
          onPress={() => {
            setBusy(true);
            void diagnostics
              .upload(trip.id)
              .then((reference) => onMessage(`Uploaded. Reference for support: ${reference}`))
              .catch((error: unknown) =>
                onMessage(error instanceof Error ? error.message : 'Diagnostic upload failed.'),
              )
              .finally(() => setBusy(false));
          }}
          testID={`nav-diagnostics-upload-${trip.id}`}
        >
          <Text style={styles.buttonText}>
            {trip.uploaded ? 'Uploaded' : busy ? 'Uploading…' : 'Upload'}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.buttonQuiet]}
          onPress={() => {
            void diagnostics.share(trip.id).then((shared) => {
              if (!shared) onMessage('That trip is no longer on this device.');
            });
          }}
          testID={`nav-diagnostics-share-${trip.id}`}
        >
          <Text style={styles.buttonQuietText}>Share</Text>
        </Pressable>
        <Pressable
          style={[styles.button, styles.buttonQuiet]}
          onPress={() => void diagnostics.remove(trip.id)}
          testID={`nav-diagnostics-delete-${trip.id}`}
        >
          <Text style={styles.buttonQuietText}>Delete</Text>
        </Pressable>
      </View>
    </View>
  );
}

function NavigationDiagnosticsSection({
  diagnostics,
}: {
  diagnostics: NavigationDiagnosticsController;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const pending = diagnostics.trips.filter((trip) => trip.uploaded === null).length;

  return (
    <View>
      <View style={styles.switchRow}>
        <Text style={styles.rowText}>Record navigation diagnostics</Text>
        <Switch
          value={diagnostics.enabled}
          onValueChange={(on) => {
            setMessage(null);
            diagnostics.setEnabled(on);
          }}
          testID="nav-diagnostics"
        />
      </View>
      <Text style={styles.muted}>
        Saves raw GPS fixes, accuracy, speed and heading; the calculated route and maneuvers; route
        matching, dead reckoning, service handoffs, reroutes and the voice prompts you hear. One log
        per trip, kept until the list below fills up. Long-press the guidance banner while driving
        to mark a moment. The switches sync with your account; the logs stay on this phone.
      </Text>
      <View style={styles.switchRow}>
        <Text style={styles.rowText}>Upload finished trips automatically</Text>
        <Switch
          value={diagnostics.autoUpload}
          onValueChange={(on) => {
            setMessage(null);
            diagnostics.setAutoUpload(on);
          }}
          testID="nav-diagnostics-auto-upload"
        />
      </View>
      <Text style={styles.muted}>
        Sends each trip to Atlas when it ends — including a trip you end before arriving. A trip
        that could not be sent (no coverage) is retried at the next trip or app start.
      </Text>
      <Text style={styles.muted}>
        {diagnostics.trips.length === 0
          ? 'No trips recorded yet.'
          : `${diagnostics.trips.length} trip${diagnostics.trips.length === 1 ? '' : 's'} · ${diagnosticSize(
              diagnostics.sizeBytes,
            )}${pending > 0 ? ` · ${pending} not uploaded` : ''}`}
      </Text>
      {diagnostics.trips.map((trip) => (
        <DiagnosticTripRow
          key={trip.id}
          trip={trip}
          diagnostics={diagnostics}
          onMessage={setMessage}
        />
      ))}
      {diagnostics.trips.length > 0 ? (
        <View style={styles.buttonRow}>
          <Pressable
            style={[styles.button, styles.buttonQuiet]}
            onPress={() => {
              void diagnostics.clear().then(() => setMessage('All diagnostic logs cleared.'));
            }}
            testID="nav-diagnostics-clear"
          >
            <Text style={styles.buttonQuietText}>Clear all logs</Text>
          </Pressable>
        </View>
      ) : null}
      {message ? <Text style={styles.muted}>{message}</Text> : null}
    </View>
  );
}

/**
 * The rows, from the shared section list in `@atlas/core` — the same sections,
 * names and order the web tab strip shows. Android keeps two
 * more, Map tiles and Offline regions, which a browser cannot have.
 */
/**
 * The described vehicle, in the same words web uses — two hand-maintained
 * copies of this explanation is how the clients drift. Height
 * leads because it is the field with consequences, and the note is careful not
 * to promise a fit: NVDB records 4 850 height restrictions where routing's OSM
 * data has roughly 2 800 usable numbers.
 *
 * The registration lookup fills the routing profile (only for something taller
 * than a car) and the toll vehicle, which every car has. Web's twin is
 * apps/web/src/settings/SettingsPanel.tsx.
 */
function VehicleSection({ vehicle }: { vehicle: VehicleProfileController }) {
  const current = vehicle.vehicle;
  const toll = vehicle.tollVehicle;
  const origin = useServerOrigin();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [plate, setPlate] = useState('');
  const [lookup, setLookup] = useState<
    | { state: 'busy' }
    | { state: 'done'; text: string; note: string }
    | { state: 'failed'; text: string }
    | null
  >(null);
  const value = (key: 'heightM' | 'widthM' | 'topSpeedKph', fallback: number): string =>
    draft?.[key] ?? String(current?.[key] ?? fallback);

  const commit = (next: Record<string, string>) => {
    const num = (key: string, fallback: number): number => {
      // A Norwegian keyboard offers a comma where the parser wants a point.
      const parsed = Number.parseFloat((next[key] ?? '').replace(',', '.'));
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    vehicle.setVehicle({
      heightM: num('heightM', 2.8),
      widthM: num('widthM', 2.2),
      topSpeedKph: num('topSpeedKph', 80),
    });
    setDraft(null);
  };

  const runLookup = async () => {
    const clean = normalizePlate(plate);
    if (!clean) {
      setLookup({ state: 'failed', text: 'That isn’t a Norwegian registration number.' });
      return;
    }
    Keyboard.dismiss();
    setLookup({ state: 'busy' });
    const result = await lookupVehicleRegistry(clean, { baseUrl: origin });
    if (!result.ok) {
      setLookup({ state: 'failed', text: result.message });
      return;
    }
    const record = result.vehicle;
    // The agreement is the user's, not the vehicle's: keep what they set.
    vehicle.setTollVehicle({ ...record.toll, autopass: toll.autopass });
    const routing = vehicleFromRegistry(record, current);
    if (routing) vehicle.setVehicle(routing);
    setDraft(null);
    setLookup({
      state: 'done',
      text: registrySummary(record),
      note: registryAppliedNote(record, routing),
    });
  };

  const radio = <T extends string | boolean>(
    label: string,
    options: readonly (readonly [T, string])[],
    selected: T,
    pick: (value: T) => void,
  ) => (
    <View style={styles.themeRow} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(([option, text]) => (
        <Pressable
          key={String(option)}
          style={[styles.themeOption, selected === option && styles.themeOptionOn]}
          onPress={() => pick(option)}
          accessibilityRole="radio"
          accessibilityState={{ checked: selected === option }}
        >
          <Text style={[styles.themeOptionText, selected === option && styles.themeOptionTextOn]}>
            {text}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <>
      <Text style={styles.heading}>Vehicle</Text>
      <Text style={styles.muted}>Registration number (Norway)</Text>
      <View style={styles.buttonRow}>
        <TextInput
          style={[styles.input, styles.plateInput]}
          value={plate}
          onChangeText={setPlate}
          placeholder="AB 12345"
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={() => void runLookup()}
          accessibilityLabel="Registration number"
          testID="vehicle-plate"
        />
        <Pressable
          style={[styles.button, (lookup?.state === 'busy' || !plate.trim()) && styles.buttonQuiet]}
          disabled={lookup?.state === 'busy' || !plate.trim()}
          onPress={() => void runLookup()}
          testID="vehicle-lookup"
        >
          <Text style={styles.buttonText}>
            {lookup?.state === 'busy' ? 'Looking up…' : 'Look up'}
          </Text>
        </Pressable>
      </View>
      {lookup?.state === 'done' ? (
        <View testID="vehicle-lookup-result">
          <Text style={styles.rowText}>{lookup.text}</Text>
          <Text style={styles.muted}>{lookup.note}</Text>
        </View>
      ) : null}
      {lookup?.state === 'failed' ? <Text style={styles.error}>{lookup.text}</Text> : null}
      {radio(
        'Vehicle type',
        [
          [false, 'Ordinary car'],
          [true, 'Taller or slower'],
        ] as const,
        Boolean(current),
        (described) => {
          setDraft(null);
          vehicle.setVehicle(described ? { heightM: 2.8, widthM: 2.2, topSpeedKph: 80 } : null);
        },
      )}
      {current ? (
        <View style={styles.vehicleFields}>
          {(
            [
              ['heightM', 'Height (m)', 2.8],
              ['widthM', 'Width (m)', 2.2],
              ['topSpeedKph', 'Cruising speed (km/h)', 80],
            ] as const
          ).map(([key, label, fallback]) => (
            <View style={styles.vehicleField} key={key}>
              <Text style={styles.muted}>{label}</Text>
              <TextInput
                style={styles.input}
                keyboardType="decimal-pad"
                value={value(key, fallback)}
                onChangeText={(text) =>
                  setDraft({
                    heightM: value('heightM', 2.8),
                    widthM: value('widthM', 2.2),
                    topSpeedKph: value('topSpeedKph', 80),
                    [key]: text,
                  })
                }
                onBlur={() => {
                  if (draft) commit(draft);
                }}
                accessibilityLabel={label}
              />
            </View>
          ))}
        </View>
      ) : null}
      <Text style={styles.muted}>
        {current
          ? 'Routes avoid the height restrictions in the map data and are timed at your cruising' +
            ' speed — which can change the road chosen, not just the arrival time. Measure the' +
            ' height including roof fittings, and treat this as help avoiding low bridges rather' +
            ' than a guarantee that every one on the route has been checked. The Height' +
            ' restrictions layer in Drive shows the clearances the road authority records.'
          : 'Set a height and cruising speed if you drive something taller or slower than a car.'}
      </Text>
      <Text style={styles.subheading}>Tolls</Text>
      {radio(
        'Toll class',
        [
          ['small', 'Up to 3.5 t'],
          ['large', 'Over 3.5 t'],
        ] as const,
        toll.size,
        (size) => vehicle.setTollVehicle({ ...toll, size, heavyM1: false }),
      )}
      {radio(
        'Fuel',
        [
          ['fossil', 'Petrol / diesel'],
          ['electric', 'Electric'],
        ] as const,
        toll.fuel,
        (fuel) => vehicle.setTollVehicle({ ...toll, fuel }),
      )}
      <View style={styles.switchRow}>
        <Text style={styles.rowText}>AutoPASS agreement and tag</Text>
        <Switch
          value={toll.autopass}
          onValueChange={(autopass) => vehicle.setTollVehicle({ ...toll, autopass })}
          testID="vehicle-autopass"
        />
      </View>
      <Text style={styles.muted}>
        Driving routes show an estimated toll total from the road authority’s published rates, timed
        for leaving now. With an agreement a small vehicle pays 20 % less; electric cars usually pay
        less again, but most schemes do not publish that rate, so the estimate says when it used the
        petrol price instead. Hybrids pay as petrol; hydrogen as electric.
        {toll.heavyM1
          ? ' This vehicle is over 3.5 t but registered as a passenger car (M1), which pays the' +
            ' small-vehicle rate only with an agreement.'
          : ''}
      </Text>
    </>
  );
}

const SETTINGS_SECTIONS = settingsSectionsFor('android');

function GarminSection({ garmin }: { garmin: GarminState }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  return (
    <View>
      <Text style={styles.heading}>Garmin Connect</Text>
      <Text style={styles.muted}>
        Your courses, imported activities and watch locations are in Collections → Garmin.
      </Text>
      {garmin.connected ? (
        <View>
          <Text style={styles.subheading}>Import new activities</Text>
          <View style={styles.themeRow} accessibilityRole="radiogroup">
            {(
              [
                ['off', 'Off'],
                ['sixHours', 'Every 6 h'],
                ['daily', 'Daily'],
              ] as const
            ).map(([mode, label]) => (
              <Pressable
                key={mode}
                style={[styles.themeOption, garmin.autoImport === mode && styles.themeOptionOn]}
                onPress={() => void garmin.setAutoImport(mode)}
                accessibilityRole="radio"
                accessibilityState={{ checked: garmin.autoImport === mode }}
                testID={`garmin-auto-${mode}`}
              >
                <Text
                  style={[
                    styles.themeOptionText,
                    garmin.autoImport === mode && styles.themeOptionTextOn,
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.muted}>
            On this device, while Atlas is open or the next time it opens. New GPS activities are
            filed into Garmin activities by sport, and each check also fills in older history until
            all of it is imported. Turn this on for one device only, so two don’t import the same
            activity at once.
          </Text>
          <Pressable
            style={[styles.button, styles.buttonQuiet]}
            disabled={garmin.busy}
            onPress={() => void garmin.disconnect()}
            testID="garmin-disconnect"
          >
            <Text style={styles.buttonQuietText}>Disconnect</Text>
          </Pressable>
          <Text style={styles.muted}>
            Disconnect removes Atlas’s stored sign-in. Revoke access from your Garmin account if
            needed.
          </Text>
        </View>
      ) : garmin.mfaRequired ? (
        <View>
          <TextInput
            style={styles.input}
            placeholder="Garmin verification code"
            value={code}
            onChangeText={setCode}
            autoComplete="one-time-code"
            testID="garmin-code"
          />
          <Pressable
            style={styles.button}
            disabled={garmin.busy || !code.trim()}
            onPress={() => {
              void garmin.completeMfa(code.trim());
              setCode('');
            }}
            testID="garmin-verify"
          >
            <Text style={styles.buttonText}>Verify</Text>
          </Pressable>
        </View>
      ) : (
        <View>
          <TextInput
            style={styles.input}
            placeholder="Garmin email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            testID="garmin-email"
          />
          <TextInput
            style={styles.input}
            placeholder="Garmin password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="password"
            testID="garmin-password"
          />
          <Pressable
            style={styles.button}
            disabled={garmin.busy || !email.trim() || !password}
            onPress={() => {
              void garmin.connect(email.trim(), password);
              setPassword('');
            }}
            testID="garmin-connect"
          >
            <Text style={styles.buttonText}>Connect Garmin</Text>
          </Pressable>
        </View>
      )}
      {garmin.error ? <Text style={styles.error}>{garmin.error}</Text> : null}
    </View>
  );
}

export function SettingsSheet({
  visible,
  onClose,
  onBack,
  sync,
  garmin,
  packs,
  onPacksChanged,
  storage,
  storageState,
  tiles,
  onExportAll,
  transfer,
  appearance,
  mapStyleEditor,
  overlays,
  profilePreferences,
  activeProfileId,
  onPickProfile,
  navPrefs,
  vehicle,
  transitPreferences,
  navDiagnostics,
  pip,
  regionJobs,
  downloads,
  offlinePrefs,
  onDrawRegion,
  section: requestedSection,
  bottomInset = 0,
}: {
  visible: boolean;
  onClose: () => void;
  /** System Back; ✕ and a drag use `onClose`. */
  onBack: () => boolean;
  sync: SyncState;
  garmin: GarminState;
  packs: LocalPack[];
  onPacksChanged: () => void;
  storage: AtlasStorage | null;
  /** Whether that database is open, and why not — sign-in depends on it. */
  storageState: StorageAvailability;
  /** Which basemap tiles are being drawn, and the switch that forces streaming. */
  tiles: TileSource;
  /** Share the full user-data dump as a JSON file (rule 5: everything exportable). */
  onExportAll: () => void;
  /** The running import or export, shown beside the export button. */
  transfer: TransferMonitor;
  appearance: ThemeModeController;
  mapStyleEditor: MapStyleEditorController;
  overlays: OverlaysController;
  profilePreferences: MapProfilePreferencesController;
  activeProfileId: string;
  onPickProfile: (id: string) => void;
  navPrefs: NavPrefsController;
  vehicle: VehicleProfileController;
  transitPreferences: TransitPreferencesController;
  navDiagnostics: NavigationDiagnosticsController;
  /** Whether guidance continues in a floating mini window when Atlas is left. */
  pip: NavPipController;
  regionJobs: RegionPackJobsController;
  /** Background pack downloads: progress, resume and cancel. */
  downloads: PackDownloadsController;
  offlinePrefs: OfflinePrefsController;
  /** Close Settings and let the user select two corners on the map. */
  onDrawRegion: () => void;
  /**
   * Which section to drill into when the sheet opens. Unlike web, the sheet
   * stays mounted between opens, so this is applied on the transition to
   * visible rather than seeded once — otherwise a deep link (the planner's
   * vehicle chip) would land on whatever section was last left open.
   */
  section?: SettingsSectionId | null;
  /** System nav-bar inset — keeps the Close button clear of it (edge-to-edge). */
  bottomInset?: number;
}) {
  const transferring = useTransferActive(transfer);
  const [section, setSection] = useState<SettingsSectionId | null>(null);
  // Only on the way *in*: while the sheet is up the user owns the drill-down,
  // so a re-render must not yank them back to where they were sent.
  useEffect(() => {
    if (visible) setSection(requestedSection ?? null);
  }, [visible, requestedSection]);
  const active = SETTINGS_SECTIONS.find((s) => s.id === section);
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      onBack={() => {
        if (section === null) return onBack();
        setSection(null);
        return true;
      }}
      initialSnap="half"
      bottomInset={bottomInset}
      testID="settings-sheet"
    >
      {active ? (
        <Pressable
          style={styles.sectionHeader}
          onPress={() => setSection(null)}
          accessibilityRole="button"
          accessibilityLabel="Back to settings menu"
          testID="settings-back"
        >
          <ChevronLeftIcon color={theme.accent} />
          <Text style={[styles.title, styles.headerTitle]}>{active.label}</Text>
        </Pressable>
      ) : (
        <Text style={styles.title}>Settings</Text>
      )}
      <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
        {section === null
          ? SETTINGS_SECTIONS.map((item) => (
              <Pressable
                key={item.id}
                style={styles.menuRow}
                onPress={() => setSection(item.id)}
                accessibilityRole="button"
                testID={`settings-open-${item.id}`}
              >
                <View style={styles.menuText}>
                  <Text style={styles.menuLabel}>{item.label}</Text>
                  <Text style={styles.menuHint}>{item.hint}</Text>
                </View>
                <ChevronRightIcon />
              </Pressable>
            ))
          : null}
        {section === 'appearance' ? (
          <>
            <Text style={styles.heading}>Theme</Text>
            <View style={styles.themeRow} accessibilityRole="radiogroup">
              {(['system', 'light', 'dark'] as const).map((mode) => (
                <Pressable
                  key={mode}
                  style={[styles.themeOption, appearance.mode === mode && styles.themeOptionOn]}
                  onPress={() => appearance.setMode(mode)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: appearance.mode === mode }}
                  testID={`theme-${mode}`}
                >
                  <Text
                    style={[
                      styles.themeOptionText,
                      appearance.mode === mode && styles.themeOptionTextOn,
                    ]}
                  >
                    {mode[0].toUpperCase() + mode.slice(1)}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.muted}>System follows this device’s light or dark setting.</Text>
            <Text style={styles.heading}>Map style</Text>
            <MapStyleSection editor={mapStyleEditor} />
          </>
        ) : null}
        {section === 'layers' ? <LayersContent overlays={overlays} /> : null}
        {section === 'tiles' ? <TilesSection tiles={tiles} /> : null}
        {section === 'profiles' ? (
          <ProfileSection
            preferences={profilePreferences}
            overlays={overlays}
            activeProfileId={activeProfileId}
            onPickProfile={onPickProfile}
          />
        ) : null}
        {section === 'navigation' ? (
          <>
            <Text style={styles.heading}>Public transport</Text>
            <Text style={styles.muted}>
              How to reach stops and how cautious connections should be.
            </Text>
            <View style={styles.themeRow} accessibilityRole="radiogroup">
              {(
                [
                  ['foot', 'Walk'],
                  ['bicycle', 'Own bike'],
                  ['bike_rental', 'City bike'],
                ] as const
              ).map(([mode, label]) => (
                <Pressable
                  key={mode}
                  style={[
                    styles.themeOption,
                    transitPreferences.value.accessMode === mode && styles.themeOptionOn,
                  ]}
                  onPress={() => void transitPreferences.patch({ accessMode: mode })}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: transitPreferences.value.accessMode === mode }}
                  testID={`transit-access-${mode}`}
                >
                  <Text
                    style={[
                      styles.themeOptionText,
                      transitPreferences.value.accessMode === mode && styles.themeOptionTextOn,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.subheading}>Walking pace</Text>
            <View style={styles.themeRow} accessibilityRole="radiogroup">
              {(
                [
                  [1, 'Relaxed'],
                  [1.3, 'Normal'],
                  [1.6, 'Fast'],
                ] as const
              ).map(([speed, label]) => (
                <Pressable
                  key={speed}
                  style={[
                    styles.themeOption,
                    transitPreferences.value.walkSpeedMps === speed && styles.themeOptionOn,
                  ]}
                  onPress={() => void transitPreferences.patch({ walkSpeedMps: speed })}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: transitPreferences.value.walkSpeedMps === speed }}
                >
                  <Text style={styles.themeOptionText}>{label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.subheading}>Transfer buffer</Text>
            <View style={styles.themeRow} accessibilityRole="radiogroup">
              {(
                [
                  [0, 'None'],
                  [120, '2 min'],
                  [300, '5 min'],
                ] as const
              ).map(([seconds, label]) => (
                <Pressable
                  key={seconds}
                  style={[
                    styles.themeOption,
                    transitPreferences.value.transferSlackSeconds === seconds &&
                      styles.themeOptionOn,
                  ]}
                  onPress={() => void transitPreferences.patch({ transferSlackSeconds: seconds })}
                  accessibilityRole="radio"
                  accessibilityState={{
                    checked: transitPreferences.value.transferSlackSeconds === seconds,
                  }}
                >
                  <Text style={styles.themeOptionText}>{label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.subheading}>Walking tolerance</Text>
            <View style={styles.themeRow} accessibilityRole="radiogroup">
              {(
                [
                  [2, 'Flexible'],
                  [4, 'Less'],
                  [8, 'Minimal'],
                ] as const
              ).map(([reluctance, label]) => (
                <Pressable
                  key={reluctance}
                  style={[
                    styles.themeOption,
                    transitPreferences.value.walkReluctance === reluctance && styles.themeOptionOn,
                  ]}
                  onPress={() => void transitPreferences.patch({ walkReluctance: reluctance })}
                  accessibilityRole="radio"
                  accessibilityState={{
                    checked: transitPreferences.value.walkReluctance === reluctance,
                  }}
                >
                  <Text style={styles.themeOptionText}>{label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.subheading}>Maximum transfers</Text>
            <View style={styles.themeRow} accessibilityRole="radiogroup">
              {[1, 2, 4].map((count) => (
                <Pressable
                  key={count}
                  style={[
                    styles.themeOption,
                    transitPreferences.value.maximumTransfers === count && styles.themeOptionOn,
                  ]}
                  onPress={() => void transitPreferences.patch({ maximumTransfers: count })}
                  accessibilityRole="radio"
                  accessibilityState={{
                    checked: transitPreferences.value.maximumTransfers === count,
                  }}
                >
                  <Text style={styles.themeOptionText}>{count}</Text>
                </Pressable>
              ))}
            </View>
            {transitPreferences.value.accessMode !== 'foot' ? (
              <>
                <Text style={styles.subheading}>Bicycle route to stops</Text>
                <View style={styles.themeRow} accessibilityRole="radiogroup">
                  {(
                    [
                      ['quick', 'Quick'],
                      ['safe', 'Safer'],
                      ['flat', 'Flatter'],
                    ] as const
                  ).map(([mode, label]) => (
                    <Pressable
                      key={mode}
                      style={[
                        styles.themeOption,
                        transitPreferences.value.bikeOptimisation === mode && styles.themeOptionOn,
                      ]}
                      onPress={() => void transitPreferences.patch({ bikeOptimisation: mode })}
                      accessibilityRole="radio"
                      accessibilityState={{
                        checked: transitPreferences.value.bikeOptimisation === mode,
                      }}
                    >
                      <Text style={styles.themeOptionText}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}
            <VehicleSection vehicle={vehicle} />
            <Text style={styles.heading}>Direction arrow</Text>
            <View style={styles.themeRow} accessibilityRole="radiogroup">
              {(
                [
                  ['auto', 'Auto'],
                  ['compass', 'Compass'],
                  ['gps', 'GPS course'],
                ] as const
              ).map(([source, label]) => (
                <Pressable
                  key={source}
                  style={[
                    styles.themeOption,
                    navPrefs.headingSource === source && styles.themeOptionOn,
                  ]}
                  onPress={() => navPrefs.setHeadingSource(source)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: navPrefs.headingSource === source }}
                  testID={`heading-source-${source}`}
                >
                  <Text
                    style={[
                      styles.themeOptionText,
                      navPrefs.headingSource === source && styles.themeOptionTextOn,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.muted}>
              Auto uses the compass while still and the steadier travel course once moving.
            </Text>
            <Text style={styles.heading}>Navigation widgets</Text>
            <View style={styles.widgetOptions}>
              {NAV_WIDGETS.map((widget) => {
                const selected = navPrefs.widgets.includes(widget.id);
                return (
                  <Pressable
                    key={widget.id}
                    style={[styles.themeOption, selected && styles.themeOptionOn]}
                    disabled={!selected && navPrefs.widgets.length >= MAX_NAV_WIDGETS}
                    onPress={() => navPrefs.toggleWidget(widget.id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{
                      checked: selected,
                      disabled: !selected && navPrefs.widgets.length >= MAX_NAV_WIDGETS,
                    }}
                    testID={`nav-widget-${widget.id}`}
                  >
                    <Text style={[styles.themeOptionText, selected && styles.themeOptionTextOn]}>
                      {widget.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.muted}>Choose up to three readouts for active guidance.</Text>
            <Text style={styles.heading}>Mini window</Text>
            <View style={styles.switchRow}>
              <Text style={styles.rowText}>Keep guiding when you leave Atlas</Text>
              <Switch
                value={pip.enabled && pip.available}
                onValueChange={pip.setEnabled}
                disabled={!pip.available}
                testID="nav-pip"
              />
            </View>
            <Text style={styles.muted}>
              {pip.blockedByUser
                ? 'Turned off for Atlas in Android settings.'
                : !pip.available
                  ? 'This device does not support picture-in-picture.'
                  : 'Pressing Home mid-trip shrinks Atlas into a floating window showing the next turn. Tap it to come back.'}
            </Text>
            {pip.blockedByUser ? (
              <Pressable
                onPress={pip.openSettings}
                accessibilityRole="button"
                testID="open-pip-settings"
              >
                <Text style={styles.linkAction}>Open picture-in-picture settings</Text>
              </Pressable>
            ) : null}
            <Text style={styles.heading}>Diagnostics</Text>
            <NavigationDiagnosticsSection diagnostics={navDiagnostics} />
          </>
        ) : null}
        {section === 'offline' ? (
          <RegionsSection
            packs={packs}
            onPacksChanged={onPacksChanged}
            jobs={regionJobs}
            downloads={downloads}
            offlinePrefs={offlinePrefs}
            onDrawRegion={onDrawRegion}
          />
        ) : null}
        {section === 'account' ? (
          <>
            <Text style={styles.heading}>Account &amp; sync</Text>
            <AccountSection sync={sync} storage={storageState} />
            {sync.email ? <GarminSection garmin={garmin} /> : null}
            <Text style={styles.heading}>Your data</Text>
            <Text style={styles.muted}>Export everything (places, folders, tracks) as a file.</Text>
            <View style={styles.buttonRow}>
              <Pressable
                style={[styles.button, transferring ? styles.buttonDisabled : null]}
                disabled={transferring}
                onPress={onExportAll}
                testID="export-all"
              >
                <Text style={styles.buttonText}>Export all data</Text>
              </Pressable>
            </View>
            <TransferProgress transfer={transfer} />
          </>
        ) : null}
        {section === 'system' ? (
          <>
            <Text style={styles.heading}>App</Text>
            <UpdateSection />
            <Text style={styles.heading}>Data sources</Text>
            <StatusSection visible={visible && section === 'system'} />
            <Text style={styles.heading}>Server</Text>
            <ServerSection storage={storage} />
          </>
        ) : null}
      </ScrollView>
      <Pressable
        style={[styles.button, styles.closeButton]}
        onPress={active ? () => setSection(null) : onClose}
        testID="settings-close"
      >
        <Text style={styles.buttonText}>{active ? 'Back' : 'Close'}</Text>
      </Pressable>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  title: { fontSize: 18, fontWeight: '800', color: theme.text, marginBottom: 8 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginLeft: -6,
    marginBottom: 8,
  },
  headerTitle: { marginBottom: 0 },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.border,
  },
  menuText: { flex: 1 },
  menuLabel: { fontSize: 16, fontWeight: '600', color: theme.text },
  menuHint: { fontSize: 13, color: theme.textMuted, marginTop: 2 },
  heading: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.textMuted,
    marginTop: 18,
    marginBottom: 8,
  },
  subheading: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.text,
    marginTop: 12,
    marginBottom: 6,
  },
  rowText: { fontSize: 16, color: theme.text },
  muted: { fontSize: 13, color: theme.textMuted, marginTop: 2 },
  error: { fontSize: 13, color: theme.danger, marginTop: 6 },
  plateInput: { flex: 1, marginBottom: 0 },
  input: {
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    marginBottom: 8,
  },
  buttonRow: { flexDirection: 'row', gap: 10, marginTop: 8, alignItems: 'center' },
  tripRow: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: theme.border,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  button: {
    backgroundColor: theme.accent,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  buttonText: { color: theme.onAccent, fontWeight: '600' },
  buttonDisabled: { opacity: 0.5 },
  buttonQuiet: { backgroundColor: theme.surfaceMuted },
  buttonQuietText: { color: theme.text, fontWeight: '600' },
  buttonDanger: { backgroundColor: theme.danger },
  // Rare account actions read as links rather than buttons, so the two that
  // matter daily (Sync now, Sign out) keep the visual weight.
  linkAction: { color: theme.accent, fontWeight: '600', marginTop: 14 },
  linkDanger: { color: theme.danger, fontWeight: '600', marginTop: 10 },
  subForm: { marginTop: 14 },
  accountManage: { marginTop: 4 },
  themeRow: { flexDirection: 'row', gap: 6 },
  vehicleFields: { marginTop: 10, gap: 10 },
  vehicleField: { gap: 4 },
  widgetOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  themeOption: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surfaceMuted,
  },
  themeOptionOn: { borderColor: theme.accent, backgroundColor: theme.surfaceActive },
  themeOptionText: { color: theme.text, fontSize: 13, fontWeight: '600' },
  themeOptionTextOn: { color: theme.accent },
  styleColorBlock: { marginTop: 12, gap: 7 },
  styleColorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  styleColorValue: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  styleColorPreview: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  styleColorInput: { width: 124, marginBottom: 0, fontFamily: 'monospace' },
  mapColorPalette: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  mapColorSwatch: {
    width: 44,
    height: 44,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: theme.border,
  },
  mapColorSwatchOn: { borderWidth: 3, borderColor: theme.accent },
  mapColorDefault: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surfaceMuted,
  },
  mapColorDefaultOn: { borderColor: theme.accent, backgroundColor: theme.surfaceActive },
  mapColorDefaultText: { fontSize: 12, fontWeight: '700', color: theme.text },
  styleScale: { gap: 6, marginTop: 12 },
  styleScaleOption: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surfaceMuted,
  },
  profileCard: {
    marginTop: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
  },
  profileHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  profileName: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  profileNameHidden: { opacity: 0.5 },
  profileNameText: { flex: 1, minWidth: 0 },
  profileOrder: { flexDirection: 'row', gap: 4 },
  profileOrderButton: {
    width: 44,
    height: 44,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.surfaceMuted,
  },
  profileOrderGlyph: { color: theme.text, fontSize: 16, fontWeight: '700' },
  profileActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 10 },
  profileAction: { color: theme.accent, fontWeight: '600', fontSize: 14 },
  profileActionOff: { color: theme.textMuted },
  profileActionDanger: { color: theme.danger },
  profileForm: { marginTop: 10, gap: 6 },
  profileIcons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  profileIcon: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surfaceMuted,
  },
  profileVisible: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  profileLayers: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  profileLayer: {
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surfaceMuted,
  },
  profileLayerOn: { borderColor: theme.accent, backgroundColor: theme.surfaceActive },
  regionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  regionInfo: { flexShrink: 1, paddingRight: 10 },
  statusOverall: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusGroup: { marginTop: 12 },
  statusGroupName: { fontSize: 12, fontWeight: '700', color: theme.textMuted, marginBottom: 4 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  statusName: { fontSize: 14, color: theme.text, fontWeight: '600' },
  statusDetail: { flex: 1, fontSize: 12, color: theme.textMuted, textAlign: 'right' },
  // A silent-failure note is a sentence to read, not a timestamp to skim.
  statusWarning: { color: '#d97706' },
  statusAlerts: {
    marginBottom: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(208,138,40,0.5)',
    backgroundColor: 'rgba(208,138,40,0.12)',
  },
  statusAlertsTitle: { fontSize: 13, fontWeight: '700', color: theme.warning, marginBottom: 4 },
  statusAlertLine: { fontSize: 12, color: theme.text, marginTop: 2 },
  statusAlertLabel: { fontWeight: '700' },
  closeButton: { marginTop: 12, alignSelf: 'stretch', alignItems: 'center' },
});
