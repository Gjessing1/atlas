import {
  getLanguage,
  languageTag,
  resolveLanguage,
  LANGUAGE_CHOICES,
  LANGUAGE_NAMES,
  trn,
  fmtClock,
  fmtDistanceM,
  isChartPack,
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
  profileSettingId,
  searchSettings,
  settingsSectionsFor,
  type SettingsHit,
  type RegionPackJob,
  type RegionPackManifest,
  type SettingsSectionId,
  tr,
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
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
import type { ChartOffline } from '../regions/useChartOffline';
import type { OfflinePrefsController } from '../regions/useOfflinePrefs';
import type { PackDownloadsController } from '../regions/usePackDownloads';
import { closeEngine } from '../routing/offlineRouting';
import { defaultServerOrigin, setServerOrigin, useServerOrigin } from '../serverOrigin';
import type { SyncState } from '../sync/useSync';
import type { GarminState } from '@atlas/app-hooks';
import { useAppUpdate } from '../update/useAppUpdate';
import { relaunchIntoUpdate, JS_VERSION, useOtaUpdate } from '../update/useOtaUpdate';
import { BottomSheet, type BottomSheetHandle } from './BottomSheet';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import { afterKeyboardHides } from './keyboardLeave';
import { LayersContent } from './LayersSheet';
import { mapProfileIcon } from './modeIcons';
import { Button } from './controls';
import {
  SettingAnchor,
  SettingsPage,
  SettingsSearchField,
  SettingsSearchResults,
} from './SettingsSearch';
import { theme } from './theme';
import { deviceLanguage } from '../deviceLanguage';
import { savedLanguageChoice, saveLanguageChoice } from '../language';
import { norwegianVoiceMissing } from '../nav/voice';
import { TransferProgress } from './TransferProgress';

const STATUS_LABEL: Record<SyncState['status'], string> = {
  unavailable: tr('Server has no accounts configured'),
  signedOut: tr('Signed out'),
  idle: tr('Synced'),
  syncing: tr('Syncing…'),
  offline: tr('Offline — will retry'),
  authExpired: tr('Session expired'),
  error: tr('Sync error'),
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
        <Text style={styles.linkAction}>{tr('Change password')}</Text>
        {done ? <Text style={styles.muted}>{tr('Password changed.')}</Text> : null}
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
        placeholder={tr('Current password')}
        secureTextEntry
        value={current}
        onChangeText={setCurrent}
        testID="current-password"
      />
      <TextInput
        style={styles.input}
        placeholder={tr('New password (min 8 characters)')}
        secureTextEntry
        value={next}
        onChangeText={setNext}
        testID="new-password"
      />
      <Text style={styles.muted}>{tr('Your other devices will be signed out.')}</Text>
      {problem ? <Text style={styles.error}>{problem}</Text> : null}
      <View style={styles.buttonRow}>
        <Button disabled={busy} onPress={submit} testID="change-password-submit">
          {tr('Change password')}
        </Button>
        <Button kind="tonal" disabled={busy} onPress={() => setOpen(false)}>
          {tr('Cancel')}
        </Button>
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
        <Text style={styles.linkDanger}>{tr('Delete account')}</Text>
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
        {tr(
          'Deletes your account and everything synced to the server. Places and tracks on this phone stay — export them first if this is your only copy.',
        )}
      </Text>
      <TextInput
        style={styles.input}
        placeholder={tr('Password')}
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        testID="delete-account-password"
      />
      <TextInput
        style={styles.input}
        placeholder={tr('Type DELETE to confirm')}
        autoCapitalize="characters"
        value={confirm}
        onChangeText={setConfirm}
        testID="delete-account-confirm"
      />
      {problem ? <Text style={styles.error}>{problem}</Text> : null}
      <View style={styles.buttonRow}>
        <Button
          kind="danger"
          disabled={busy || confirm !== 'DELETE' || !password}
          onPress={submit}
          testID="delete-account-submit"
        >
          {tr('Delete account')}
        </Button>
        <Button kind="tonal" disabled={busy} onPress={() => setOpen(false)}>
          {tr('Cancel')}
        </Button>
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
        <Text style={styles.muted}>
          {tr('Couldn’t reach the server to check sync availability.')}
        </Text>
        <View style={styles.buttonRow}>
          <Button onPress={sync.retryProbe}>{tr('Retry')}</Button>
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
            ? tr('All changes are on the server')
            : trn(sync.pending, '{n} change waiting to upload', '{n} changes waiting to upload')}
        </Text>
        {/* A failure that has since recovered still gets said out loud — a sync
            that silently stopped working is what this line is here to catch. */}
        {sync.lastError && sync.status !== 'error' && sync.status !== 'authExpired' ? (
          <Text style={styles.muted}>
            {tr('Last problem {clock}: {message}', {
              clock: fmtClock(sync.lastError.at),
              message: sync.lastError.message,
            })}
          </Text>
        ) : null}
        {/* An expired session can only be cured by the password. Sync now
            just failed the same way again, and Sign out was the only other
            way forward — this keeps the account, its outbox included. */}
        {sync.status === 'authExpired' ? (
          <TextInput
            style={styles.input}
            placeholder={tr('Password')}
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
            <Button
              disabled={busy || password.length === 0}
              onPress={() => void submit('login', sync.email!)}
              testID="account-reauth"
            >
              {busy ? tr('Signing in…') : tr('Sign in again')}
            </Button>
          ) : (
            <Button onPress={sync.syncNow} testID="sync-now">
              {tr('Sync now')}
            </Button>
          )}
          <Button kind="tonal" onPress={sync.signOut}>
            {tr('Sign out')}
          </Button>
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
        placeholder={tr('Email')}
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        testID="account-email"
      />
      <TextInput
        style={styles.input}
        placeholder={tr('Password')}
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
          placeholder={tr('Invite code (new accounts only)')}
          autoCapitalize="none"
          value={invite}
          onChangeText={setInvite}
          testID="account-invite"
        />
      ) : null}
      {message ? <Text style={styles.error}>{message}</Text> : null}
      <View style={styles.buttonRow}>
        <Button
          disabled={busy || !sync.ready}
          onPress={() => void submit('login')}
          testID="account-signin"
        >
          {tr('Sign in')}
        </Button>
        {/* The server decides whether new accounts are possible; don't offer a
            button it will refuse. */}
        {sync.registration !== 'closed' ? (
          <Button
            kind="tonal"
            disabled={busy || !sync.ready}
            onPress={() => void submit('register')}
            testID="account-register"
          >
            {tr('Register')}
          </Button>
        ) : null}
        {busy ? <ActivityIndicator /> : null}
      </View>
      {sync.registration === 'closed' ? (
        <Text style={styles.muted}>{tr('This server is not accepting new accounts.')}</Text>
      ) : null}
      {/* A storage failure disables sign-in (an account's data syncs into the
          local database), so it has to be said here rather than left as an
          "Opening local storage…" that never finishes. */}
      {storage.status === 'error' ? (
        <View>
          <Text style={styles.error}>
            {describeStorageUnavailable(storage.errorReason ?? 'failed')}
          </Text>
          <Button kind="tonal" onPress={storage.retry}>
            {tr('Try again')}
          </Button>
        </View>
      ) : !sync.ready ? (
        <Text style={styles.muted}>{tr('Opening local storage…')}</Text>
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
  chartOffline,
  onDrawRegion,
}: {
  packs: LocalPack[];
  onPacksChanged: () => void;
  jobs: RegionPackJobsController;
  downloads: PackDownloadsController;
  offlinePrefs: OfflinePrefsController;
  chartOffline: ChartOffline;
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
        if (!cancelled) setRegionsError(tr('Server unreachable — downloaded regions still work.'));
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
          tr('Deleting the pack failed: {value}', {
            value: err instanceof Error ? err.message : String(err),
          }),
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
  const pendingJobs = jobs.jobs.filter((job) => !job.manifest && !job.layer);
  const pendingCharts = jobs.jobs.filter((job) => !job.manifest && job.layer);
  const activeDownloads = new Map(downloads.jobs.map((job) => [job.id, job]));
  // A pack that is neither published nor a region job — an area kept offline
  // from the layer panel — has no row of its own until it finishes
  // installing. Without this, a user sent here to watch a download would find
  // the screen saying nothing about it.
  const unlistedDownloads = downloads.jobs.filter((job) => !rowsById.has(job.id));
  // Imagery is its own download — a country of satellite mosaic, with none of
  // a region's map, search or routing — so it is listed apart from the regions
  // rather than sorted in among them as if it were one.
  const chartRows = rows.filter(isChartPack);
  const imageryRows = rows.filter((region) => isImageryPack(region) && !isChartPack(region));
  const regionRows = rows.filter((region) => !isImageryPack(region));

  const jobRow = (job: RegionPackJob) => (
    <View key={job.id} style={styles.regionRow}>
      <View style={styles.regionInfo}>
        <Text style={styles.rowText}>{job.name}</Text>
        <Text style={job.status === 'failed' ? styles.error : styles.muted}>
          {job.status === 'failed' ? job.error || job.detail : job.detail}
        </Text>
      </View>
      {job.status === 'failed' ? (
        <Text style={styles.error}>{tr('Failed')}</Text>
      ) : (
        <Text style={styles.rowText}>{Math.round(job.progress * 100)}%</Text>
      )}
    </View>
  );

  const packRow = (region: RegionPackManifest) => {
    // A chart's worth is its age, so an installed one says when it was fetched.
    const kept =
      isChartPack(region) && local.has(region.id)
        ? chartOffline.describe(local.get(region.id)!.manifest)
        : null;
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
              : `${mb(totalBytes)}${region.custom ? tr(' · custom') : ''}${
                  installed
                    ? installed.manifest.version < region.version
                      ? tr(' · update available')
                      : tr(' · downloaded')
                    : ''
                }`}
          </Text>
          {kept && !active ? (
            <Text style={kept.old ? styles.error : styles.muted}>{kept.label}</Text>
          ) : null}
        </View>
        {kept && !active && !chartOffline.busy ? (
          <Button
            onPress={() => chartOffline.refresh(kept.manifest)}
            testID={`chart-refresh-${region.id}`}
          >
            {tr('Refresh')}
          </Button>
        ) : null}
        {active ? (
          action === null ? (
            <ActivityIndicator />
          ) : (
            <Button
              kind={action === 'cancel' ? 'tonal' : 'filled'}
              onPress={() =>
                action === 'cancel' ? downloads.cancel(region.id) : downloads.start(region)
              }
              testID={`region-${action}-${region.id}`}
            >
              {action === 'cancel'
                ? tr('Cancel')
                : action === 'resume'
                  ? tr('Resume')
                  : tr('Retry')}
            </Button>
          )
        ) : installed && installed.manifest.version >= region.version ? (
          <Button
            kind="tonal"
            onPress={() => void remove(region.id)}
            testID={`region-delete-${region.id}`}
          >
            {tr('Delete')}
          </Button>
        ) : (
          <Button onPress={() => downloads.start(region)} testID={`region-download-${region.id}`}>
            {installed ? tr('Update') : tr('Download')}
          </Button>
        )}
      </View>
    );
  };

  return (
    <View>
      <Text style={styles.muted}>
        {tr(
          'Draw any rectangle on the map. Atlas extracts its map tiles in the background and adds routing and search from the smallest published region that fully contains it.',
        )}
      </Text>
      <SettingAnchor id="draw-region">
        <View style={styles.buttonRow}>
          <Button onPress={onDrawRegion} testID="region-draw">
            {tr('Draw custom region')}
          </Button>
        </View>
      </SettingAnchor>
      <SettingAnchor id="region-auto-update">
        <View style={styles.switchRow}>
          <Text style={styles.rowText}>{tr('Auto-update on Wi-Fi')}</Text>
          <Switch
            value={offlinePrefs.autoUpdate}
            onValueChange={offlinePrefs.setAutoUpdate}
            testID="region-auto-update"
          />
        </View>
      </SettingAnchor>
      <Text style={styles.muted}>
        {tr(
          'Downloads keep running when you leave Atlas, and continue where they stopped if the connection drops. Rebuilt regions are fetched again automatically over Wi-Fi.',
        )}
      </Text>
      {regionsError ? <Text style={styles.muted}>{regionsError}</Text> : null}
      {jobs.error ? <Text style={styles.error}>{jobs.error}</Text> : null}
      {chartOffline.offered || chartRows.length > 0 || pendingCharts.length > 0 ? (
        <>
          <SettingAnchor id="offline-charts">
            <Text style={styles.subheading}>{tr('Nautical charts')}</Text>
            <Text style={styles.muted}>
              {tr(
                'Turn on Nautical chart, frame the water you want, and choose “Keep this area’s chart offline” in Map layers. Kartverket updates the chart every two weeks.',
              )}
            </Text>
            {pendingCharts.map(jobRow)}
            {chartRows.map(packRow)}
          </SettingAnchor>
        </>
      ) : null}
      <SettingAnchor id="offline-imagery">
        <Text style={styles.subheading}>{tr('Satellite imagery')}</Text>
        <Text style={styles.muted}>
          {tr(
            'Online, the satellite layer streams Esri’s detailed imagery, which may not be stored. For when there is no connection, keep Kartverket’s 10 m Sentinel-2 mosaic of mainland Norway — the sharpest imagery Atlas is allowed to save — and the layer falls back to it by itself.',
          )}
        </Text>
        {imageryRows.map(packRow)}
        {imageryRows.length === 0 && regions !== null && !regionsError ? (
          <Text style={styles.muted}>{tr('Not published on this server yet.')}</Text>
        ) : null}
      </SettingAnchor>
      <SettingAnchor id="offline-regions">
        <Text style={styles.subheading}>{tr('Regions')}</Text>
        {pendingJobs.map(jobRow)}
        {unlistedDownloads.map((job) => (
          <View key={job.id} style={styles.regionRow}>
            <View style={styles.regionInfo}>
              <Text style={styles.rowText}>{job.name}</Text>
              <Text style={job.phase === 'failed' ? styles.error : styles.muted}>
                {packJobLabel(job)}
              </Text>
            </View>
            {packJobAction(job) === 'cancel' ? (
              <Button
                kind="tonal"
                onPress={() => downloads.cancel(job.id)}
                testID={`region-cancel-${job.id}`}
              >
                {tr('Cancel')}
              </Button>
            ) : (
              <ActivityIndicator />
            )}
          </View>
        ))}
        {regionRows.length === 0 && pendingJobs.length === 0 && !regionsError ? (
          <Text style={styles.muted}>
            {regions === null ? tr('Loading…') : tr('No regions published.')}
          </Text>
        ) : null}
        {regionRows.map(packRow)}
      </SettingAnchor>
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
    setMessage(problem ?? tr('Saved — reconnecting to the new server.'));
  }, [storage, draft]);

  const reset = useCallback(async () => {
    if (!storage) return;
    await setServerOrigin(storage, '');
    setMessage(tr('Reset to the default server.'));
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
        <Button disabled={!storage || !dirty} onPress={() => void save()} testID="server-save">
          {tr('Save')}
        </Button>
        {!isDefault ? (
          <Button
            kind="tonal"
            disabled={!storage}
            onPress={() => void reset()}
            testID="server-reset"
          >
            {tr('Reset to default')}
          </Button>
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
          <Text style={styles.statusGroupName}>{tr('Needs attention')}</Text>
          {affected.map(renderSource)}
        </View>
      ) : null}
      <View style={styles.buttonRow}>
        <Button
          kind="tonal"
          disabled={status.loading}
          onPress={status.refresh}
          testID="status-refresh"
        >
          {status.loading ? tr('Checking…') : tr('Refresh')}
        </Button>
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
      <Button kind="tonal" disabled={status.checking} onPress={status.check} testID="status-check">
        {status.checking ? tr('Checking upstreams…') : tr('Re-check every upstream now')}
      </Button>
      {status.error && !status.data ? (
        <Text style={styles.error}>
          {tr('Status unavailable — {error}.', { error: status.error })}
        </Text>
      ) : null}
      {!status.data && !status.error ? <Text style={styles.muted}>{tr('Loading…')}</Text> : null}
      {status.data && other.length > 0 ? (
        <Button
          kind="tonal"
          onPress={() => setShowAllSources((current) => !current)}
          accessibilityState={{ expanded: showAllSources }}
          testID="status-show-sources"
        >
          {showAllSources ? tr('Hide') : tr('Show')}
          {tr(' other {count} data sources', { count: other.length })}
        </Button>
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
            {tr('Backend build ')}
            {status.data.gitSha === 'dev' ? 'dev' : status.data.gitSha.slice(0, 8)}
            {tr(
              '. The server checks every data source by itself a few times a day, and also learns from what the app actually uses.',
            )}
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
        {tr('Version {jsVersion} · app binary {current}', { jsVersion: JS_VERSION, current })}
      </Text>
      {update ? (
        // Full APK (native change on the server side — higher versionCode).
        <>
          <View style={styles.buttonRow}>
            <Button disabled={busy} onPress={download} testID="app-update-download">
              {phase === 'downloading'
                ? tr('Downloading {versionName}… {progress} %', {
                    versionName: update.versionName,
                    progress: Math.round(progress * 100),
                  })
                : phase === 'installing'
                  ? tr('Installing {versionName}…', { versionName: update.versionName })
                  : tr('Update to {versionName} ({mb})', {
                      versionName: update.versionName,
                      mb: mb(update.bytes),
                    })}
            </Button>
          </View>
          {phase === 'permission' ? (
            <Text style={styles.muted}>
              {tr('Allow Atlas to install apps, then come back — the update starts by itself.')}
            </Text>
          ) : null}
          {phase === 'installing' ? (
            <Text style={styles.muted}>
              {tr(
                "Confirm in Android's installer. Atlas closes while it updates; open it again afterwards.",
              )}
            </Text>
          ) : null}
          {phase === 'error' ? (
            <Text style={styles.muted}>
              {tr('Update failed: {error}. Tap Update to try again.', { error })}
            </Text>
          ) : null}
        </>
      ) : null}
      {ota.enabled ? (
        ota.status === 'ready' ? (
          <View style={styles.buttonRow}>
            <Button onPress={ota.restart} testID="ota-restart-settings">
              {tr('Restart to finish update')}
            </Button>
          </View>
        ) : (
          <View style={styles.buttonRow}>
            <Button
              kind="tonal"
              disabled={ota.status === 'checking' || ota.status === 'downloading'}
              onPress={ota.check}
              testID="ota-check"
            >
              {ota.status === 'checking'
                ? tr('Checking…')
                : ota.status === 'downloading'
                  ? tr('Downloading…')
                  : tr('Check for updates')}
            </Button>
            {/* The update restart's own path, minus the update: the device
                regression has no update server to stage one from. */}
            <Button kind="tonal" onPress={ota.restart} testID="app-restart">
              {tr('Restart app')}
            </Button>
            {ota.status === 'uptodate' ? (
              <Text style={styles.muted}>{tr('Up to date.')}</Text>
            ) : null}
            {ota.status === 'error' ? (
              <Text style={styles.muted}>{tr('Check failed.')}</Text>
            ) : null}
          </View>
        )
      ) : !update ? (
        <Text style={styles.muted}>{tr('Up to date.')}</Text>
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
      <SettingAnchor id="stream-tiles">
        <View style={styles.switchRow}>
          <Text style={styles.rowText}>{tr('Always stream map tiles')}</Text>
          <Switch
            value={tiles.preferOnline}
            onValueChange={tiles.setPreferOnline}
            testID="prefer-online-tiles"
          />
        </View>
      </SettingAnchor>
      <Text style={styles.muted}>
        {tiles.preferOnline
          ? tr(
              'Tiles come from the server; downloaded regions are used only when it is unreachable.',
            )
          : tiles.coveringPack && tiles.packHasTiles
            ? tr('Drawing downloaded tiles from {name}.', {
                name: tiles.coveringPack.manifest.name,
              })
            : tr('Downloaded regions are used automatically wherever they cover the map.')}
      </Text>
      <SettingAnchor id="offline-badge">
        <View style={styles.switchRow}>
          <Text style={styles.rowText}>{tr('Show offline map badge')}</Text>
          <Switch
            value={tiles.showOfflineBadge}
            onValueChange={tiles.setShowOfflineBadge}
            testID="offline-badge-toggle"
          />
        </View>
      </SettingAnchor>
      <Text style={styles.muted}>
        {tr('A small cloud icon beside map contributions while downloaded tiles are in use.')}
      </Text>
    </View>
  );
}

const STYLE_COLORS = [
  ['landColor', tr('Land')],
  ['waterColor', tr('Water')],
  ['roadColor', tr('Roads')],
  ['pathColor', tr('Paths & tracks')],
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
            placeholder={tr('Atlas default')}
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
          <Text style={styles.mapColorDefaultText}>{tr('Default')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const THEME_NAMES = { system: tr('System'), light: tr('Light||theme'), dark: tr('Dark') } as const;

/** Kept on this phone only. The language is read once at startup, so a new one asks for a restart. */
function LanguageSection() {
  const [choice, setChoice] = useState(savedLanguageChoice);
  const [voiceMissing, setVoiceMissing] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void norwegianVoiceMissing().then((missing) => {
      if (!cancelled) setVoiceMissing(missing);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const next = resolveLanguage(choice, deviceLanguage());
  return (
    <>
      <SettingAnchor id="language">
        <Text style={styles.heading}>{tr('Language')}</Text>
        <View style={styles.themeRow} accessibilityRole="radiogroup">
          {LANGUAGE_CHOICES.map((option) => (
            <Pressable
              key={option}
              style={[styles.themeOption, choice === option && styles.themeOptionOn]}
              onPress={() => {
                saveLanguageChoice(option);
                setChoice(option);
              }}
              accessibilityRole="radio"
              accessibilityState={{ checked: choice === option }}
              testID={`language-${option}`}
            >
              <Text style={[styles.themeOptionText, choice === option && styles.themeOptionTextOn]}>
                {option === 'system' ? tr('System') : LANGUAGE_NAMES[option]}
              </Text>
            </Pressable>
          ))}
        </View>
      </SettingAnchor>
      {next === getLanguage() ? null : (
        <Pressable
          style={styles.themeOption}
          onPress={() => void relaunchIntoUpdate()}
          accessibilityRole="button"
          testID="language-restart"
        >
          <Text style={styles.themeOptionText}>{tr('Restart Atlas to change language')}</Text>
        </Pressable>
      )}
      <Text style={styles.muted}>{tr('Spoken directions follow the language too.')}</Text>
      {next === 'nb' && voiceMissing ? (
        <Text style={styles.muted}>
          {tr(
            'This phone has no Norwegian voice yet. Install one in Android’s text-to-speech settings, or directions are read by the voice it has.',
          )}
        </Text>
      ) : null}
    </>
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
      <Text style={styles.muted}>{tr('Pick a swatch or enter any #RRGGBB colour.')}</Text>
      <SettingAnchor id="map-colours">
        {STYLE_COLORS.map(([key, label]) => (
          <StyleColorInput key={key} editor={editor} colorKey={key} label={label} />
        ))}
      </SettingAnchor>
      <SettingAnchor id="label-size">
        <ScaleChoices
          label={tr('Label size')}
          value={editor.value.labelScale}
          choices={[0.75, 1, 1.25, 1.5]}
          onChange={editor.setLabelScale}
        />
      </SettingAnchor>
      <SettingAnchor id="poi-size">
        <ScaleChoices
          label={tr('Points of interest')}
          value={editor.value.poiScale}
          choices={[0.5, 1, 1.25, 1.5]}
          onChange={editor.setPoiScale}
        />
      </SettingAnchor>
      <SettingAnchor id="map-style-reset">
        <View style={styles.buttonRow}>
          <Button kind="tonal" onPress={editor.reset}>
            {tr('Reset map style')}
          </Button>
        </View>
      </SettingAnchor>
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
        placeholder={tr('Name, e.g. Trail run')}
        placeholderTextColor={theme.textMuted}
        testID={`${testPrefix}-name`}
      />
      {base !== undefined && onBaseChange ? (
        <>
          <Text style={styles.muted}>{tr('Works like')}</Text>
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
      <Text style={styles.muted}>{tr('Icon')}</Text>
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
              accessibilityLabel={tr('Icon: {key}', { key })}
              testID={`${testPrefix}-icon-${key}`}
            >
              <Icon color={on ? theme.accent : theme.icon} size={20} />
            </Pressable>
          );
        })}
      </View>
      <View style={styles.buttonRow}>
        <Button
          disabled={!label.trim()}
          onPress={() => onSubmit(label, icon)}
          testID={`${testPrefix}-save`}
        >
          {submitLabel}
        </Button>
        <Button kind="tonal" onPress={onCancel}>
          {tr('Cancel')}
        </Button>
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
        {tr(
          'Order the map switcher, hide the activities you never use, make profiles of your own and choose the layers each one starts with. These choices sync with your account; quick layer changes stay on this device.',
        )}
      </Text>
      {all.map((profile, index) => {
        const Icon = mapProfileIcon(profile.icon);
        const visible = preferences.value.visible.includes(profile.id);
        const onlyVisible = visible && preferences.value.visible.length === 1;
        const preferred = new Set(preferences.preferredLayers(profile.id));
        const offered = layersForProfile(overlays.allCatalog, profile.id);
        const base = mapProfile(profile.base);
        return (
          <SettingAnchor
            id={profileSettingId(profile.id)}
            style={styles.profileCard}
            key={profile.id}
          >
            <View style={styles.profileHead}>
              <View style={[styles.profileName, !visible && styles.profileNameHidden]}>
                <Icon color={theme.icon} size={21} />
                <View style={styles.profileNameText}>
                  <Text style={styles.rowText} numberOfLines={1}>
                    {profile.label}
                  </Text>
                  {profile.custom ? (
                    <Text style={styles.muted}>{tr('Like {label}', { label: base.label })}</Text>
                  ) : null}
                </View>
              </View>
              <View style={styles.profileOrder}>
                <Pressable
                  style={[styles.profileOrderButton, index === 0 && styles.buttonDisabled]}
                  disabled={index === 0}
                  onPress={() => preferences.move(profile.id, -1)}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Move {label} up', { label: profile.label })}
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
                  accessibilityLabel={tr('Move {label} down', { label: profile.label })}
                  testID={`profile-down-${profile.id}`}
                >
                  <Text style={styles.profileOrderGlyph}>↓</Text>
                </Pressable>
              </View>
              <Switch
                value={visible}
                disabled={onlyVisible}
                onValueChange={(on) => preferences.setVisible(profile.id, on)}
                accessibilityLabel={tr('Show {label} in the map switcher', {
                  label: profile.label,
                })}
                testID={`profile-visible-${profile.id}`}
              />
            </View>
            {editing === profile.id && profile.custom ? (
              <ProfileIdentityForm
                initialLabel={profile.label}
                initialIcon={profile.icon}
                submitLabel={tr('Save')}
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
                  {tr('Reset to defaults')}
                </Text>
              </Pressable>
              {profile.custom ? (
                <>
                  <Pressable
                    onPress={() => setEditing(editing === profile.id ? null : profile.id)}
                    accessibilityRole="button"
                    testID={`profile-rename-${profile.id}`}
                  >
                    <Text style={styles.profileAction}>{tr('Rename or change icon')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      Alert.alert(
                        tr('Delete profile'),
                        tr('Delete the profile “{label}”?', { label: profile.label }),
                        [
                          { text: tr('Cancel'), style: 'cancel' },
                          {
                            text: tr('Delete'),
                            style: 'destructive',
                            onPress: () => {
                              if (activeProfileId === profile.id) onPickProfile(profile.base);
                              preferences.deleteCustom(profile.id);
                            },
                          },
                        ],
                      )
                    }
                    accessibilityRole="button"
                    testID={`profile-delete-${profile.id}`}
                  >
                    <Text style={[styles.profileAction, styles.profileActionDanger]}>
                      {tr('Delete')}
                    </Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          </SettingAnchor>
        );
      })}
      {creating ? (
        <View style={styles.profileCard}>
          <Text style={styles.rowText}>{tr('New profile')}</Text>
          <Text style={styles.muted}>
            {tr(
              'A profile of your own borrows the map, layers and travel mode of the one it works like; you choose its name, icon and starting layers.',
            )}
          </Text>
          <ProfileIdentityForm
            initialLabel=""
            initialIcon={mapProfile(newBase).icon}
            base={newBase}
            onBaseChange={setNewBase}
            submitLabel={tr('Create profile')}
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
          <SettingAnchor id="new-profile">
            <Button
              disabled={preferences.value.custom.length >= MAX_CUSTOM_PROFILES}
              onPress={() => setCreating(true)}
              testID="profile-new"
            >
              {tr('New profile')}
            </Button>
          </SettingAnchor>
        ) : null}
        <SettingAnchor id="reset-profiles">
          <Button
            kind="tonal"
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
              Alert.alert(tr('Reset every profile'), tr('Your own profiles will be deleted.'), [
                { text: tr('Cancel'), style: 'cancel' },
                { text: tr('Reset'), style: 'destructive', onPress: resetAll },
              ]);
            }}
            testID="profile-reset-all"
          >
            {tr('Reset all profiles')}
          </Button>
        </SettingAnchor>
      </View>
    </View>
  );
}

function diagnosticSize(bytes: number): string {
  if (bytes < 1024) return bytes === 0 ? tr('Nothing recorded yet') : `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const TRIP_OUTCOME_LABEL: Record<string, string> = {
  arrived: tr('arrived'),
  'ended-early': tr('ended early'),
  failed: tr('failed to start'),
  interrupted: tr('interrupted'),
};

/** "14:43 · 27m 41s · 34.2 km · 2 reroutes · ended early" */
function tripSummaryLine(trip: NavDiagnosticTrip): string {
  const parts: string[] = [];
  if (trip.durationMs > 0) parts.push(formatLogDuration(trip.durationMs));
  if (trip.distanceM > 0) parts.push(fmtDistanceM(trip.distanceM));
  if (trip.routeChanges > 0) {
    parts.push(trn(trip.routeChanges, '{n} reroute', '{n} reroutes'));
  }
  parts.push(diagnosticSize(trip.bytes));
  parts.push(TRIP_OUTCOME_LABEL[trip.outcome ?? ''] ?? tr('recording'));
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
    ? `${new Date(startedMs).toLocaleDateString(languageTag())} ${fmtClock(startedMs)}`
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
          {tr('Uploaded · reference {uploaded}', { uploaded: trip.uploaded })}
        </Text>
      ) : trip.uploadError ? (
        <Text style={styles.error} numberOfLines={2}>
          {trip.uploadError}
        </Text>
      ) : null}
      <View style={styles.buttonRow}>
        <Button
          disabled={busy || trip.uploaded !== null}
          onPress={() => {
            setBusy(true);
            void diagnostics
              .upload(trip.id)
              .then((reference) =>
                onMessage(tr('Uploaded. Reference for support: {reference}', { reference })),
              )
              .catch((error: unknown) =>
                onMessage(error instanceof Error ? error.message : tr('Diagnostic upload failed.')),
              )
              .finally(() => setBusy(false));
          }}
          testID={`nav-diagnostics-upload-${trip.id}`}
        >
          {trip.uploaded ? tr('Uploaded') : busy ? tr('Uploading…') : tr('Upload')}
        </Button>
        <Button
          kind="tonal"
          onPress={() => {
            void diagnostics.share(trip.id).then((shared) => {
              if (!shared) onMessage(tr('That trip is no longer on this device.'));
            });
          }}
          testID={`nav-diagnostics-share-${trip.id}`}
        >
          {tr('Share')}
        </Button>
        <Button
          kind="tonal"
          onPress={() => void diagnostics.remove(trip.id)}
          testID={`nav-diagnostics-delete-${trip.id}`}
        >
          {tr('Delete')}
        </Button>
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
      <SettingAnchor id="nav-diagnostics">
        <View style={styles.switchRow}>
          <Text style={styles.rowText}>{tr('Record navigation diagnostics')}</Text>
          <Switch
            value={diagnostics.enabled}
            onValueChange={(on) => {
              setMessage(null);
              diagnostics.setEnabled(on);
            }}
            testID="nav-diagnostics"
          />
        </View>
      </SettingAnchor>
      <Text style={styles.muted}>
        {tr(
          'Saves raw GPS fixes, accuracy, speed and heading; the calculated route and maneuvers; route matching, dead reckoning, service handoffs, reroutes and the voice prompts you hear. One log per trip, kept until the list below fills up. Long-press the guidance banner while driving to mark a moment. The switches sync with your account; the logs stay on this phone.',
        )}
      </Text>
      <SettingAnchor id="diagnostics-upload">
        <View style={styles.switchRow}>
          <Text style={styles.rowText}>{tr('Upload finished trips automatically')}</Text>
          <Switch
            value={diagnostics.autoUpload}
            onValueChange={(on) => {
              setMessage(null);
              diagnostics.setAutoUpload(on);
            }}
            testID="nav-diagnostics-auto-upload"
          />
        </View>
      </SettingAnchor>
      <Text style={styles.muted}>
        {tr(
          'Sends each trip to Atlas when it ends — including a trip you end before arriving. A trip that could not be sent (no coverage) is retried at the next trip or app start.',
        )}
      </Text>
      <Text style={styles.muted}>
        {diagnostics.trips.length === 0
          ? tr('No trips recorded yet.')
          : `${trn(diagnostics.trips.length, '{n} trip', '{n} trips')} · ${diagnosticSize(
              diagnostics.sizeBytes,
            )}${pending > 0 ? tr(' · {pending} not uploaded', { pending }) : ''}`}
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
          <Button
            kind="tonal"
            onPress={() => {
              void diagnostics.clear().then(() => setMessage(tr('All diagnostic logs cleared.')));
            }}
            testID="nav-diagnostics-clear"
          >
            {tr('Clear all logs')}
          </Button>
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
      setLookup({ state: 'failed', text: tr('That isn’t a Norwegian registration number.') });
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
      <Text style={styles.heading}>{tr('Vehicle')}</Text>
      <SettingAnchor id="vehicle-plate">
        <Text style={styles.muted}>{tr('Registration number (Norway)')}</Text>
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
            accessibilityLabel={tr('Registration number')}
            testID="vehicle-plate"
          />
          <Button
            disabled={lookup?.state === 'busy' || !plate.trim()}
            onPress={() => void runLookup()}
            testID="vehicle-lookup"
          >
            {lookup?.state === 'busy' ? tr('Looking up…') : tr('Look up')}
          </Button>
        </View>
      </SettingAnchor>
      {lookup?.state === 'done' ? (
        <View testID="vehicle-lookup-result">
          <Text style={styles.rowText}>{lookup.text}</Text>
          <Text style={styles.muted}>{lookup.note}</Text>
        </View>
      ) : null}
      {lookup?.state === 'failed' ? <Text style={styles.error}>{lookup.text}</Text> : null}
      <SettingAnchor id="vehicle-type">
        {radio(
          tr('Vehicle type'),
          [
            [false, tr('Ordinary car')],
            [true, tr('Taller or slower')],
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
                ['heightM', tr('Height (m)'), 2.8],
                ['widthM', tr('Width (m)'), 2.2],
                ['topSpeedKph', tr('Cruising speed (km/h)'), 80],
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
      </SettingAnchor>
      <Text style={styles.muted}>
        {current
          ? tr(
              'Routes avoid the height restrictions in the map data and are timed at your cruising speed — which can change the road chosen, not just the arrival time. Measure the height including roof fittings, and treat this as help avoiding low bridges rather than a guarantee that every one on the route has been checked. The Height restrictions layer in Drive shows the clearances the road authority records.',
            )
          : tr(
              'Set a height and cruising speed if you drive something taller or slower than a car.',
            )}
      </Text>
      <SettingAnchor id="tolls">
        <Text style={styles.subheading}>{tr('Tolls')}</Text>
        {radio(
          tr('Toll class'),
          [
            ['small', tr('Up to 3.5 t')],
            ['large', tr('Over 3.5 t')],
          ] as const,
          toll.size,
          (size) => vehicle.setTollVehicle({ ...toll, size, heavyM1: false }),
        )}
        {radio(
          tr('Fuel'),
          [
            ['fossil', tr('Petrol / diesel')],
            ['electric', tr('Electric')],
          ] as const,
          toll.fuel,
          (fuel) => vehicle.setTollVehicle({ ...toll, fuel }),
        )}
      </SettingAnchor>
      <SettingAnchor id="autopass">
        <View style={styles.switchRow}>
          <Text style={styles.rowText}>{tr('AutoPASS agreement and tag')}</Text>
          <Switch
            value={toll.autopass}
            onValueChange={(autopass) => vehicle.setTollVehicle({ ...toll, autopass })}
            testID="vehicle-autopass"
          />
        </View>
      </SettingAnchor>
      <Text style={styles.muted}>
        {tr(
          'Driving routes show an estimated toll total from the road authority’s published rates, timed for leaving now. With an agreement a small vehicle pays 20 % less; electric cars usually pay less again, but most schemes do not publish that rate, so the estimate says when it used the petrol price instead. Hybrids pay as petrol; hydrogen as electric.',
        )}
        {toll.heavyM1
          ? ` ${tr('This vehicle is over 3.5 t but registered as a passenger car (M1), which pays the small-vehicle rate only with an agreement.')}`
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
        {tr('Your courses, imported activities and watch locations are in Collections → Garmin.')}
      </Text>
      {garmin.connected ? (
        <View>
          <Text style={styles.subheading}>{tr('Import new activities')}</Text>
          <View style={styles.themeRow} accessibilityRole="radiogroup">
            {(
              [
                ['off', tr('Off')],
                ['sixHours', tr('Every 6 h')],
                ['daily', tr('Daily')],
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
            {tr(
              'On this device, while Atlas is open or the next time it opens. New GPS activities are filed into Garmin activities by sport, and each check also fills in older history until all of it is imported. Turn this on for one device only, so two don’t import the same activity at once.',
            )}
          </Text>
          <Button
            kind="tonal"
            disabled={garmin.busy}
            onPress={() => void garmin.disconnect()}
            testID="garmin-disconnect"
          >
            {tr('Disconnect')}
          </Button>
          <Text style={styles.muted}>
            {tr(
              'Disconnect removes Atlas’s stored sign-in. Revoke access from your Garmin account if needed.',
            )}
          </Text>
        </View>
      ) : garmin.mfaRequired ? (
        <View>
          <TextInput
            style={styles.input}
            placeholder={tr('Garmin verification code')}
            value={code}
            onChangeText={setCode}
            autoComplete="one-time-code"
            testID="garmin-code"
          />
          <Button
            disabled={garmin.busy || !code.trim()}
            onPress={() => {
              void garmin.completeMfa(code.trim());
              setCode('');
            }}
            testID="garmin-verify"
          >
            {tr('Verify')}
          </Button>
        </View>
      ) : (
        <View>
          <TextInput
            style={styles.input}
            placeholder={tr('Garmin email')}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            testID="garmin-email"
          />
          <TextInput
            style={styles.input}
            placeholder={tr('Garmin password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="password"
            testID="garmin-password"
          />
          <Button
            disabled={garmin.busy || !email.trim() || !password}
            onPress={() => {
              void garmin.connect(email.trim(), password);
              setPassword('');
            }}
            testID="garmin-connect"
          >
            {tr('Connect Garmin')}
          </Button>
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
  chartOffline,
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
  chartOffline: ChartOffline;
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
  /** The control a search led to in that section. */
  const [target, setTarget] = useState<string | null>(null);
  // Kept while a hit is open, so that Back returns to the other hits.
  const [query, setQuery] = useState('');
  const menuOffset = useRef(0);
  const sheet = useRef<BottomSheetHandle>(null);
  const searchInput = useRef<TextInput>(null);
  /** Cancels a section that is waiting for the keyboard to go. */
  const leaving = useRef<() => void>(undefined);
  // Only on the way *in*: while the sheet is up the user owns the drill-down,
  // so a re-render must not yank them back to where they were sent.
  useEffect(() => {
    if (!visible) return;
    setSection(requestedSection ?? null);
    // On the way out, not in: the page reads where to start as it is drawn, before this runs.
    return () => {
      leaving.current?.();
      setSection(null);
      setTarget(null);
      setQuery('');
      menuOffset.current = 0;
    };
  }, [visible, requestedSection]);
  const hits = useMemo(
    () =>
      searchSettings('android', query, {
        layers: overlays.catalog,
        profiles: profilePreferences.profiles,
      }),
    [query, overlays.catalog, profilePreferences.profiles],
  );
  const searching = query.trim() !== '';
  const open = (next: SettingsSectionId, control: string | null = null) => {
    leaving.current?.();
    searchInput.current?.blur();
    leaving.current = afterKeyboardHides(() => {
      setSection(next);
      setTarget(control);
    });
  };
  const back = () => {
    setSection(null);
    setTarget(null);
  };
  const active = SETTINGS_SECTIONS.find((s) => s.id === section);
  return (
    <BottomSheet
      ref={sheet}
      visible={visible}
      onClose={onClose}
      onBack={() => {
        if (section !== null) back();
        else if (query) setQuery('');
        else return onBack();
        return true;
      }}
      initialSnap="half"
      bottomInset={bottomInset}
      testID="settings-sheet"
    >
      {active ? (
        <Pressable
          style={styles.sectionHeader}
          onPress={back}
          accessibilityRole="button"
          accessibilityLabel={tr('Back to settings menu')}
          testID="settings-back"
        >
          <ChevronLeftIcon color={theme.accent} />
          <Text style={[styles.title, styles.headerTitle]}>{active.label}</Text>
        </Pressable>
      ) : (
        <>
          <Text style={styles.title}>{tr('Settings')}</Text>
          <SettingsSearchField
            input={searchInput}
            query={query}
            onQuery={setQuery}
            onFocus={() => sheet.current?.snapTo('full')}
            onSubmit={() => {
              if (hits[0]) open(hits[0].section, hits[0].target);
            }}
          />
        </>
      )}
      <SettingsPage
        key={section ?? 'menu'}
        target={target}
        offset={section === null ? menuOffset : undefined}
      >
        {section === null && searching ? (
          <SettingsSearchResults
            query={query}
            hits={hits}
            onPick={(hit: SettingsHit) => open(hit.section, hit.target)}
          />
        ) : null}
        {section === null && !searching
          ? SETTINGS_SECTIONS.map((item) => (
              <Pressable
                key={item.id}
                style={styles.menuRow}
                onPress={() => open(item.id)}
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
            <SettingAnchor id="theme">
              <Text style={styles.heading}>{tr('Theme')}</Text>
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
                      {THEME_NAMES[mode]}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </SettingAnchor>
            <Text style={styles.muted}>
              {tr('System follows this device’s light or dark setting.')}
            </Text>
            <LanguageSection />
            <Text style={styles.heading}>{tr('Map style')}</Text>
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
            <Text style={styles.heading}>{tr('Public transport')}</Text>
            <Text style={styles.muted}>
              {tr('How to reach stops and how cautious connections should be.')}
            </Text>
            <SettingAnchor id="public-transport">
              <View style={styles.themeRow} accessibilityRole="radiogroup">
                {(
                  [
                    ['foot', tr('Walk')],
                    ['bicycle', tr('Own bike')],
                    ['bike_rental', tr('City bike')],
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
                    accessibilityState={{
                      checked: transitPreferences.value.accessMode === mode,
                    }}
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
            </SettingAnchor>
            <SettingAnchor id="walking-pace">
              <Text style={styles.subheading}>{tr('Walking pace')}</Text>
              <View style={styles.themeRow} accessibilityRole="radiogroup">
                {(
                  [
                    [1, tr('Relaxed')],
                    [1.3, tr('Normal')],
                    [1.6, tr('Fast')],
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
                    accessibilityState={{
                      checked: transitPreferences.value.walkSpeedMps === speed,
                    }}
                  >
                    <Text style={styles.themeOptionText}>{label}</Text>
                  </Pressable>
                ))}
              </View>
            </SettingAnchor>
            <SettingAnchor id="transfer-buffer">
              <Text style={styles.subheading}>{tr('Transfer buffer')}</Text>
              <View style={styles.themeRow} accessibilityRole="radiogroup">
                {(
                  [
                    [0, tr('None')],
                    [120, tr('2 min')],
                    [300, tr('5 min')],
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
            </SettingAnchor>
            <SettingAnchor id="walking-tolerance">
              <Text style={styles.subheading}>{tr('Walking tolerance')}</Text>
              <View style={styles.themeRow} accessibilityRole="radiogroup">
                {(
                  [
                    [2, tr('Flexible')],
                    [4, tr('Less')],
                    [8, tr('Minimal')],
                  ] as const
                ).map(([reluctance, label]) => (
                  <Pressable
                    key={reluctance}
                    style={[
                      styles.themeOption,
                      transitPreferences.value.walkReluctance === reluctance &&
                        styles.themeOptionOn,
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
            </SettingAnchor>
            <SettingAnchor id="maximum-transfers">
              <Text style={styles.subheading}>{tr('Maximum transfers')}</Text>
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
            </SettingAnchor>
            {transitPreferences.value.accessMode !== 'foot' ? (
              <SettingAnchor id="bike-route">
                <Text style={styles.subheading}>{tr('Bicycle route to stops')}</Text>
                <View style={styles.themeRow} accessibilityRole="radiogroup">
                  {(
                    [
                      ['quick', tr('Quick')],
                      ['safe', tr('Safer')],
                      ['flat', tr('Flatter')],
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
              </SettingAnchor>
            ) : null}
            <VehicleSection vehicle={vehicle} />
            <SettingAnchor id="direction-arrow">
              <Text style={styles.heading}>{tr('Direction arrow')}</Text>
              <View style={styles.themeRow} accessibilityRole="radiogroup">
                {(
                  [
                    ['auto', tr('Auto')],
                    ['compass', tr('Compass')],
                    ['gps', tr('GPS course')],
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
            </SettingAnchor>
            <Text style={styles.muted}>
              {tr('Auto uses the compass while still and the steadier travel course once moving.')}
            </Text>
            <SettingAnchor id="nav-widgets">
              <Text style={styles.heading}>{tr('Navigation widgets')}</Text>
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
            </SettingAnchor>
            <Text style={styles.muted}>
              {tr('Choose up to three readouts for active guidance.')}
            </Text>
            <SettingAnchor id="mini-window">
              <Text style={styles.heading}>{tr('Mini window')}</Text>
              <View style={styles.switchRow}>
                <Text style={styles.rowText}>{tr('Keep guiding when you leave Atlas')}</Text>
                <Switch
                  value={pip.enabled && pip.available}
                  onValueChange={pip.setEnabled}
                  disabled={!pip.available}
                  testID="nav-pip"
                />
              </View>
            </SettingAnchor>
            <Text style={styles.muted}>
              {pip.blockedByUser
                ? tr('Turned off for Atlas in Android settings.')
                : !pip.available
                  ? tr('This device does not support picture-in-picture.')
                  : tr(
                      'Pressing Home mid-trip shrinks Atlas into a floating window showing the next turn. Tap it to come back.',
                    )}
            </Text>
            {pip.blockedByUser ? (
              <Pressable
                onPress={pip.openSettings}
                accessibilityRole="button"
                testID="open-pip-settings"
              >
                <Text style={styles.linkAction}>{tr('Open picture-in-picture settings')}</Text>
              </Pressable>
            ) : null}
            <Text style={styles.heading}>{tr('Diagnostics')}</Text>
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
            chartOffline={chartOffline}
            onDrawRegion={onDrawRegion}
          />
        ) : null}
        {section === 'account' ? (
          <>
            <SettingAnchor id="account">
              <Text style={styles.heading}>{tr('Account & sync')}</Text>
              <AccountSection sync={sync} storage={storageState} />
            </SettingAnchor>
            {sync.email ? (
              <SettingAnchor id="garmin">
                <GarminSection garmin={garmin} />
              </SettingAnchor>
            ) : null}
            <SettingAnchor id="export">
              <Text style={styles.heading}>{tr('Your data')}</Text>
              <Text style={styles.muted}>
                {tr('Export everything (places, folders, tracks) as a file.')}
              </Text>
              <View style={styles.buttonRow}>
                <Button disabled={transferring} onPress={onExportAll} testID="export-all">
                  {tr('Export all data')}
                </Button>
              </View>
            </SettingAnchor>
            <TransferProgress transfer={transfer} />
          </>
        ) : null}
        {section === 'system' ? (
          <>
            <SettingAnchor id="app-updates">
              <Text style={styles.heading}>{tr('App')}</Text>
              <UpdateSection />
            </SettingAnchor>
            <SettingAnchor id="data-sources">
              <Text style={styles.heading}>{tr('Data sources')}</Text>
              <StatusSection visible={visible && section === 'system'} />
            </SettingAnchor>
            <SettingAnchor id="server">
              <Text style={styles.heading}>{tr('Server')}</Text>
              <ServerSection storage={storage} />
            </SettingAnchor>
          </>
        ) : null}
      </SettingsPage>
      <Button style={styles.closeButton} onPress={active ? back : onClose} testID="settings-close">
        {active ? tr('Back') : tr('Close')}
      </Button>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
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
  buttonDisabled: { opacity: 0.5 },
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
    gap: 8,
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
