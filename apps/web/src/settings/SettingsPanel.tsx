import {
  alertsSummary,
  groupUpstreams,
  statusAlerts,
  overallSummary,
  sweepSummary,
  UPSTREAM_HEALTH_LABEL,
  upstreamDetail,
  useStatus,
  type StatusState,
  type MapProfilePreferencesController,
  type MapStyleEditorController,
  type NavPrefsController,
  type StorageAvailability,
  type GarminState,
  type ThemeModeController,
  type TransitPreferencesController,
  type VehicleProfileController,
  type TransferMonitor,
  useTransferActive,
} from '@atlas/app-hooks';
import { TransferProgress } from '../TransferProgress.js';
import {
  getLanguage,
  resolveLanguage,
  LANGUAGE_CHOICES,
  LANGUAGE_NAMES,
  layersForProfile,
  mapProfile,
  MAP_PROFILE_ICONS,
  MAP_PROFILES,
  MAX_CUSTOM_PROFILES,
  MAX_NAV_WIDGETS,
  MAX_PROFILE_LABEL,
  type MapProfileIcon,
  NAV_WIDGETS,
  profileSettingId,
  searchSettings,
  settingsSectionsFor,
  type SettingsHit,
  type SettingsSectionId,
  type SystemStatus,
  type UpstreamStatus,
  tr,
} from '@atlas/core';
import {
  lookupVehicleRegistry,
  normalizePlate,
  registryAppliedNote,
  registrySummary,
  vehicleFromRegistry,
} from '@atlas/routing';
import { useMemo, useRef, useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, mapProfileIcon } from '../icons.js';
import { LayersPanel } from '../layers/LayersPanel.js';
import type { LayerCatalog } from '../layers/useLayerCatalog.js';
import { AccountPanel } from '../sync/AccountPanel.js';
import { GarminPanel } from './GarminPanel.js';
import { SettingsSearchField, SettingsSearchResults, useRevealSetting } from './SettingsSearch.js';
import type { SyncState } from '../sync/useSync.js';
import { savedLanguageChoice, saveLanguageChoice } from '../language.js';

interface SettingsPanelProps {
  /**
   * Which tab to open on. Seeds the mount only — the panel owns the tab from
   * then on, and it is remounted per open, so a deep link (the planner's
   * vehicle chip) lands on its section without a second source of truth for
   * what is showing.
   */
  section?: SettingsSectionId;
  /** Sources raising alerts (the Settings button's badge), shown on the System tab too. */
  alertCount?: number;
  sync: SyncState;
  garmin: GarminState;
  /** Whether the local database is open — sign-in cannot work without it. */
  storage: StorageAvailability;
  appearance: ThemeModeController;
  mapStyle: MapStyleEditorController;
  navPrefs: NavPrefsController;
  vehicle: VehicleProfileController;
  transitPreferences: TransitPreferencesController;
  layers: LayerCatalog;
  mapZoom: number;
  profilePreferences: MapProfilePreferencesController;
  /** The profile on the map now, so deleting it can fall back to its base. */
  activeProfileId: string;
  onPickProfile: (id: string) => void;
  /** Export everything (rule 5) — also offered on the Collections header. */
  onExportAll: () => void;
  /** The running import or export, shown beside the export button. */
  transfer: TransferMonitor;
  /** Open Collections at a saved item — a Garmin course just copied into Atlas. */
  onClose: () => void;
}

/**
 * The tabs, from the shared section list in `@atlas/core` — the same sections,
 * names and order Android drills into. Map tiles and Offline
 * regions are filtered out there as Android-only, so this is the web six.
 */
const TABS = settingsSectionsFor('web');

const STYLE_COLORS = [
  ['landColor', tr('Land'), '#f5f3ee'],
  ['waterColor', tr('Water'), '#abc9dc'],
  ['roadColor', tr('Roads'), '#d49b5f'],
  ['pathColor', tr('Paths & tracks'), '#a94f4b'],
] as const;

const THEME_NAMES = { system: tr('System'), light: tr('Light||theme'), dark: tr('Dark') } as const;

