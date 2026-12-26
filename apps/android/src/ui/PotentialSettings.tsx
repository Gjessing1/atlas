import { POTENTIAL_TARGET_KEY, type PotentialSeasonChoice } from '@atlas/app-hooks';
import { optionChoiceSections, tr, type LayerMeta } from '@atlas/core';
import { useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Pressable';
import { theme } from './theme';

const MIN_OPACITY = 0.1;
const STEP = 0.05;

/** The basemap's lake colour in Fish & Hunt. */
const MAP_WATER = '#a2c8d7';

/**
 * The colours of a surface as they look on the map: over the map's own water, at the opacity it is
 * drawn with — the web PotentialLegend's twin.
 */
function PotentialLegend({ meta, opacity }: { meta: LayerMeta; opacity: number }) {
  const legend = meta.derived?.legend ?? [];
  const ramp = meta.derived?.ramp;
  if (legend.length === 0) return null;
  return (
    <View style={styles.legend}>
      {ramp ? (
        <>
          <Text style={styles.small}>{tr('Low')}</Text>
          <View style={[styles.water, styles.ramp]}>
            {ramp.map((color, i) => (
              <View key={i} style={{ flex: 1, backgroundColor: color, opacity }} />
            ))}
          </View>
          <Text style={styles.small}>{tr('High')}</Text>
        </>
      ) : (
        legend.map((band) => (
          <View key={band.key} style={styles.band}>
            <View style={[styles.water, styles.swatch]}>
              <View style={{ flex: 1, backgroundColor: band.color, opacity }} />
            </View>
            <Text style={styles.small}>{band.label}</Text>
          </View>
        ))
      )}
    </View>
  );
}

/** A slider in plain views: the native one would need a new build of the app. */
function OpacitySlider({
  opacity,
  onOpacity,
}: {
  opacity: number;
  onOpacity: (opacity: number) => void;
}) {
  const width = useRef(0);
  const start = useRef(0);
  const put = (value: number) => {
    const stepped = Math.round(value / STEP) * STEP;
    onOpacity(Math.min(1, Math.max(MIN_OPACITY, Number(stepped.toFixed(2)))));
  };
  // The responder outlives a render, so what it calls must be current.
  const live = useRef(put);
  live.current = put;
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // Inside a scrolling menu: a drag that began here stays here.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        if (!width.current) return;
        start.current = event.nativeEvent.locationX / width.current;
        live.current(start.current);
      },
      onPanResponderMove: (_event, { dx }) => {
        if (width.current) live.current(start.current + dx / width.current);
      },
    }),
  ).current;
  const percent = Math.round(opacity * 100);
  return (
    <View style={styles.sliderRow}>
      <Text style={styles.label}>{tr('Opacity')}</Text>
      <View
        style={styles.slider}
        onLayout={(event) => {
          width.current = event.nativeEvent.layout.width;
        }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={tr('Opacity')}
        accessibilityValue={{ min: 10, max: 100, now: percent, text: `${percent} %` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) =>
          put(opacity + (nativeEvent.actionName === 'increment' ? STEP : -STEP))
        }
        testID="potential-opacity"
        {...responder.panHandlers}
      >
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.trackOn, { width: `${percent}%` }]} />
        </View>
        <View style={[styles.thumb, { left: `${percent}%` }]} pointerEvents="none" />
      </View>
      <Text style={styles.value}>{percent} %</Text>
    </View>
  );
}

