import { languageTag, tr } from '@atlas/core';
import {
  ELEMENT_STALE_DAYS,
  elementAgeDays,
  orbitalPeriodMinutes,
  predictPasses,
  skyGetsDark,
  subpointAt,
  type Observer,
  type SatelliteOmm,
  type SatellitePass,
  type SatelliteTrain,
} from '@atlas/satellites';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { Chip } from './controls';
import { Pressable } from './Pressable';

import { useSatelliteContent } from '../place/useSatelliteContent';
import { BottomSheet } from './BottomSheet';
import { PlaceArticle } from './PlaceArticle';
import { theme } from './theme';

const SEARCH_HOURS = 72;
const COMPASS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
] as const;

const compass = (degrees: number) =>
  COMPASS[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16]!;
const passTime = (pass: SatellitePass) => {
  const start = new Date(pass.start);
  const end = new Date(pass.end);
  return `${start.toLocaleDateString(languageTag(), { weekday: 'short', day: 'numeric', month: 'short' })} ${start.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}–${end.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
};

export function SatellitePassSheet({
  element,
  layerId,
  observer,
  observerSource,
  minElevationDeg,
  onMinElevationChange,
  overhead,
  train,
  locating,
  locationError,
  onUseMapCenter,
  onUseMyLocation,
  onClose,
  bottomInset,
}: {
  element: SatelliteOmm | null;
  layerId: string;
  observer: Observer;
  observerSource: 'map' | 'location';
  /**
   * Lifted out of the sheet because the map draws the same floor as a circle:
   * two copies would let the ring and the list disagree about a sighting.
   */
  minElevationDeg: number;
  onMinElevationChange: (deg: number) => void;
  /** Above the observer's horizon this second; null when nothing is selected. */
  overhead: boolean | null;
  /** The batch this object is still flying in formation with, if any. */
  train: SatelliteTrain | null;
  locating: boolean;
  locationError: boolean;
  onUseMapCenter: () => void;
  onUseMyLocation: () => void;
  onClose: () => void;
  bottomInset: number;
}) {
  const [visibleOnly, setVisibleOnly] = useState(true);
  const [nowMs, setNowMs] = useState(Date.now);
  // The two colours the map paints a train in, picked so the chip is legible
  // on the sheet it sits on: the dim one on a light surface, the bright one on
  // a dark one. Either way it is one of the dots' own colours, which is the
  // point — this chip is where that second colour gets explained.
  const dark = useColorScheme() === 'dark';
  const articles = useSatelliteContent(element, observer);
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const prediction = useMemo(() => {
    if (!element) return { passes: [], hasAnyPass: false, getsDark: true };
    const from = new Date();
    const passes = predictPasses(element, observer, {
      from,
      hours: SEARCH_HOURS,
      minElevationDeg,
      visibleOnly,
      limit: 8,
    });
    const any =
      visibleOnly && passes.length === 0
        ? predictPasses(element, observer, {
            from,
            hours: SEARCH_HOURS,
            minElevationDeg,
            visibleOnly: false,
            limit: 1,
          }).length > 0
        : passes.length > 0;
    return { passes, hasAnyPass: any, getsDark: skyGetsDark(observer, from, SEARCH_HOURS) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- every field `observer` has is listed; the object may be new on each render.
  }, [element, observer.lat, observer.lng, observer.altitudeM, visibleOnly, minElevationDeg]);

  if (!element) return null;
  const fix = subpointAt(element, new Date(nowMs));
  const ageDays = elementAgeDays(element, nowMs);
  const age =
    ageDays < 1 ? `${Math.max(1, Math.round(ageDays * 24))} h` : `${ageDays.toFixed(1)} d`;
  let empty = tr('This orbit does not climb above {minElevationDeg}° here in the next 3 days.', {
    minElevationDeg,
  });
  if (visibleOnly && prediction.hasAnyPass) {
    empty = prediction.getsDark
      ? tr('It passes overhead, but is not sunlit against a dark sky in the next 3 days.')
      : tr('The sky does not get dark enough here in the next 3 days.');
  }

  return (
    <BottomSheet
      visible
      mode="map"
      initialSnap="half"
      onClose={onClose}
      bottomInset={bottomInset}
      testID="satellite-pass-sheet"
    >
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.heading}>{element.OBJECT_NAME}</Text>
          <Text style={styles.muted}>
            {element.ATLAS_GROUP === 'stations'
              ? tr('Space station')
              : layerId === 'starlink'
                ? tr('Starlink satellite')
                : tr('Naked-eye catalog')}{' '}
            · NORAD {element.NORAD_CAT_ID}
          </Text>
        </View>
        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel={tr('Close')}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>

      {/* Said before the altitude and the speed, because it is the thing worth
        going outside for: the spacing tells you how long to keep watching
        after the first one crosses. */}
      {train ? (
        <View style={[styles.train, dark ? styles.trainDark : styles.trainLight]}>
          <Text style={[styles.trainText, dark ? styles.trainTextDark : styles.trainTextLight]}>
            {tr(
              'Flying as a train — {count} objects from launch {launchId}, one every {spacingSeconds} s',
              {
                count: train.noradIds.length,
                launchId: train.launchId,
                spacingSeconds: Math.round(train.spacingSeconds),
              },
            )}
          </Text>
        </View>
      ) : null}

      <View style={styles.facts}>
        <Text style={styles.fact}>
          {fix
            ? tr('{altitude} km · {speed} km/h · {light}', {
                altitude: Math.round(fix.altitudeKm),
                speed: Math.round(fix.speedKmS * 3600).toLocaleString(),
                light: fix.sunlit ? tr('sunlit') : tr('in shadow'),
              })
            : tr('Current position unavailable')}
        </Text>
        <Text style={[styles.muted, ageDays >= ELEMENT_STALE_DAYS ? styles.stale : null]}>
          {tr('{orbitalPeriodMinutes} min orbit · elements {age} old', {
            orbitalPeriodMinutes: Math.round(orbitalPeriodMinutes(element)),
            age,
          })}
          {ageDays >= ELEMENT_STALE_DAYS ? tr(' · predictions may drift') : ''}
        </Text>
      </View>

      {/* What the object *is*, when Wikipedia says — below the live facts so
        its late arrival never moves them, and capped so a long lead cannot
        push the pass list off a half-open sheet. */}
      {articles.length > 0 ? (
        <ScrollView style={styles.article} bounces={false} testID="satellite-article">
          {articles.map((article) => (
            <PlaceArticle key={article.url} article={article} />
          ))}
        </ScrollView>
      ) : null}

      <View style={styles.observer}>
        <Text style={styles.observerTitle}>
          {tr('Passes over ')}
          {observerSource === 'location' ? tr('my location') : tr('map centre')}
        </Text>
        <Text style={styles.muted}>
          {observer.lat.toFixed(4)}, {observer.lng.toFixed(4)}
        </Text>
        {overhead !== null ? (
          <Text style={overhead ? styles.overheadOn : styles.muted}>
            {overhead
              ? tr('Above your horizon now — over {minElevationDeg}° up', { minElevationDeg })
              : tr('Below your horizon — outside the circle on the map')}
          </Text>
        ) : null}
        <View style={styles.chips}>
          <Chip selected={observerSource === 'map'} onPress={onUseMapCenter}>
            {tr('Map centre')}
          </Chip>
          <Chip
            selected={observerSource === 'location'}
            onPress={onUseMyLocation}
            disabled={locating}
          >
            {locating ? tr('Locating…') : tr('My location')}
          </Chip>
        </View>
        {locationError ? (
          <Text style={styles.muted}>
            {tr('Location was unavailable. The forecast is unchanged.')}
          </Text>
        ) : null}
      </View>

      <View style={styles.controls}>
        <View style={styles.chips}>
          <Chip selected={visibleOnly} onPress={() => setVisibleOnly(true)}>
            {tr('Visible')}
          </Chip>
          <Chip selected={!visibleOnly} onPress={() => setVisibleOnly(false)}>
            {tr('All')}
          </Chip>
        </View>
        <View style={styles.chips}>
          {[10, 30].map((value) => (
            <Chip
              key={value}
              selected={minElevationDeg === value}
              onPress={() => onMinElevationChange(value)}
            >
              {`${value}°+`}
            </Chip>
          ))}
        </View>
      </View>

      <View style={styles.listHeading}>
        <Text style={styles.listTitle}>
          {visibleOnly ? tr('Visible passes') : tr('All passes')}
        </Text>
        <Text style={styles.muted}>{tr('next 3 days')}</Text>
      </View>
      <ScrollView style={styles.list}>
        {prediction.passes.length ? (
          prediction.passes.map((pass) => (
            <View style={styles.pass} key={`${pass.noradId}/${pass.start}`}>
              <Text style={styles.passTime}>{passTime(pass)}</Text>
              <Text style={styles.fact}>
                {tr('{compass} → {compass2} · peaks {maxElevationDeg}° · {value} min', {
                  compass: compass(pass.startAzimuth),
                  compass2: compass(pass.endAzimuth),
                  maxElevationDeg: Math.round(pass.maxElevationDeg),
                  value: Math.max(1, Math.round(pass.durationSeconds / 60)),
                })}
              </Text>
              <Text style={styles.muted}>
                {pass.magnitude !== undefined
                  ? tr('{magnitude} mag · ', { magnitude: pass.magnitude.toFixed(1) })
                  : ''}
                {visibleOnly
                  ? tr('sunlit after dark')
                  : `${pass.sunlit ? tr('sunlit') : tr('in shadow')} · ${pass.darkSky ? tr('dark sky') : tr('daylight')}`}
              </Text>
            </View>
          ))
        ) : (
          <Text style={styles.empty}>{empty}</Text>
        )}
        <Text style={styles.note}>
          {tr(
            '“Visible” means sunlit against a sky darker than civil twilight. Clouds and local obstructions are not included.',
          )}
        </Text>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  headerText: { flex: 1, paddingRight: 8 },
  heading: { color: theme.text, fontSize: 17, fontWeight: '700' },
  close: { color: theme.textMuted, fontSize: 18, paddingHorizontal: 4 },
  muted: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  facts: { marginTop: 10 },
  article: { maxHeight: 140, marginTop: 10 },
  fact: { color: theme.text, fontSize: 12 },
  stale: { color: theme.warning, fontWeight: '700' },
  observer: {
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: theme.surfaceMuted,
  },
  observerTitle: { color: theme.text, fontSize: 13, fontWeight: '700' },
  // The map's selection blue, not `theme.accent` — accent is reserved for the
  // one control a screen wants tapped, and this is a reading, not a button.
  // Matching the footprint's own colour is also what ties the sentence to the
  // circle it describes. Muted rather than red when false: being outside a
  // footprint is the ordinary state of affairs, not a fault.
  overheadOn: { color: '#38bdf8', fontSize: 12, fontWeight: '700' },
  train: {
    marginTop: 10,
    paddingVertical: 7,
    paddingHorizontal: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
  trainLight: {
    borderColor: 'rgba(126, 34, 206, 0.35)',
    backgroundColor: 'rgba(126, 34, 206, 0.1)',
  },
  trainDark: {
    borderColor: 'rgba(192, 132, 252, 0.4)',
    backgroundColor: 'rgba(192, 132, 252, 0.14)',
  },
  trainText: { fontSize: 12, fontWeight: '700' },
  trainTextLight: { color: '#7e22ce' },
  trainTextDark: { color: '#c084fc' },
  controls: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chips: { flexDirection: 'row', gap: 6, marginTop: 7 },
  listHeading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  listTitle: { color: theme.text, fontSize: 13, fontWeight: '700' },
  list: { marginTop: 4 },
  pass: { paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border },
  passTime: { color: theme.text, fontSize: 12, fontWeight: '700' },
  empty: {
    color: theme.textMuted,
    fontSize: 12,
    marginTop: 5,
    padding: 10,
    borderRadius: 8,
    backgroundColor: theme.surfaceMuted,
  },
  note: { color: theme.textMuted, fontSize: 11, lineHeight: 15, marginVertical: 10 },
});