/** Kept in this browser only. The language is read once at startup, so a new one asks for a reload. */
function LanguageSection() {
  const [choice, setChoice] = useState(savedLanguageChoice);
  return (
    <section className="settings-group" data-setting="language">
      <h3>{tr('Language')}</h3>
      <div className="theme-options" role="radiogroup" aria-label={tr('Language')}>
        {LANGUAGE_CHOICES.map((option) => (
          <button
            type="button"
            role="radio"
            aria-checked={choice === option}
            className={choice === option ? 'theme-option theme-option-on' : 'theme-option'}
            onClick={() => {
              saveLanguageChoice(option);
              setChoice(option);
            }}
            key={option}
          >
            {option === 'system' ? tr('System') : LANGUAGE_NAMES[option]}
          </button>
        ))}
      </div>
      {resolveLanguage(choice, navigator.language) !== getLanguage() && (
        <button type="button" className="theme-option" onClick={() => window.location.reload()}>
          {tr('Reload Atlas to change language')}
        </button>
      )}
      <p className="settings-note">{tr('Spoken directions follow the language too.')}</p>
    </section>
  );
}

function MapStyleSection({ editor }: { editor: MapStyleEditorController }) {
  return (
    <div className="map-style-editor">
      <div className="style-color-grid" data-setting="map-colours">
        {STYLE_COLORS.map(([key, label, fallback]) => {
          const custom = editor.value[key];
          return (
            <label className="style-color" key={key}>
              <span>{label}</span>
              <input
                type="color"
                value={custom ?? fallback}
                onChange={(event) => editor.setColor(key, event.target.value)}
                aria-label={tr('{label} color', { label })}
              />
              {custom && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => editor.setColor(key, null)}
                >
                  {tr('Default')}
                </button>
              )}
            </label>
          );
        })}
      </div>
      <label className="style-range" data-setting="label-size">
        <span>{tr('Label size')}</span>
        <input
          type="range"
          min={75}
          max={150}
          step={5}
          value={Math.round(editor.value.labelScale * 100)}
          onChange={(event) => editor.setLabelScale(Number(event.target.value) / 100)}
        />
        <output>{Math.round(editor.value.labelScale * 100)}%</output>
      </label>
      <label className="style-range" data-setting="poi-size">
        <span>{tr('Points of interest')}</span>
        <input
          type="range"
          min={50}
          max={150}
          step={5}
          value={Math.round(editor.value.poiScale * 100)}
          onChange={(event) => editor.setPoiScale(Number(event.target.value) / 100)}
        />
        <output>{Math.round(editor.value.poiScale * 100)}%</output>
      </label>
      <button
        type="button"
        className="link-button"
        data-setting="map-style-reset"
        onClick={editor.reset}
      >
        {tr('Reset map style')}
      </button>
      <p className="settings-note">
        {tr('Style edits stay on this device and apply to every activity profile.')}
      </p>
    </div>
  );
}

/** A row of icon choices for a profile, as toggle buttons. */
function ProfileIconPicker({
  value,
  onChange,
}: {
  value: MapProfileIcon;
  onChange: (icon: MapProfileIcon) => void;
}) {
  return (
    <div className="profile-icon-picker" role="group" aria-label={tr('Icon')}>
      {MAP_PROFILE_ICONS.map((icon) => {
        const Icon = mapProfileIcon(icon);
        return (
          <button
            key={icon}
            type="button"
            className={`profile-icon-choice${icon === value ? ' on' : ''}`}
            aria-pressed={icon === value}
            aria-label={tr('Icon: {icon}', { icon })}
            onClick={() => onChange(icon)}
          >
            <Icon size={20} />
          </button>
        );
      })}
    </div>
  );
}

/** Name + icon editor, used both to create a profile and to edit one. */
function ProfileIdentityForm({
  initialLabel,
  initialIcon,
  base,
  onBaseChange,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initialLabel: string;
  initialIcon: MapProfileIcon;
  /** Shown as a picker only while creating: a profile's base is fixed. */
  base?: string;
  onBaseChange?: (base: string) => void;
  submitLabel: string;
  onSubmit: (label: string, icon: MapProfileIcon) => void;
  onCancel?: () => void;
}) {
  const [label, setLabel] = useState(initialLabel);
  const [icon, setIcon] = useState<MapProfileIcon>(initialIcon);
  return (
    <form
      className="profile-identity-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (label.trim()) onSubmit(label, icon);
      }}
    >
      <label className="profile-identity-field">
        <span>{tr('Name')}</span>
        <input
          type="text"
          value={label}
          maxLength={MAX_PROFILE_LABEL}
          onChange={(event) => setLabel(event.target.value)}
          placeholder={tr('e.g. Trail run')}
        />
      </label>
      {base !== undefined && onBaseChange && (
        <label className="profile-identity-field">
          <span>{tr('Works like')}</span>
          <select
            value={base}
            onChange={(event) => {
              onBaseChange(event.target.value);
              setIcon(mapProfile(event.target.value).icon);
            }}
          >
            {MAP_PROFILES.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <ProfileIconPicker value={icon} onChange={setIcon} />
      <div className="profile-identity-actions">
        <button
          type="submit"
          className="profile-button profile-button-primary"
          disabled={!label.trim()}
        >
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="link-button" onClick={onCancel}>
            {tr('Cancel')}
          </button>
        )}
      </div>
    </form>
  );
}

