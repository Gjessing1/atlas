import type { LayerFilterSwitch, MapProfileController } from '@atlas/app-hooks';
import {
  trData,
  CHART_PARTS,
  groupLayerCatalog,
  MODELLED_LAYER_LABEL,
  NAUTICAL_CHART_ID,
  SHALLOW_WATER_ID,
  type DepthDates,
  searchLayerGroups,
  type LayerMeta,
  type MapProfile,
  tr,
  SEASON_AUTOMATIC,
  SEASON_OPTION,
} from '@atlas/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Pressable } from './Pressable';

import { DepthLayerDetails } from '../depth/DepthControls';
import type { OverlaysController } from '../layers/useOverlays';
import type { FishHunt } from '../potential/useFishHunt';
import { useSideInsets } from './insets';
import {
  FilterIcon,
  FishHuntIcon,
  LayerGroupIcon,
  LayersIcon,
  mapProfileIcon,
  SlidersIcon,
} from './modeIcons';
import { PotentialSettings } from './PotentialSettings';
import { SPOTS_BUTTON } from './SpotsSheet';
import { theme } from './theme';

/** A kept chart that is due a refresh, as the map says it. */
export interface OldChart {
  ageDays: number;
  label: string;
  /** A copy under way, in words; null when the refresh can be asked for. */
  progress: string | null;
  refresh: () => void;
}

/** The chosen variant of a layer that has one ("Springs", "Severe") — web's twin. */
function variantLabel(overlays: OverlaysController, meta: LayerMeta): string | null {
  if (!meta.options?.length) return null;
  const chosen = overlays.optionsFor(meta);
  const labels = meta.options
    .filter((option) => option.key !== SEASON_OPTION || chosen[option.key] !== SEASON_AUTOMATIC)
    .map((option) => option.choices.find((choice) => choice.value === chosen[option.key])?.label)
    .filter((label): label is string => Boolean(label));
  return labels.length > 0 ? labels.join(' · ') : null;
}

/** A persistent on/off state, drawn as a switch rather than a form checkbox. */
function SwitchTrack({ on }: { on: boolean }) {
  return (
    <View style={[styles.switchTrack, on && styles.switchTrackOn]} pointerEvents="none">
      <View style={[styles.switchThumb, on && styles.switchThumbOn]} />
    </View>
  );
}

/**
 * Bottom-right, one-tap map setup: activity profiles, the Fish & Hunt
 * sub-profile, what the drawn layers are filtered to, and the current profile's
 * overlay catalog. All of them operate on the same persisted state as the route
 * planner and full Layers sheet, so switching never creates a second source of
 * truth.
 *
 * The overlay menu is grouped and ordered by `groupLayerCatalog`, exactly as
 * the Layers sheet and the web switcher are: a profile's own registers come
 * first, and a menu that reaches eleven rows in Curiosities needs headings to
 * stay scannable on a phone. The basemap sits at its foot, below a rule — not an
 * overlay, but the map they are drawn on.
 */
