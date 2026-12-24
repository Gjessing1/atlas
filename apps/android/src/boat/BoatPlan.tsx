import type { BoatCruise, SeaRouteBrief, SeaRouteItem } from '@atlas/app-hooks';
import {
  CRUISE_KN_LIMITS,
  fmtClock,
  fmtDayClock,
  fmtDuration,
  fmtNm,
  fmtSetKnots,
  tr,
} from '@atlas/core';
import type { BoatLeg } from '@atlas/navigation';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../ui/controls';
import { Glyph } from '../ui/LucideIcon';
import { Pressable } from '../ui/Pressable';
import { theme } from '../ui/theme';
import { stepCruiseKn } from './boatSteps';
import { spokenReading } from './boatWords';

/** Further off than this, a clock time alone does not say which day. */
const SAME_DAY_MS = 20 * 3_600_000;

/** The legs of a boat plan, in the order they are sailed (docs/BOAT.md B11). */
export function BoatLegs({
  legs,
  sea,
}: {
  legs: readonly BoatLeg[];
  /** Wind, waves and current on each leg, worded. */
  sea: SeaRouteBrief['legs'];
}) {
  return (
    <View style={styles.legs} testID="boat-legs">
      {legs.map((leg, i) => (
        <View
          key={i}
          accessible
          accessibilityLabel={[
            tr('Leg {i} to {to}: {spokenReading}, {spokenReading2}, {duration}', {
              i: i + 1,
              to: leg.to,
              spokenReading: spokenReading(leg.bearing),
              spokenReading2: spokenReading(leg.distance),
              duration: fmtDuration(leg.timeMs),
            }),
            sea[i],
          ]
            .filter(Boolean)
            .join('. ')}
          testID={`boat-leg-${i}`}
        >
          <View style={styles.leg}>
            <Text style={styles.to} numberOfLines={1}>
              {i + 1} → {leg.to}
            </Text>
            <Text style={styles.bearing}>{leg.bearing}</Text>
            <Text style={styles.figure}>{leg.distance}</Text>
            <Text style={styles.figure}>{fmtDuration(leg.timeMs)}</Text>
          </View>
          {sea[i] ? <Text style={styles.detail}>{sea[i]}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/** More than this pushes the plan itself out of sight. */
const SHOWN = 3;

function SeaItem({ item }: { item: SeaRouteItem }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      style={[styles.item, item.level === 'warning' && styles.itemWarning]}
      onPress={() => setOpen((now) => !now)}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      testID={`boat-sea-item-${item.id}`}
    >
      <View style={styles.itemHead}>
        <Text style={styles.itemTitle}>{item.title}</Text>
        <Glyph name={open ? 'chevron-up' : 'chevron-down'} size={18} color={theme.icon} />
      </View>
      <Text style={styles.detail}>{item.where}</Text>
      {item.reason ? <Text style={styles.detail}>{item.reason}</Text> : null}
      {open ? <Text style={styles.itemText}>{item.detail}</Text> : null}
    </Pressable>
  );
}

/** What the sea is like on the way, what to look out for, and what nobody could say. */
export function SeaOnTheWay({ sea }: { sea: SeaRouteBrief }) {
  const [all, setAll] = useState(false);
  const { loading, headline, items, clear, gaps } = sea;
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <View style={styles.sea} testID="boat-sea">
      <Text style={styles.detail}>{tr('On the way')}</Text>
      <Text style={styles.headline} accessibilityLiveRegion="polite" testID="boat-sea-headline">
        {headline ?? (loading ? tr('Reading the forecast and the warnings…') : tr('No forecast'))}
      </Text>
      {shown.map((item) => (
        <SeaItem key={item.id} item={item} />
      ))}
      {shown.length < items.length ? (
        <Button kind="tonal" onPress={() => setAll(true)} testID="boat-sea-more">
          {tr('Show {count} more', { count: items.length - shown.length })}
        </Button>
      ) : null}
      {clear ? (
        <Text style={styles.detail}>{tr('No warnings or notices found along it.')}</Text>
      ) : null}
      {gaps.map((gap) => (
        <Text key={gap} style={styles.gap} testID="boat-sea-gap">
          {gap}
        </Text>
      ))}
      <Text style={styles.source}>MET Norway · Kystverket · Kartverket</Text>
    </View>
  );
}

/** Totals: time first, as for every other plan, then miles and the clock. */
export function BoatTotals({
  distanceM,
  timeMs,
  cruiseKn,
}: {
  distanceM: number;
  timeMs: number;
  cruiseKn: number;
}) {
  const arrival = (timeMs > SAME_DAY_MS ? fmtDayClock : fmtClock)(Date.now() + timeMs);
  return (
    <>
      <Text style={styles.time} testID="boat-plan-total">
        {fmtDuration(timeMs)} · {fmtNm(distanceM)}
      </Text>
      <Text style={styles.detail}>
        {tr('Leave now, arrive {arrival} · at {setKnots}', {
          arrival,
          setKnots: fmtSetKnots(cruiseKn),
        })}
      </Text>
    </>
  );
}

/** The speed every time in the plan rests on, changed where the times are read. */
export function CruiseSpeed({ cruise }: { cruise: BoatCruise }) {
  const { kn, setKn } = cruise;
  const step = (by: 1 | -1, limit: number) => (
    <Pressable
      style={[styles.step, kn === limit && styles.stepOff]}
      onPress={() => setKn(stepCruiseKn(kn, by))}
      disabled={kn === limit}
      accessibilityRole="button"
      accessibilityLabel={by > 0 ? tr('Faster') : tr('Slower')}
      testID={by > 0 ? 'boat-cruise-up' : 'boat-cruise-down'}
    >
      <Text style={styles.stepText}>{by > 0 ? '+' : '−'}</Text>
    </Pressable>
  );
  return (
    <View style={styles.cruise}>
      <Text style={styles.cruiseLabel}>{tr('Cruising speed')}</Text>
      {step(-1, CRUISE_KN_LIMITS.min)}
      <Text
        style={styles.cruiseValue}
        accessibilityLabel={spokenReading(fmtSetKnots(kn))}
        accessibilityLiveRegion="polite"
        testID="boat-cruise"
      >
        {fmtSetKnots(kn)}
      </Text>
      {step(1, CRUISE_KN_LIMITS.max)}
    </View>
  );
}

/** What the plan is not: a line somebody checked. */
export function BoatPlanNote({
  depthsChecked,
  onShowChart,
}: {
  /** The plan is held against the charted depths, which says so itself. */
  depthsChecked: boolean;
  onShowChart?: (() => void) | undefined;
}) {
  return (
    <View style={styles.note} testID="boat-plan-note">
      <Text style={styles.noteText}>
        {tr('Legs are straight and go exactly where you put the points.')}
        {depthsChecked ? '' : tr(' Atlas does not check them for land or shallow water.')}
      </Text>
      {onShowChart ? (
        <Button kind="tonal" onPress={onShowChart} testID="boat-show-chart">
          {tr('Show the nautical chart')}
        </Button>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  legs: { gap: 2 },
  leg: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  to: { flex: 1, color: theme.text, fontSize: 14 },
  bearing: {
    color: theme.text,
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  figure: {
    minWidth: 62,
    textAlign: 'right',
    color: theme.textMuted,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  time: { color: theme.text, fontSize: 22, fontWeight: '800' },
  detail: { color: theme.textMuted, fontSize: 13 },
  cruise: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cruiseLabel: { flex: 1, color: theme.text, fontSize: 14 },
  cruiseValue: {
    minWidth: 64,
    textAlign: 'center',
    color: theme.text,
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  step: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.surfaceActive,
  },
  stepOff: { opacity: 0.4 },
  stepText: { color: theme.text, fontSize: 24, fontWeight: '700' },
  sea: { gap: 6 },
  headline: { color: theme.text, fontSize: 16, fontWeight: '700' },
  item: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderLeftWidth: 4,
    borderLeftColor: theme.outlineVariant,
    backgroundColor: theme.surfaceActive,
  },
  itemWarning: { borderLeftColor: theme.warning },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemTitle: { flex: 1, color: theme.text, fontSize: 15, fontWeight: '700' },
  itemText: { color: theme.text, fontSize: 14, lineHeight: 20, marginTop: 6 },
  gap: {
    paddingLeft: 10,
    borderLeftWidth: 3,
    borderLeftColor: theme.warning,
    color: theme.text,
    fontSize: 13,
  },
  source: { color: theme.textMuted, fontSize: 11 },
  note: { gap: 8, alignItems: 'flex-start' },
  noteText: { color: theme.textMuted, fontSize: 13, lineHeight: 18 },
});