function ProfileSettings({
  preferences,
  layers,
  activeProfileId,
  onPickProfile,
}: {
  preferences: MapProfilePreferencesController;
  layers: LayerCatalog;
  activeProfileId: string;
  onPickProfile: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [newBase, setNewBase] = useState('hike');
  const [creating, setCreating] = useState(false);
  const all = preferences.profiles;

  // Match the device-local quick state to a profile's defaults, so a reset
  // shows at once instead of waiting for the next profile switch.
  const applyDefaults = (profileId: string) => {
    const defaults = new Set(mapProfile(profileId).defaultLayers ?? []);
    for (const layer of layersForProfile(layers.allCatalog, profileId)) {
      layers.setProfileOn(profileId, layer.id, defaults.has(layer.id));
    }
  };

  return (
    <>
      <p className="settings-note settings-note-leading">
        {tr(
          'Order the map switcher, hide the activities you never use, make profiles of your own and choose the layers each one starts with. Profile layouts sync with your account; quick layer changes stay on this device.',
        )}
      </p>
      <div className="profile-settings-list">
        {all.map((profile, index) => {
          const Icon = mapProfileIcon(profile.icon);
          const visible = preferences.value.visible.includes(profile.id);
          const onlyVisible = visible && preferences.value.visible.length === 1;
          const preferred = new Set(preferences.preferredLayers(profile.id));
          const offered = layersForProfile(layers.allCatalog, profile.id);
          const base = mapProfile(profile.base);
          return (
            <section
              className={`profile-settings-card${visible ? '' : ' profile-settings-card-hidden'}`}
              key={profile.id}
              aria-label={profile.label}
              data-setting={profileSettingId(profile.id)}
            >
              <div className="profile-settings-head">
                <span className="profile-settings-name">
                  <Icon size={20} />
                  <strong>{profile.label}</strong>
                  {profile.custom && (
                    <span className="profile-settings-base">
                      {tr('Like {label}', { label: base.label })}
                    </span>
                  )}
                </span>
                <span className="profile-settings-order">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={tr('Move {label} up', { label: profile.label })}
                    disabled={index === 0}
                    onClick={() => preferences.move(profile.id, -1)}
                  >
                    <ArrowUpIcon size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={tr('Move {label} down', { label: profile.label })}
                    disabled={index === all.length - 1}
                    onClick={() => preferences.move(profile.id, 1)}
                  >
                    <ArrowDownIcon size={16} />
                  </button>
                </span>
                <label className="profile-visible">
                  <input
                    type="checkbox"
                    checked={visible}
                    disabled={onlyVisible}
                    onChange={(event) => preferences.setVisible(profile.id, event.target.checked)}
                  />
                  {tr('Quick switcher')}
                </label>
              </div>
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
                />
              ) : null}
              {offered.length > 0 ? (
                <div className="profile-layer-options">
                  {offered.map((layer) => {
                    const on = preferred.has(layer.id);
                    return (
                      <label key={layer.id}>
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={(event) => {
                            const next = new Set(preferred);
                            if (event.target.checked) next.add(layer.id);
                            else next.delete(layer.id);
                            preferences.setPreferredLayers(profile.id, [...next]);
                            // Match the device-local quick state to the newly
                            // chosen baseline immediately, including inactive profiles.
                            layers.setProfileOn(profile.id, layer.id, event.target.checked);
                          }}
                        />
                        {layer.title}
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="settings-note">
                  {tr('No overlay layers are available from this server.')}
                </p>
              )}
              <div className="profile-settings-actions">
                <button
                  type="button"
                  className="link-button"
                  disabled={!preferences.customizedLayers(profile.id)}
                  title={
                    profile.custom
                      ? tr('Start with {label}’s default layers again', { label: base.label })
                      : tr('Start with Atlas’s default layers again')
                  }
                  onClick={() => {
                    applyDefaults(profile.id);
                    preferences.resetProfile(profile.id);
                  }}
                >
                  {tr('Reset to defaults')}
                </button>
                {profile.custom && (
                  <>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setEditing(editing === profile.id ? null : profile.id)}
                    >
                      {tr('Rename or change icon')}
                    </button>
                    <button
                      type="button"
                      className="link-button link-danger"
                      onClick={() => {
                        if (
                          !window.confirm(
                            tr('Delete the profile “{label}”?', { label: profile.label }),
                          )
                        )
                          return;
                        if (activeProfileId === profile.id) onPickProfile(profile.base);
                        preferences.deleteCustom(profile.id);
                      }}
                    >
                      {tr('Delete')}
                    </button>
                  </>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {creating ? (
        <section
          className="profile-settings-card profile-settings-new"
          aria-label={tr('New profile')}
        >
          <strong>{tr('New profile')}</strong>
          <p className="settings-note">
            {tr(
              'A profile of your own borrows the map, layers and travel mode of the one it works like; you choose its name, icon and starting layers.',
            )}
          </p>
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
          />
        </section>
      ) : (
        <button
          type="button"
          className="profile-button profile-settings-add"
          data-setting="new-profile"
          disabled={preferences.value.custom.length >= MAX_CUSTOM_PROFILES}
          onClick={() => setCreating(true)}
        >
          {tr('New profile')}
        </button>
      )}
      <button
        type="button"
        className="link-button"
        data-setting="reset-profiles"
        onClick={() => {
          if (
            preferences.value.custom.length > 0 &&
            !window.confirm(tr('Reset every profile? Your own profiles will be deleted.'))
          )
            return;
          for (const profile of all) applyDefaults(profile.id);
          if (preferences.value.custom.some((custom) => custom.id === activeProfileId)) {
            onPickProfile(mapProfile(activeProfileId).id);
          }
          preferences.reset();
        }}
      >
        {tr('Reset all profiles')}
      </button>
    </>
  );
}

/** One upstream row: coloured dot, label, and the most telling timestamp/message. */
function SourceRow({ s }: { s: UpstreamStatus }) {
  return (
    <li className="status-row">
      <span className={`status-dot status-${s.health}`} aria-hidden="true" />
      <span className="status-name" title={UPSTREAM_HEALTH_LABEL[s.health]}>
        {s.label}
      </span>
      <span className={`status-detail${s.warning || s.alert ? ' status-detail-warning' : ''}`}>
        {upstreamDetail(s)}
      </span>
    </li>
  );
}

function StatusSection({ data, status }: { data: SystemStatus; status: StatusState }) {
  const alerts = statusAlerts(data);
  return (
    <>
      <div className="status-overall">
        <span className={`status-dot status-${data.overall}`} aria-hidden="true" />
        <span>{overallSummary(data)}</span>
        <span className="status-sha" title={tr('Backend build')}>
          {data.gitSha === 'dev' ? tr('dev build') : data.gitSha.slice(0, 8)}
        </span>
      </div>
      {alerts.length > 0 && (
        <div className="status-alerts" role="alert" data-testid="status-alerts">
          <div className="status-alerts-title">{alertsSummary(alerts)}</div>
          <ul>
            {alerts.map((a) => (
              <li key={a.id}>
                <strong>{a.label}</strong> — {a.alert}
              </li>
            ))}
          </ul>
        </div>
      )}
      {groupUpstreams(data.sources).map(([group, sources]) => (
        <div key={group} className="status-group">
          <div className="status-group-name">{group}</div>
          <ul className="status-list">
            {sources.map((s) => (
              <SourceRow key={s.id} s={s} />
            ))}
          </ul>
        </div>
      ))}
      <p className="settings-note">{sweepSummary(data)}</p>
      {/*
        Re-probing spends requests on national services that owe us nothing, so
        it stays an explicit button — the page itself only ever reads what the
        server already knows.
      */}
      <button
        type="button"
        className="link-button"
        disabled={status.checking}
        onClick={status.check}
      >
        {status.checking ? tr('Checking upstreams…') : tr('Re-check every upstream now')}
      </button>
    </>
  );
}

/**
 * The described vehicle. Height is the field with consequences, so it leads and
 * says what it does — and, just as importantly, what it does not do: NVDB
 * records 4 850 height restrictions (1 945 with a signed height) where the OSM
 * data behind routing has roughly 2 800 usable numbers, so a route is
 * avoidance help and never proof that every bridge on it was checked.
 *
 * A registration lookup fills both halves from Statens vegvesen's register:
 * the routing profile (only for something taller than a car — an ordinary car
 * must not be given a speed cap) and the toll vehicle, which every car has.
 */
function VehicleSection({ vehicle }: { vehicle: VehicleProfileController }) {
  const current = vehicle.vehicle;
  const toll = vehicle.tollVehicle;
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
      // Commas are how a Norwegian keyboard offers a decimal point.
      const parsed = Number.parseFloat((next[key] ?? '').replace(',', '.'));
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    vehicle.setVehicle({
      heightM: num('heightM', 2.8),
      widthM: num('widthM', 2.2),
      topSpeedKph: num('topSpeedKph', 80),
    });
  };

  const runLookup = async () => {
    const clean = normalizePlate(plate);
    if (!clean) {
      setLookup({ state: 'failed', text: tr('That isn’t a Norwegian registration number.') });
      return;
    }
    setLookup({ state: 'busy' });
    const result = await lookupVehicleRegistry(clean);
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
    <div className="theme-options" role="radiogroup" aria-label={label}>
      {options.map(([option, text]) => (
        <button
          type="button"
          role="radio"
          aria-checked={selected === option}
          className={selected === option ? 'theme-option theme-option-on' : 'theme-option'}
          onClick={() => pick(option)}
          key={String(option)}
        >
          {text}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <h3>{tr('Vehicle')}</h3>
      <form
        className="vehicle-lookup"
        data-setting="vehicle-plate"
        onSubmit={(e) => {
          e.preventDefault();
          void runLookup();
        }}
      >
        <label className="vehicle-field">
          <span>{tr('Registration number (Norway)')}</span>
          <input
            value={plate}
            onChange={(e) => setPlate(e.target.value)}
            placeholder="AB 12345"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            data-testid="vehicle-plate"
          />
        </label>
        <button
          type="submit"
          className="theme-option"
          disabled={lookup?.state === 'busy' || !plate.trim()}
          data-testid="vehicle-lookup"
        >
          {lookup?.state === 'busy' ? tr('Looking up…') : tr('Look up')}
        </button>
      </form>
      {lookup?.state === 'done' && (
        <p className="settings-note" data-testid="vehicle-lookup-result">
          <strong>{lookup.text}</strong>
          <br />
          {lookup.note}
        </p>
      )}
      {lookup?.state === 'failed' && (
        <p className="settings-note settings-error" role="alert">
          {lookup.text}
        </p>
      )}
      <div data-setting="vehicle-type">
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
        {current && (
          <div className="vehicle-fields">
            {(
              [
                ['heightM', tr('Height (m)'), 2.8, 0.05],
                ['widthM', tr('Width (m)'), 2.2, 0.05],
                ['topSpeedKph', tr('Cruising speed (km/h)'), 80, 5],
              ] as const
            ).map(([key, label, fallback, step]) => (
              <label className="vehicle-field" key={key}>
                <span>{label}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step={step}
                  value={value(key, fallback)}
                  onChange={(e) => {
                    const next = {
                      heightM: value('heightM', 2.8),
                      widthM: value('widthM', 2.2),
                      topSpeedKph: value('topSpeedKph', 80),
                      [key]: e.target.value,
                    };
                    setDraft(next);
                  }}
                  onBlur={() => {
                    if (!draft) return;
                    commit(draft);
                    setDraft(null);
                  }}
                />
              </label>
            ))}
          </div>
        )}
      </div>
      <p className="settings-note">
        {current
          ? tr(
              'Routes avoid the height restrictions in the map data and are timed at your cruising speed — which can change the road chosen, not just the arrival time. Measure the height including roof fittings, and treat this as help avoiding low bridges rather than a guarantee that every one on the route has been checked. The Height restrictions layer in Drive shows the clearances the road authority records.',
            )
          : tr(
              'Set a height and cruising speed if you drive something taller or slower than a car.',
            )}
      </p>
      <div data-setting="tolls">
        <h4>{tr('Tolls')}</h4>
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
            ['fossil', tr('Petrol / diesel / hybrid')],
            ['electric', tr('Electric / hydrogen')],
          ] as const,
          toll.fuel,
          (fuel) => vehicle.setTollVehicle({ ...toll, fuel }),
        )}
      </div>
      <label className="settings-check" data-setting="autopass">
        <input
          type="checkbox"
          checked={toll.autopass}
          onChange={(e) => vehicle.setTollVehicle({ ...toll, autopass: e.target.checked })}
        />
        {tr('AutoPASS agreement and tag')}
      </label>
      <p className="settings-note">
        {tr(
          'Driving routes show an estimated toll total from the road authority’s published rates, timed for leaving now. With an agreement a small vehicle pays 20 % less; electric cars usually pay less again, but most schemes do not publish that rate, so the estimate says when it used the petrol price instead.',
        )}
        {toll.heavyM1 &&
          ` ${tr('This vehicle is over 3.5 t but registered as a passenger car (M1), which pays the small-vehicle rate only with an agreement.')}`}
      </p>
    </>
  );
}

/** Settings grouped by task so map, profile, navigation and account controls do not mix. */
export function SettingsPanel({
  section,
  alertCount = 0,
  sync,
  garmin,
  storage,
  appearance,
  mapStyle,
  navPrefs,
  vehicle,
  transitPreferences,
  layers,
  mapZoom,
  profilePreferences,
  activeProfileId,
  onPickProfile,
  onExportAll,
  transfer,
  onClose,
}: SettingsPanelProps) {
  const transferring = useTransferActive(transfer);
  const [tab, setTab] = useState<SettingsSectionId>(section ?? 'appearance');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Pick<SettingsHit, 'target'> | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== '';
  const hits = useMemo(
    () =>
      searchSettings('web', query, {
        layers: layers.catalog,
        profiles: profilePreferences.profiles,
      }),
    [query, layers.catalog, profilePreferences.profiles],
  );
  const openHit = (hit: SettingsHit) => {
    setTab(hit.section);
    setQuery('');
    setFound({ target: hit.target });
  };
  useRevealSetting(page, found);
  // Do not wake every upstream status row until the user opens System.
  const status = useStatus('', tab === 'system');

  /** The section on the page: none while a search has taken its place. */
  const open = searching ? null : tab;
  const current = TABS.find((item) => item.id === tab) ?? TABS[0]!;

  return (
    <aside className="settings-panel" aria-label={tr('Settings')}>
      <div className="settings-header">
        <strong>{tr('Settings')}</strong>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label={tr('Close panel')}
        >
          ✕
        </button>
      </div>
      <SettingsSearchField
        query={query}
        onQuery={setQuery}
        onSubmit={() => {
          if (hits[0]) openHit(hits[0]);
        }}
      />
      {/* A vertical category list beside the page on a desktop-width panel; a
          scrolling strip above it on a narrow one (CSS decides, same markup). */}
      <div className="settings-layout">
        <div
          className="settings-tabs"
          role="tablist"
          aria-label={tr('Settings areas')}
          aria-orientation="vertical"
        >
          {TABS.map((item) => (
            <button
              type="button"
              role="tab"
              aria-selected={!searching && tab === item.id}
              aria-controls="settings-page"
              className={
                !searching && tab === item.id ? 'settings-tab settings-tab-on' : 'settings-tab'
              }
              onClick={() => {
                setTab(item.id);
                setQuery('');
              }}
              title={item.hint}
              key={item.id}
            >
              {item.label}
              {item.id === 'system' && alertCount > 0 && (
                <span
                  className="status-alert-dot"
                  aria-label={tr('{alertCount} need attention', { alertCount })}
                />
              )}
            </button>
          ))}
        </div>

        <div
          className="settings-tab-body"
          id="settings-page"
          role="tabpanel"
          aria-label={searching ? tr('Search results') : current.label}
          ref={page}
        >
          {searching ? (
            <SettingsSearchResults query={query} hits={hits} onPick={openHit} />
          ) : (
            <header className="settings-page-head">
              <h2>{current.label}</h2>
              <p>{current.hint}</p>
            </header>
          )}
          {open === 'appearance' && (
            <>
              <section className="settings-group" data-setting="theme">
                <h3>{tr('Theme')}</h3>
                <div className="theme-options" role="radiogroup" aria-label={tr('Theme')}>
                  {(['system', 'light', 'dark'] as const).map((mode) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={appearance.mode === mode}
                      className={
                        appearance.mode === mode ? 'theme-option theme-option-on' : 'theme-option'
                      }
                      onClick={() => appearance.setMode(mode)}
                      key={mode}
                    >
                      {THEME_NAMES[mode]}
                    </button>
                  ))}
                </div>
                <p className="settings-note">
                  {tr('System follows this device’s light or dark setting.')}
                </p>
              </section>
              <LanguageSection />
              <section className="settings-group">
                <h3>{tr('Map colours & labels')}</h3>
                <MapStyleSection editor={mapStyle} />
              </section>
            </>
          )}

          {open === 'layers' && (
            <section className="settings-group settings-group-plain">
              <LayersPanel layers={layers} mapZoom={mapZoom} />
            </section>
          )}

          {open === 'profiles' && (
            <section className="settings-group settings-group-plain">
              <ProfileSettings
                preferences={profilePreferences}
                layers={layers}
                activeProfileId={activeProfileId}
                onPickProfile={onPickProfile}
              />
            </section>
          )}

          {open === 'navigation' && (
            <>
              <section className="settings-group">
                <h3>{tr('Public transport')}</h3>
                <p className="settings-note">
                  {tr('How to reach stops and how cautious connections should be.')}
                </p>
                <div
                  className="theme-options"
                  role="radiogroup"
                  aria-label={tr('Access to public transport')}
                  data-setting="public-transport"
                >
                  {(
                    [
                      ['foot', tr('Walk')],
                      ['bicycle', tr('Own bike')],
                      ['bike_rental', tr('City bike')],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={transitPreferences.value.accessMode === mode}
                      className={
                        transitPreferences.value.accessMode === mode
                          ? 'theme-option theme-option-on'
                          : 'theme-option'
                      }
                      onClick={() => void transitPreferences.patch({ accessMode: mode })}
                      key={mode}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="style-range" data-setting="walking-pace">
                  <span>{tr('Walking pace')}</span>
                  <input
                    type="range"
                    min={0.8}
                    max={1.8}
                    step={0.1}
                    value={transitPreferences.value.walkSpeedMps}
                    onChange={(event) =>
                      void transitPreferences.patch({ walkSpeedMps: Number(event.target.value) })
                    }
                  />
                  <output>{transitPreferences.value.walkSpeedMps.toFixed(1)} m/s</output>
                </label>
                <label className="style-range" data-setting="transfer-buffer">
                  <span>{tr('Transfer buffer')}</span>
                  <input
                    type="range"
                    min={0}
                    max={600}
                    step={60}
                    value={transitPreferences.value.transferSlackSeconds}
                    onChange={(event) =>
                      void transitPreferences.patch({
                        transferSlackSeconds: Number(event.target.value),
                      })
                    }
                  />
                  <output>
                    {tr('{transferSlackSeconds} min', {
                      transferSlackSeconds: Math.round(
                        transitPreferences.value.transferSlackSeconds / 60,
                      ),
                    })}
                  </output>
                </label>
                <label className="style-range" data-setting="walking-tolerance">
                  <span>{tr('Walking tolerance')}</span>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={transitPreferences.value.walkReluctance}
                    onChange={(event) =>
                      void transitPreferences.patch({ walkReluctance: Number(event.target.value) })
                    }
                  />
                  <output>
                    {transitPreferences.value.walkReluctance <= 2
                      ? tr('Flexible')
                      : transitPreferences.value.walkReluctance <= 5
                        ? tr('Less walking')
                        : tr('Minimal')}
                  </output>
                </label>
                <label className="style-range" data-setting="maximum-transfers">
                  <span>{tr('Maximum transfers')}</span>
                  <input
                    type="range"
                    min={0}
                    max={6}
                    step={1}
                    value={transitPreferences.value.maximumTransfers}
                    onChange={(event) =>
                      void transitPreferences.patch({
                        maximumTransfers: Number(event.target.value),
                      })
                    }
                  />
                  <output>{transitPreferences.value.maximumTransfers}</output>
                </label>
                {transitPreferences.value.accessMode !== 'foot' && (
                  <>
                    <h3>{tr('Bicycle route to stops')}</h3>
                    <div
                      className="theme-options"
                      role="radiogroup"
                      aria-label={tr('Bicycle route preference')}
                      data-setting="bike-route"
                    >
                      {(
                        [
                          ['quick', tr('Quick')],
                          ['safe', tr('Safer')],
                          ['flat', tr('Flatter')],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          type="button"
                          role="radio"
                          aria-checked={transitPreferences.value.bikeOptimisation === mode}
                          className={
                            transitPreferences.value.bikeOptimisation === mode
                              ? 'theme-option theme-option-on'
                              : 'theme-option'
                          }
                          onClick={() => void transitPreferences.patch({ bikeOptimisation: mode })}
                          key={mode}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </section>
              <section className="settings-group">
                <VehicleSection vehicle={vehicle} />
              </section>
              <section className="settings-group">
                <h3>{tr('Direction arrow')}</h3>
                <div
                  className="theme-options"
                  role="radiogroup"
                  aria-label={tr('Direction arrow source')}
                  data-setting="direction-arrow"
                >
                  {(
                    [
                      ['auto', tr('Auto')],
                      ['compass', tr('Compass')],
                      ['gps', tr('GPS course')],
                    ] as const
                  ).map(([source, label]) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={navPrefs.headingSource === source}
                      className={
                        navPrefs.headingSource === source
                          ? 'theme-option theme-option-on'
                          : 'theme-option'
                      }
                      onClick={() => navPrefs.setHeadingSource(source)}
                      key={source}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="settings-note">
                  {tr(
                    'Auto uses the compass while still and the steadier travel course once moving.',
                  )}
                </p>
                <h3>{tr('Navigation widgets')}</h3>
                <div
                  className="theme-options nav-widget-options"
                  role="group"
                  aria-label={tr('Navigation widgets')}
                  data-setting="nav-widgets"
                >
                  {NAV_WIDGETS.map((widget) => {
                    const selected = navPrefs.widgets.includes(widget.id);
                    const full = navPrefs.widgets.length >= MAX_NAV_WIDGETS;
                    return (
                      <button
                        type="button"
                        aria-pressed={selected}
                        className={selected ? 'theme-option theme-option-on' : 'theme-option'}
                        disabled={!selected && full}
                        onClick={() => navPrefs.toggleWidget(widget.id)}
                        key={widget.id}
                      >
                        {widget.label}
                      </button>
                    );
                  })}
                </div>
                <p className="settings-note">
                  {tr('Choose up to three readouts for active guidance.')}
                </p>
              </section>
            </>
          )}

          {open === 'account' && (
            <>
              <section className="settings-group" data-setting="account">
                <h3>{tr('Account & sync')}</h3>
                <AccountPanel sync={sync} storage={storage} />
              </section>
              {sync.email && (
                <section className="settings-group" data-setting="garmin">
                  <GarminPanel garmin={garmin} />
                </section>
              )}
              <section className="settings-group" data-setting="export">
                {/* Also on the Collections header. Two homes on purpose: Android
                keeps it here, and a user who learned it there should find it
                here too (rule 5 is about the data, not one route to it). */}
                <h3>{tr('Your data')}</h3>
                <p className="settings-note">
                  {tr('Export everything — places, folders, tracks and settings — as a file.')}
                </p>
                <button
                  type="button"
                  onClick={onExportAll}
                  disabled={transferring || storage.status !== 'ready'}
                >
                  {tr('Export all data')}
                </button>
                <TransferProgress transfer={transfer} />
              </section>
            </>
          )}

          {open === 'system' && (
            <section className="settings-group" data-setting="data-sources">
              <div className="settings-section-head">
                <h3>{tr('Data sources')}</h3>
                <button
                  type="button"
                  className="link-button"
                  onClick={status.refresh}
                  disabled={status.loading}
                >
                  {status.loading ? tr('Checking…') : tr('Refresh')}
                </button>
              </div>
              {status.error && !status.data && (
                <p className="settings-note settings-error">
                  {tr('Status unavailable — {error}.', { error: status.error })}
                </p>
              )}
              {!status.data && !status.error && <p className="settings-note">{tr('Loading…')}</p>}
              {status.data && <StatusSection data={status.data} status={status} />}
              <p className="settings-note">
                {tr(
                  'The server checks every data source by itself a few times a day, and also learns from what the app actually uses. A source stays “not checked” until one of the two has reached it.',
                )}
              </p>
            </section>
          )}
        </div>
      </div>
    </aside>
  );
}