export function MapActivityControls({
  profile,
  visibleProfiles,
  overlays,
  hunt,
  filters,
  mapZoom,
  bottom,
  menuLift = 0,
  oldChart = null,
  depthDates,
  onPickProfile,
  onCustomizeProfiles,
}: {
  profile: MapProfileController;
  visibleProfiles: readonly MapProfile[];
  overlays: OverlaysController;
  /**
   * Fish & Hunt: the derived surface and what it is tuned for. Its trigger is absent outside Fish &
   * Hunt, where the catalog carries nothing derived — the row is decided by the
   * data, not by a profile id spelled out a second time here.
   */
  hunt: FishHunt;
  /**
   * The chips of the layers that are currently drawing (`useLayerFilters`).
   * Absent when none of them has a variant to pick, which is again a fact about
   * the catalog rather than about the profile.
   */
  filters: LayerFilterSwitch;
  mapZoom: number;
  /** Already includes the system navigation-bar inset. */
  bottom: number;
  /**
   * Extra surfaces above the control's own trigger/activity rows (the peeked
   * POI list and any weather dock). Only the menus start above them, so two
   * independently scrollable surfaces never share the same pixels.
   */
  menuLift?: number;
  /** The kept chart under the map, when it is older than the chart's own rhythm. */
  oldChart?: OldChart | null;
  /** Of the depths drawn where the map is looking. */
  depthDates: DepthDates | null;
  onPickProfile: (id: string) => void;
  /** Open Settings at the profile editor (order, visibility, own profiles). */
  onCustomizeProfiles: () => void;
}) {
  const [layersOpen, setLayersOpen] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [targetsOpen, setTargetsOpen] = useState(false);
  /** The menu shows the species rather than the drawn surface's own controls. */
  const [picking, setPicking] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [layerCategory, setLayerCategory] = useState<string | null>(null);
  const [layerQuery, setLayerQuery] = useState('');
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const layerSearchInput = useRef<TextInput>(null);
  const win = useWindowDimensions();
  // In landscape the system navigation bar sits on a side of the screen: the
  // triggers and the menus they open both start inside it. `right` is the
  // 64 dp gap that keeps the row clear of the locate button, plus that inset.
  const side = useSideInsets();
  const right = side.right + 64;
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardTop(event.endCoordinates.screenY);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardTop(null));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const activeProfile = profile.profile;
  const ActiveIcon = mapProfileIcon(activeProfile.icon);
  const { targets } = hunt;
  const quarry = targets.active;
  // The quarry pill gets a row of its own rather than a third seat in the
  // bottom row: a labelled pill beside two 44 dp circles reaches ~270 dp, which
  // on a 360 dp phone runs straight into the menu/search/route cluster on the
  // other side. A row to itself also puts it where the web app puts it.
  const quarryRow = targets.groups.length > 0;
  // Same reasoning as the quarry pill, one row further up: a labelled pill
  // cannot share a row with two 44 dp circles on a 360 dp phone, and this one
  // reads out the chosen values, so it needs the width.
  const filterRow = filters.groups.length > 0;
  const layerGroups = useMemo(
    () => groupLayerCatalog(overlays.catalog, overlays.profileId),
    [overlays.catalog, overlays.profileId],
  );
  const searchingLayers = layerQuery.trim().length > 0;
  const layerResults = useMemo(
    () => (searchingLayers ? searchLayerGroups(layerGroups, layerQuery) : []),
    [layerGroups, layerQuery, searchingLayers],
  );
  const activeLayers = overlays.catalog.filter((meta) => overlays.isOn(meta.id));
  // What is switched on, also while the nautical chart's switches hide it.
  const activeCount = activeLayers.length + (overlays.poiOn ? 1 : 0);
  const { chart, setChartPart } = overlays;
  const openCategory = layerGroups.find((group) => group.name === layerCategory);
  const controlsBottom = bottom + menuLift + 52 + (quarryRow ? 52 : 0) + (filterRow ? 52 : 0);
  // Edge-to-edge Android inconsistently resizes the React window for the IME.
  // `window.height - screenY` is therefore the keyboard overlap when it does
  // not resize, and zero when it does. Keep the floating menu above whichever
  // boundary is higher so its field and close button never disappear behind
  // the keyboard.
  const keyboardBottom = keyboardTop === null ? 0 : Math.max(0, win.height - keyboardTop + 8);
  const menuBottom = Math.max(controlsBottom, keyboardBottom);
  const dismissLayerKeyboard = () => {
    layerSearchInput.current?.blur();
    Keyboard.dismiss();
  };
  const closeLayerMenu = () => {
    dismissLayerKeyboard();
    setLayersOpen(false);
    setLayerCategory(null);
    setLayerQuery('');
  };
  /** One switchable overlay row — the same in the active list, a category and search. */
  const layerRow = (meta: LayerMeta, testID: string) => {
    const on = overlays.isOn(meta.id);
    const tooLowZoom = meta.minzoom !== undefined && mapZoom < meta.minzoom;
    // What a modelled surface is, then what it is set to: "Modelled · Pike".
    const note = [
      meta.derived ? MODELLED_LAYER_LABEL : null,
      on ? variantLabel(overlays, meta) : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const row = (
      <Pressable
        key={testID}
        style={[styles.layerItem, on && styles.layerItemOn]}
        onPress={() => {
          dismissLayerKeyboard();
          overlays.toggle(meta.id);
        }}
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel={note ? `${meta.title}, ${note}` : meta.title}
        testID={testID}
      >
        <Text style={[styles.layerLabel, on && styles.layerLabelOn]} numberOfLines={1}>
          {meta.title}
          {note ? <Text style={styles.layerVariant}>{`  ${note}`}</Text> : null}
        </Text>
        {on && tooLowZoom ? <Text style={styles.zoomHint}>z{meta.minzoom}+</Text> : null}
        <SwitchTrack on={on} />
      </Pressable>
    );
    if (on && meta.id === SHALLOW_WATER_ID) {
      return (
        <View key={testID}>
          {row}
          <View style={styles.depths}>
            <DepthLayerDetails depth={overlays.depth} dates={depthDates} short />
          </View>
        </View>
      );
    }
    if (!on || meta.id !== NAUTICAL_CHART_ID || !chart) return row;
    return (
      <View key={testID}>
        {row}
        <View style={styles.chartSwitches} accessibilityLabel={tr('Nautical chart shows')}>
          {CHART_PARTS.map((part) => (
            <Pressable
              key={part.key}
              style={styles.layerItem}
              onPress={() => setChartPart(part.key, !chart[part.key])}
              accessibilityRole="switch"
              accessibilityLabel={part.label}
              accessibilityState={{ checked: chart[part.key] }}
              testID={`chart-switch-${part.key}`}
            >
              <Text
                style={[styles.layerLabel, chart[part.key] && styles.layerLabelOn]}
                numberOfLines={1}
              >
                {part.label}
              </Text>
              <SwitchTrack on={chart[part.key]} />
            </Pressable>
          ))}
          {oldChart ? (
            <Pressable
              style={styles.layerItem}
              disabled={oldChart.progress !== null}
              onPress={oldChart.refresh}
              accessibilityRole="button"
              accessibilityLabel={tr('{label}. Refresh the kept chart', { label: oldChart.label })}
              testID="chart-old"
            >
              <Text style={styles.oldChartLabel} numberOfLines={1}>
                {oldChart.progress ??
                  tr('Kept chart {ageDays} days old · Refresh', { ageDays: oldChart.ageDays })}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  };
  const closeMenus = () => {
    closeLayerMenu();
    setProfilesOpen(false);
    setTargetsOpen(false);
    setFiltersOpen(false);
  };

  // The menus are plain views, so Android does not know there is something to close:
  // without this, Back leaves the app.
  const menuOpen = layersOpen || profilesOpen || targetsOpen || filtersOpen;
  const goBack = useRef(closeMenus);
  // An open category goes back to all layers first, as its own back row does. A search covers it.
  goBack.current =
    layersOpen && layerCategory !== null && layerQuery === ''
      ? () => setLayerCategory(null)
      : closeMenus;
  useEffect(() => {
    if (!menuOpen) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack.current();
      return true;
    });
    return () => back.remove();
  }, [menuOpen]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {menuOpen ? (
        <Pressable
          style={styles.backdrop}
          onPress={closeMenus}
          accessibilityLabel={tr('Close map controls')}
          testID="layer-quick-backdrop"
        />
      ) : null}

      {profilesOpen ? (
        <View
          style={[
            styles.profileMenu,
            {
              bottom: menuBottom,
              right,
              maxHeight: Math.max(160, Math.min(win.height * 0.7, win.height - menuBottom - 64)),
            },
          ]}
          accessibilityLabel={tr('Map profile')}
        >
          <Text style={styles.menuHeading}>{tr('Map profiles')}</Text>
          <ScrollView bounces={false} style={styles.profileList}>
            {visibleProfiles.map((item) => {
              const active = item.id === activeProfile.id;
              const Icon = mapProfileIcon(item.icon);
              return (
                <Pressable
                  key={item.id}
                  style={[styles.profileItem, active && styles.profileItemOn]}
                  onPress={() => {
                    onPickProfile(item.id);
                    setProfilesOpen(false);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  accessibilityLabel={item.label}
                  testID={`map-profile-${item.id}`}
                >
                  <Icon color={active ? theme.accent : theme.icon} size={21} />
                  <Text
                    style={[styles.profileLabel, active && styles.profileLabelOn]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                  {active ? <Text style={styles.profileCheck}>✓</Text> : null}
                </Pressable>
              );
            })}
          </ScrollView>
          {/* Where someone looking for a hidden or missing profile already is. */}
          <Pressable
            style={styles.customizeRow}
            onPress={() => {
              setProfilesOpen(false);
              onCustomizeProfiles();
            }}
            accessibilityRole="button"
            accessibilityLabel={tr('Customise profiles')}
            testID="map-profile-customize"
          >
            <SlidersIcon color={theme.icon} size={19} />
            <Text style={styles.customizeLabel}>{tr('Customise profiles')}</Text>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        </View>
      ) : null}

      {/* What are you after? Grouped by surface, because lake and river ask
          different questions about the same fish. */}
      {targetsOpen ? (
        <View
          style={[
            styles.quarryMenu,
            quarry && !picking ? styles.surfaceMenu : null,
            {
              bottom: menuBottom,
              right,
              maxHeight: Math.max(
                88,
                Math.min(win.height * 0.52, 420, win.height - menuBottom - 64),
              ),
            },
          ]}
          accessibilityLabel={tr('Fish & game')}
        >
          <ScrollView bounces={false} contentContainerStyle={styles.layerMenuContent}>
            {quarry && !picking ? (
              <SurfaceControls
                hunt={hunt}
                onPick={() => setPicking(true)}
                onDone={() => setTargetsOpen(false)}
              />
            ) : null}
            {!quarry ? <ShoreAction hunt={hunt} onDone={() => setTargetsOpen(false)} /> : null}
            {(picking || !quarry ? targets.groups : []).map((group) => (
              <View key={group.layer}>
                <Text style={styles.quarryGroupTitle}>{group.title}</Text>
                {group.sections.map((section) => (
                  <View key={section.group ?? ''}>
                    {section.group ? (
                      <Text style={styles.quarrySectionTitle}>{section.group}</Text>
                    ) : null}
                    {section.choices.map((choice) => (
                      <Pressable
                        key={`${choice.layer}:${choice.value}`}
                        style={[styles.layerItem, choice.active && styles.layerItemOn]}
                        onPress={() => {
                          targets.select(choice.layer, choice.value);
                          setTargetsOpen(false);
                        }}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: choice.active }}
                        accessibilityLabel={choice.label}
                        testID={`quarry-${choice.layer}-${choice.value}`}
                      >
                        <Text
                          style={[styles.layerLabel, choice.active && styles.layerLabelOn]}
                          numberOfLines={1}
                        >
                          {choice.label}
                        </Text>
                        {choice.active ? <Text style={styles.profileCheck}>✓</Text> : null}
                      </Pressable>
                    ))}
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* What the drawn layers are filtered to. Chip rows rather than a radio
          list: a layer can carry two independent questions (alien species asks
          risk *and* organism), and the chips are the same control the Layers
          sheet shows — this is just the copy of it that is on the map. */}
      {filtersOpen ? (
        <View
          style={[
            styles.quarryMenu,
            {
              bottom: menuBottom,
              right,
              maxHeight: Math.max(
                88,
                Math.min(win.height * 0.52, 440, win.height - menuBottom - 64),
              ),
            },
          ]}
          accessibilityLabel={tr('Layer filters')}
        >
          <ScrollView bounces={false} contentContainerStyle={styles.filterMenuContent}>
            {filters.groups.map((group) => (
              <View key={group.layer} style={styles.filterGroup}>
                <Text style={styles.quarryGroupTitle}>{group.title}</Text>
                {group.filters.map((filter) => (
                  <View key={filter.key} style={styles.filterOption}>
                    <Text style={styles.filterLabel}>{filter.label}</Text>
                    <View style={styles.filterChips}>
                      {filter.choices.map((choice) => (
                        <Pressable
                          key={choice.value}
                          style={[styles.filterChip, choice.active && styles.filterChipOn]}
                          onPress={() => filters.select(choice.layer, choice.key, choice.value)}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: choice.active }}
                          accessibilityLabel={choice.label}
                          testID={`layer-filter-${choice.layer}-${choice.key}-${choice.value}`}
                        >
                          <Text
                            style={[
                              styles.filterChipText,
                              choice.active && styles.filterChipTextOn,
                            ]}
                          >
                            {choice.label}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    {/* The caption is the point, not decoration: a filtered
                        register means nothing until you know what was cut. */}
                    {filter.activeCaption ? (
                      <Text style={styles.filterCaption}>{filter.activeCaption}</Text>
                    ) : null}
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {layersOpen ? (
        <View
          style={[
            styles.layerMenu,
            {
              bottom: menuBottom,
              right,
              width: Math.min(280, win.width - right - side.left - 8),
              // In landscape the system inset + offline controls can consume
              // half the short edge; cap the menu to the room actually left.
              maxHeight: Math.max(
                88,
                Math.min(win.height * 0.62, 480, win.height - menuBottom - 64),
              ),
            },
          ]}
          accessibilityLabel={tr('Map layers')}
        >
          {/* Web's twin (LayerQuickSwitch): the active layers with a count,
              then one row per category that opens its layers, and a search
              across the profile's catalog that is always in view. */}
          <View style={styles.layerMenuHead}>
            <Text style={styles.layerMenuTitle}>{tr('Layers')}</Text>
            <Pressable
              style={styles.layerSearchButton}
              onPress={closeLayerMenu}
              accessibilityRole="button"
              accessibilityLabel={tr('Close layers')}
              testID="layer-quick-close"
            >
              <Text style={styles.closeGlyph}>×</Text>
            </Pressable>
          </View>
          <View style={styles.layerSearchField}>
            <Text style={styles.layerSearchGlyph}>⌕</Text>
            <TextInput
              ref={layerSearchInput}
              style={styles.layerSearchInput}
              value={layerQuery}
              onChangeText={setLayerQuery}
              placeholder={tr('Search layers…')}
              placeholderTextColor={theme.textMuted}
              returnKeyType="done"
              onSubmitEditing={dismissLayerKeyboard}
              testID="layer-quick-search"
            />
            {layerQuery ? (
              <Pressable
                onPress={() => {
                  dismissLayerKeyboard();
                  setLayerQuery('');
                }}
                accessibilityRole="button"
                accessibilityLabel={tr('Clear layer search')}
                hitSlop={8}
                testID="layer-quick-search-clear"
              >
                <Text style={styles.closeGlyph}>×</Text>
              </Pressable>
            ) : null}
          </View>
          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="handled"
            style={styles.layerMenuList}
            contentContainerStyle={styles.layerMenuContent}
          >
            {searchingLayers ? (
              <>
                {layerResults.map((group) => (
                  <View key={group.name}>
                    <Text style={styles.layerGroupHeading}>{trData(group.name)}</Text>
                    {group.layers.map((meta) => layerRow(meta, `layer-quick-${meta.id}`))}
                  </View>
                ))}
                {layerResults.length === 0 ? (
                  <Text style={styles.layerNoMatch}>{tr('No layers match.')}</Text>
                ) : null}
              </>
            ) : openCategory ? (
              <View>
                <Pressable
                  style={styles.categoryBack}
                  onPress={() => setLayerCategory(null)}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Back to all layers from {name}', {
                    name: openCategory.name,
                  })}
                  testID="layer-quick-back"
                >
                  <Text style={styles.chevron}>‹</Text>
                  <LayerGroupIcon group={openCategory.name} color={theme.icon} size={19} />
                  <Text style={styles.categoryBackLabel}>{openCategory.name}</Text>
                </Pressable>
                {openCategory.layers.map((meta) => layerRow(meta, `layer-quick-${meta.id}`))}
              </View>
            ) : (
              <>
                <View style={styles.layerHeadingRow}>
                  <Text style={styles.layerGroupHeading}>{tr('Active layers')}</Text>
                  <Text style={styles.layerHeadingCount}>
                    {activeLayers.length > 0
                      ? tr('{count} enabled', { count: activeLayers.length })
                      : tr('None')}
                  </Text>
                </View>
                {activeLayers.map((meta) => layerRow(meta, `layer-quick-active-${meta.id}`))}
                <View style={styles.sectionRule} />
                <Text style={styles.layerGroupHeading}>{tr('All layers')}</Text>
                {layerGroups.map((group) => {
                  const on = group.layers.filter((meta) => overlays.isOn(meta.id)).length;
                  return (
                    <Pressable
                      key={group.name}
                      style={styles.layerItem}
                      onPress={() => {
                        dismissLayerKeyboard();
                        setLayerCategory(group.name);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={
                        on > 0
                          ? tr('{name}, {on} on', { name: trData(group.name), on })
                          : trData(group.name)
                      }
                      testID={`layer-quick-group-${group.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                    >
                      <LayerGroupIcon group={group.name} color={theme.icon} size={19} />
                      <Text style={styles.layerLabel} numberOfLines={1}>
                        {trData(group.name)}
                      </Text>
                      {on > 0 ? (
                        <View style={styles.categoryCount}>
                          <Text style={styles.categoryCountText}>{on}</Text>
                        </View>
                      ) : null}
                      <Text style={styles.chevron}>›</Text>
                    </Pressable>
                  );
                })}
              </>
            )}
            {/* Built-in map content sits at the foot below a rule: POIs and the
                basemap are not remote catalog overlays, but users still need
                their switches beside the layers they visually compete with. */}
            <Pressable
              style={[styles.layerItem, styles.basemapItem]}
              onPress={() => {
                dismissLayerKeyboard();
                overlays.setPoiOn(!overlays.poiOn);
              }}
              accessibilityRole="switch"
              accessibilityState={{ checked: overlays.poiOn }}
              accessibilityLabel={tr('Points of interest')}
              testID="layer-quick-points-of-interest"
            >
              <LayerGroupIcon group={tr('points of interest')} color={theme.icon} size={19} />
              <Text
                style={[styles.layerLabel, overlays.poiOn && styles.layerLabelOn]}
                numberOfLines={1}
              >
                {tr('Points of interest')}
              </Text>
              <SwitchTrack on={overlays.poiOn} />
            </Pressable>
            <Pressable
              style={styles.layerItem}
              onPress={() => {
                dismissLayerKeyboard();
                overlays.setBasemapOn(!overlays.basemapOn);
              }}
              accessibilityRole="switch"
              accessibilityState={{ checked: overlays.basemapOn }}
              accessibilityLabel={tr('Base map')}
              testID="layer-quick-basemap"
            >
              <LayerGroupIcon group={tr('base map')} color={theme.icon} size={19} />
              <Text
                style={[styles.layerLabel, overlays.basemapOn && styles.layerLabelOn]}
                numberOfLines={1}
              >
                {tr('Base map')}
              </Text>
              <SwitchTrack on={overlays.basemapOn} />
            </Pressable>
          </ScrollView>
        </View>
      ) : null}

      {/* A pill rather than a third identical circle: the animal's name is the
          whole point of the control, and an icon cannot say "Elg". */}
      {quarryRow ? (
        <View style={[styles.controlRow, { bottom: bottom + 52 + (filterRow ? 52 : 0), right }]}>
          <Pressable
            style={[styles.quarryTrigger, targetsOpen && styles.controlSelected]}
            onPress={() => {
              closeLayerMenu();
              setProfilesOpen(false);
              setFiltersOpen(false);
              setPicking(!quarry);
              setTargetsOpen((open) => !open);
            }}
            accessibilityRole="button"
            accessibilityLabel={
              quarry
                ? tr('Fish & game: {label}, {layerTitle}', {
                    label: quarry.label,
                    layerTitle: quarry.layerTitle,
                  })
                : tr('Fish & game potential')
            }
            accessibilityState={{ expanded: targetsOpen }}
            testID="quarry-toggle"
          >
            <FishHuntIcon color={quarry ? theme.accent : theme.icon} size={20} />
            <Text
              style={[styles.quarryTriggerLabel, quarry && styles.quarryTriggerLabelOn]}
              numberOfLines={1}
            >
              {targets.summary ?? tr('What to look for')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Directly above the switcher that turns those layers on, and labelled
          with what they are set to ("Everything · Severe · Gold") — the control
          says what the map is filtered to without being opened. */}
      {filterRow ? (
        <View style={[styles.controlRow, { bottom: bottom + 52, right }]}>
          <Pressable
            style={[styles.quarryTrigger, filtersOpen && styles.controlSelected]}
            onPress={() => {
              closeLayerMenu();
              setProfilesOpen(false);
              setTargetsOpen(false);
              setFiltersOpen((open) => !open);
            }}
            accessibilityRole="button"
            accessibilityLabel={
              filters.summary
                ? tr('Layer filters: {summary}', { summary: filters.summary })
                : tr('Filter the layers on the map')
            }
            accessibilityState={{ expanded: filtersOpen }}
            testID="layer-filters-toggle"
          >
            <FilterIcon color={theme.icon} size={19} />
            <Text style={styles.quarryTriggerLabel} numberOfLines={1}>
              {filters.summary ?? tr('Filters')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.controlRow, { bottom, right }]}>
        <Pressable
          style={[styles.profileTrigger, profilesOpen && styles.controlSelected]}
          onPress={() => {
            closeLayerMenu();
            setTargetsOpen(false);
            setFiltersOpen(false);
            setProfilesOpen((open) => !open);
          }}
          accessibilityRole="button"
          accessibilityLabel={tr('Map profile: {label}', { label: activeProfile.label })}
          accessibilityState={{ expanded: profilesOpen }}
          testID="map-profile-toggle"
        >
          <ActiveIcon color={theme.accent} size={22} />
        </Pressable>

        {overlays.catalog.length > 0 ? (
          <Pressable
            style={styles.layerButton}
            onPress={() => {
              setProfilesOpen(false);
              setTargetsOpen(false);
              setFiltersOpen(false);
              if (layersOpen) closeLayerMenu();
              else setLayersOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={
              tr('Map layers') +
              (activeCount > 0 ? tr(', {activeCount} on', { activeCount }) : '') +
              (chart && oldChart ? tr(', kept chart is old') : '')
            }
            accessibilityState={{ expanded: layersOpen }}
            testID="layer-quick-toggle"
          >
            <LayersIcon color={activeCount > 0 ? theme.accent : theme.icon} size={22} />
            {activeCount > 0 ? (
              <View style={[styles.countBadge, chart && oldChart && styles.countBadgeOld]}>
                <Text style={styles.countText}>{activeCount}</Text>
              </View>
            ) : null}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** Straight to the shore in view: the surface and its ranked places in one tap. */
function ShoreAction({ hunt: { openShore }, onDone }: { hunt: FishHunt; onDone: () => void }) {
  if (!openShore) return null;
  return (
    <Pressable
      style={styles.layerItem}
      onPress={() => {
        openShore();
        onDone();
      }}
      testID="shore-button"
    >
      <Text style={styles.surfaceAction}>{tr('Shore fishing')}</Text>
    </Pressable>
  );
}

/** The drawn surface's controls: what it is tuned for, the shortlist, and how it looks. */
function SurfaceControls({
  hunt,
  onPick,
  onDone,
}: {
  hunt: FishHunt;
  onPick: () => void;
  onDone: () => void;
}) {
  const { targets, vocabulary = 'fishing' } = hunt;
  const { active, surface } = targets;
  if (!active || !surface) return null;
  return (
    <>
      <Pressable style={styles.layerItem} onPress={onPick} testID="quarry-change">
        <View style={styles.surfaceName}>
          <Text style={styles.surfaceTitle} numberOfLines={1}>
            {active.label}
          </Text>
          <Text style={styles.surfaceLayer} numberOfLines={1}>
            {active.layerTitle}
          </Text>
        </View>
        <Text style={styles.quarryTriggerLabelOn}>{tr('Change')}</Text>
      </Pressable>
      {/* Too far out, or outside Norway: nothing to rank, and the status pill says so. */}
      {hunt.sheet !== 'spots' && !hunt.blocked ? (
        <Pressable
          style={styles.layerItem}
          onPress={() => {
            hunt.openSheet('spots');
            onDone();
          }}
          testID="spots-button"
        >
          <Text style={styles.surfaceAction}>{SPOTS_BUTTON[vocabulary]}</Text>
        </Pressable>
      ) : null}
      {vocabulary === 'fishing' ? <ShoreAction hunt={hunt} onDone={onDone} /> : null}
      <View style={styles.surfaceBlock}>
        <PotentialSettings
          meta={surface}
          target={active.value}
          season={targets.season}
          opacity={targets.opacity ?? 1}
          onOpacity={targets.setOpacity}
        />
      </View>
      <Pressable
        style={[styles.layerItem, styles.quarryClear]}
        onPress={() => {
          targets.clear();
          onDone();
        }}
        testID="quarry-clear"
      >
        <Text style={styles.quarryClearLabel}>{tr('Turn the surface off')}</Text>
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'transparent',
  },
  controlRow: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  depths: { paddingHorizontal: 12 },
  chartSwitches: { marginLeft: 16, borderLeftWidth: 2, borderLeftColor: theme.border },
  oldChartLabel: { flex: 1, fontSize: 13, fontWeight: '600', color: theme.warning },
  countBadgeOld: { backgroundColor: theme.warning },
  // Both triggers are the same 44pt circle: the glyph alone says which map
  // you're on, and two labelled pills were eating the width a map is for.
  // The words live on in the accessibility labels and in the menus they open.
  profileTrigger: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: 'transparent',
    elevation: 4,
  },
  controlSelected: { borderColor: theme.accent, backgroundColor: theme.surfaceActive },
  quarryTrigger: {
    height: 44,
    maxWidth: 200,
    paddingHorizontal: 12,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: 'transparent',
    elevation: 4,
  },
  quarryTriggerLabel: { flexShrink: 1, color: theme.text, fontSize: 13, fontWeight: '600' },
  quarryTriggerLabelOn: { color: theme.accent, fontWeight: '700' },
  quarryMenu: {
    position: 'absolute',
    width: 230,
    padding: 4,
    borderRadius: 12,
    backgroundColor: theme.surface,
    elevation: 8,
  },
  quarrySectionTitle: {
    paddingLeft: 9,
    paddingTop: 5,
    paddingBottom: 1,
    color: theme.textMuted,
    fontSize: 12,
  },
  quarryGroupTitle: {
    paddingHorizontal: 9,
    paddingTop: 8,
    paddingBottom: 3,
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  surfaceMenu: { width: 270 },
  surfaceBlock: {
    marginTop: 4,
    paddingHorizontal: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.border,
  },
  surfaceName: { flex: 1 },
  surfaceTitle: { color: theme.text, fontSize: 15, fontWeight: '700' },
  surfaceLayer: { color: theme.textMuted, fontSize: 12 },
  surfaceAction: { flex: 1, color: theme.accent, fontSize: 14, fontWeight: '600' },
  quarryClear: { marginTop: 4, borderTopWidth: 1, borderTopColor: theme.border },
  quarryClearLabel: { flex: 1, color: theme.textMuted, fontSize: 13 },
  filterMenuContent: { paddingVertical: 2, paddingHorizontal: 5 },
  filterGroup: { paddingBottom: 4 },
  filterOption: { paddingTop: 4 },
  filterLabel: { paddingHorizontal: 4, paddingBottom: 4, fontSize: 12, color: theme.textMuted },
  filterChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  // Pill chips, the same shape the Layers sheet uses for options and opacity —
  // this control is that control, moved to where the map is.
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: theme.surfaceMuted,
  },
  filterChipOn: { backgroundColor: theme.accent },
  filterChipText: { fontSize: 12, fontWeight: '600', color: theme.text },
  filterChipTextOn: { color: theme.onAccent },
  filterCaption: {
    paddingHorizontal: 4,
    paddingTop: 5,
    fontSize: 11,
    lineHeight: 15,
    color: theme.textMuted,
  },
  // The basemap row, at the foot of the layer menu: not an overlay, but the map
  // the overlays are drawn on.
  basemapItem: { marginTop: 4, borderTopWidth: 1, borderTopColor: theme.border },
  layerButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.surface,
    elevation: 4,
  },
  countBadge: {
    position: 'absolute',
    right: -2,
    top: -3,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.accent,
    borderWidth: 2,
    borderColor: theme.surface,
  },
  countText: { color: theme.onAccent, fontSize: 10, fontWeight: '800' },
  layerMenu: {
    position: 'absolute',
    padding: 4,
    borderRadius: 12,
    backgroundColor: theme.surface,
    elevation: 8,
  },
  profileMenu: {
    position: 'absolute',
    width: 220,
    padding: 4,
    borderRadius: 12,
    backgroundColor: theme.surface,
    elevation: 8,
  },
  profileItem: {
    minHeight: 44,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 8,
  },
  profileItemOn: { backgroundColor: theme.surfaceActive },
  profileLabel: { flex: 1, color: theme.text, fontSize: 14 },
  profileLabelOn: { color: theme.accent, fontWeight: '700' },
  profileCheck: { color: theme.accent, fontWeight: '800' },
  layerMenuContent: { paddingVertical: 2 },
  layerMenuList: { flexGrow: 0, flexShrink: 1 },
  profileList: { flexGrow: 0 },
  menuHeading: {
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
    color: theme.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  customizeRow: {
    minHeight: 44,
    marginTop: 4,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: theme.border,
  },
  customizeLabel: { flex: 1, color: theme.text, fontSize: 14 },
  chevron: { color: theme.textMuted, fontSize: 20, lineHeight: 22 },
  closeGlyph: { color: theme.textMuted, fontSize: 22, lineHeight: 24 },
  layerSearchField: {
    marginHorizontal: 4,
    marginBottom: 4,
    paddingHorizontal: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    backgroundColor: theme.surfaceMuted,
  },
  layerHeadingRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingRight: 9,
  },
  layerHeadingCount: { color: theme.textMuted, fontSize: 11 },
  sectionRule: { height: 1, marginTop: 6, marginHorizontal: 4, backgroundColor: theme.border },
  categoryBack: {
    minHeight: 42,
    paddingHorizontal: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  categoryBackLabel: { flex: 1, color: theme.text, fontSize: 14, fontWeight: '700' },
  categoryCount: {
    minWidth: 20,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
    backgroundColor: theme.surfaceActive,
    alignItems: 'center',
  },
  categoryCountText: { color: theme.accent, fontSize: 11, fontWeight: '700' },
  layerItem: {
    minHeight: 42,
    paddingHorizontal: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: 8,
  },
  layerItemOn: { backgroundColor: theme.surfaceActive },
  switchTrack: {
    width: 30,
    height: 18,
    padding: 2,
    borderRadius: 9,
    backgroundColor: theme.border,
  },
  switchTrackOn: { backgroundColor: theme.accent },
  switchThumb: { width: 14, height: 14, borderRadius: 7, backgroundColor: theme.surface },
  switchThumbOn: { transform: [{ translateX: 12 }] },
  layerMenuHead: {
    minHeight: 36,
    paddingLeft: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  layerMenuTitle: { color: theme.text, fontSize: 16, fontWeight: '700' },
  layerSearchButton: {
    width: 44,
    height: 44,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  layerSearchGlyph: { color: theme.textMuted, fontSize: 18 },
  layerSearchInput: {
    flex: 1,
    paddingVertical: 6,
    color: theme.text,
    fontSize: 14,
  },
  layerNoMatch: { paddingHorizontal: 9, paddingVertical: 10, color: theme.textMuted, fontSize: 13 },
  layerLabel: { flex: 1, color: theme.text, fontSize: 14 },
  layerLabelOn: { color: theme.accent, fontWeight: '700' },
  layerGroupHeading: {
    paddingHorizontal: 9,
    paddingTop: 8,
    paddingBottom: 2,
    color: theme.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  // Which variant an on layer is set to. Never bold: context for the row, not
  // a second control — the chips that change it live in the Layers sheet.
  layerVariant: { color: theme.textMuted, fontSize: 11, fontWeight: '400' },
  zoomHint: {
    color: theme.warning,
    backgroundColor: '#f6ecd7',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontSize: 10,
    fontWeight: '700',
  },
});