function Chips({
  choices,
  value,
  onPick,
  testID,
}: {
  choices: readonly { readonly value: string; readonly label: string }[];
  value: string;
  onPick: (value: string) => void;
  testID: string;
}) {
  return (
    <View style={styles.chips}>
      {choices.map((choice) => {
        const on = choice.value === value;
        return (
          <Pressable
            key={choice.value}
            style={[styles.chip, on && styles.chipOn]}
            onPress={() => onPick(choice.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            testID={`${testID}-${choice.value}`}
          >
            <Text style={[styles.chipText, on && styles.chipTextOn]}>{choice.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A row that says the current answer and opens the rest under it. */
function Disclosure({
  title,
  value,
  open,
  onToggle,
  testID,
}: {
  title: string;
  value?: string | undefined;
  open: boolean;
  onToggle: () => void;
  testID: string;
}) {
  return (
    <Pressable
      style={styles.disclosure}
      onPress={onToggle}
      accessibilityState={{ expanded: open }}
      testID={testID}
    >
      <Text style={value ? styles.label : styles.link}>{title}</Text>
      {value ? (
        <Text style={styles.current} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      <Text style={styles.link}>{open ? '⌃' : '⌄'}</Text>
    </Pressable>
  );
}

/**
 * One surface's own settings: species, season, how strongly it is drawn, and what its colours mean.
 * The map's Fish & Hunt menu and the layer list show the same one — the web's twin.
 */
export function PotentialSettings({
  meta,
  target,
  onTarget,
  season,
  from,
  opacity,
  onOpacity,
}: {
  meta: LayerMeta;
  target: string;
  /** Absent where the species is chosen beside this block. */
  onTarget?: (value: string) => void;
  season: PotentialSeasonChoice | null;
  /** The bank or a boat, where the surface is asked. */
  from: PotentialSeasonChoice | null;
  opacity: number;
  onOpacity: (opacity: number) => void;
}) {
  const [open, setOpen] = useState<'species' | 'season' | 'from' | 'about' | null>(null);
  const toggle = (part: typeof open) => setOpen((current) => (current === part ? null : part));
  const choices = meta.options?.find((option) => option.key === POTENTIAL_TARGET_KEY)?.choices;
  const chosen = choices?.find((choice) => choice.value === target);
  const about = meta.derived?.about ?? [];
  return (
    <View style={styles.settings}>
      {onTarget && choices ? (
        <>
          <Disclosure
            title={tr('Species')}
            value={chosen?.label}
            open={open === 'species'}
            onToggle={() => toggle('species')}
            testID="potential-species"
          />
          {open === 'species'
            ? optionChoiceSections(choices).map((section) => (
                <View key={section.group ?? ''}>
                  {section.group ? <Text style={styles.small}>{section.group}</Text> : null}
                  <Chips
                    choices={section.choices}
                    value={target}
                    onPick={(value) => {
                      onTarget(value);
                      setOpen(null);
                    }}
                    testID={`layer-option-${meta.id}-target`}
                  />
                </View>
              ))
            : null}
        </>
      ) : null}
      {season ? (
        <>
          <Disclosure
            title={tr('Season')}
            value={season.choices.find((choice) => choice.value === season.value)?.label}
            open={open === 'season'}
            onToggle={() => toggle('season')}
            testID="potential-season"
          />
          {open === 'season' ? (
            <Chips
              choices={season.choices}
              value={season.value}
              onPick={(value) => {
                season.set(value);
                setOpen(null);
              }}
              testID="potential-season"
            />
          ) : null}
        </>
      ) : null}
      {from ? (
        <>
          <Disclosure
            title={tr('Fishing from')}
            value={from.choices.find((choice) => choice.value === from.value)?.label}
            open={open === 'from'}
            onToggle={() => toggle('from')}
            testID="potential-from"
          />
          {open === 'from' ? (
            <Chips
              choices={from.choices}
              value={from.value}
              onPick={(value) => {
                from.set(value);
                setOpen(null);
              }}
              testID="potential-from"
            />
          ) : null}
        </>
      ) : null}
      <OpacitySlider opacity={opacity} onOpacity={onOpacity} />
      <PotentialLegend meta={meta} opacity={opacity} />
      {about.length > 0 ? (
        <Disclosure
          title={
            meta.derived?.vocabulary === 'fishing'
              ? tr('About fishing estimates and data sources')
              : tr('About these estimates and data sources')
          }
          open={open === 'about'}
          onToggle={() => toggle('about')}
          testID="potential-about"
        />
      ) : null}
      {open === 'about'
        ? [...(chosen?.caption ? [chosen.caption] : []), ...about, meta.attribution].map((text) => (
            <Text key={text} style={styles.about}>
              {text}
            </Text>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  settings: { gap: 4, paddingVertical: 4 },
  label: { fontSize: 13, color: theme.textMuted },
  small: { fontSize: 12, color: theme.textMuted },
  link: { flexShrink: 1, fontSize: 13, color: theme.accent },
  disclosure: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  current: {
    flex: 1,
    textAlign: 'right',
    fontSize: 14,
    fontWeight: '600',
    color: theme.text,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 4 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: theme.surfaceMuted,
  },
  chipOn: { backgroundColor: theme.accent },
  chipText: { fontSize: 13, fontWeight: '600', color: theme.text },
  chipTextOn: { color: theme.onAccent },
  sliderRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  slider: { flex: 1, height: 44, marginHorizontal: 9, justifyContent: 'center' },
  track: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: theme.surfaceMuted,
  },
  trackOn: { height: 4, backgroundColor: theme.accent },
  thumb: {
    position: 'absolute',
    top: 13,
    width: 18,
    height: 18,
    marginLeft: -9,
    borderRadius: 9,
    backgroundColor: theme.accent,
  },
  value: { minWidth: 44, textAlign: 'right', fontSize: 13, color: theme.text },
  legend: {
    minHeight: 24,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  water: { overflow: 'hidden', backgroundColor: MAP_WATER },
  ramp: { flex: 1, flexDirection: 'row', height: 12, borderRadius: 6 },
  band: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  swatch: { width: 16, height: 12, borderRadius: 3 },
  about: { fontSize: 12, lineHeight: 17, color: theme.textMuted, paddingBottom: 6 },
});
