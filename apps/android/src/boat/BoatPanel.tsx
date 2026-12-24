import { tr } from '@atlas/core';
import type { BoatController } from '@atlas/app-hooks';
import { speedLimitLine } from '@atlas/navigation';
import { StyleSheet, Text, View } from 'react-native';

import { Glyph } from '../ui/LucideIcon';
import { Pressable } from '../ui/Pressable';
import {
  BoatButton,
  BoatIconButton,
  BoatText,
  BIG_TEXT_SCALE,
  Reading,
  READINGS,
  Strip,
  useBoatColors,
} from './boatParts';
import { boatRouteTitle } from './boatWords';

/**
 * Speed and course, in the same place whatever else the panel shows, with what is
 * wrong with them above (docs/BOAT.md B4, B5).
 */
export function BoatHead({ boat, compact = false }: { boat: BoatController; compact?: boolean }) {
  const { panel, status, error, speedLimit } = boat;
  const dim = status.state !== 'live';
  const limitLine = speedLimit && speedLimitLine(speedLimit);
  return (
    <>
      {error ? (
        <View style={styles.row}>
          <View style={styles.fill}>
            <Strip level="danger" testID="boat-error">
              {error}
            </Strip>
          </View>
          <BoatButton onPress={boat.retry} testID="boat-retry">
            {tr('Try again')}
          </BoatButton>
        </View>
      ) : status.message ? (
        <Strip level="warning" testID="boat-status">
          {status.message}
        </Strip>
      ) : null}
      <View style={READINGS}>
        <View style={styles.speed}>
          <Reading
            label={tr('Speed')}
            value={panel.speed}
            size={compact ? 44 : 68}
            dim={dim}
            testID="boat-speed"
          />
        </View>
        <Reading
          label={tr('Course')}
          value={panel.course}
          size={compact ? 34 : 48}
          dim={dim}
          testID="boat-course"
        />
        {speedLimit && speedLimit.knots !== null ? <LimitSign limit={speedLimit} /> : null}
      </View>
      {limitLine ? (
        <View testID="boat-speed-limit-line">
          <BoatText quiet size={14} lines={2}>
            {limitLine}
          </BoatText>
        </View>
      ) : null}
    </>
  );
}

/** Drawn as the sign ashore is: a red ring, and filled red once it is passed. */
function LimitSign({ limit }: { limit: NonNullable<BoatController['speedLimit']> }) {
  return (
    <View
      style={[styles.limit, limit.exceeded && styles.limitOver]}
      accessible
      accessibilityLabel={
        tr('Speed limit {knots} knots', { knots: limit.knots }) +
        (limit.exceeded ? tr(', you are over it') : '')
      }
      testID="boat-speed-limit"
    >
      <Text
        style={[styles.limitText, limit.exceeded && styles.limitTextOver]}
        maxFontSizeMultiplier={BIG_TEXT_SCALE}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {limit.text.replace(/ kn$/, '')}
      </Text>
      <Text style={[styles.limitUnit, limit.exceeded && styles.limitTextOver]}>{tr('kn')}</Text>
    </View>
  );
}

/** What stands under speed and course: the route being steered, or one to go on with. */
export function BoatBody({ boat, onTrip }: { boat: BoatController; onTrip: () => void }) {
  const colors = useBoatColors();
  const { panel, status, resumable } = boat;
  const dim = status.state !== 'live';
  const { route } = panel;
  const trip = (
    <Pressable
      onPress={onTrip}
      style={({ pressed }) => [styles.trip, pressed && styles.pressed]}
      accessibilityLabel={tr('Trip: {trip}. Set to zero.', { trip: panel.trip })}
      testID="boat-trip"
    >
      <Reading label={tr('Trip')} value={panel.trip} size={26} />
    </Pressable>
  );
  if (!route) {
    return (
      <>
        {resumable ? (
          <View style={[styles.resume, { borderColor: colors.line }]} testID="boat-resume-row">
            <BoatText bold lines={2}>
              {tr('Go on to {boatRouteTitle}?', { boatRouteTitle: boatRouteTitle(resumable) })}
            </BoatText>
            <View style={styles.row}>
              <BoatButton grow onPress={boat.dismissResume} testID="boat-resume-dismiss">
                {tr('No')}
              </BoatButton>
              <BoatButton grow kind="accent" onPress={boat.resume} testID="boat-resume">
                {tr('Go on')}
              </BoatButton>
            </View>
          </View>
        ) : null}
        <View style={styles.row}>{trip}</View>
      </>
    );
  }
  return (
    <>
      <View style={styles.row}>
        <BoatIconButton
          label={tr('Previous point')}
          onPress={boat.previousPoint}
          disabled={!boat.canPrevious}
          testID="boat-previous"
        >
          <Glyph name="chevron-left" size={30} color={colors.ink} />
        </BoatIconButton>
        <View style={styles.next} testID="boat-next-point">
          <BoatText quiet size={14} lines={1}>
            {tr('Next point · {position}', { position: route.position })}
          </BoatText>
          <BoatText bold size={20} lines={1}>
            {route.next}
          </BoatText>
        </View>
        <BoatIconButton
          label={tr('Next point')}
          onPress={boat.nextPoint}
          disabled={!boat.canNext}
          testID="boat-next"
        >
          <Glyph name="chevron-right" size={30} color={colors.ink} />
        </BoatIconButton>
      </View>
      <View style={READINGS}>
        <Reading
          label={tr('Bearing')}
          value={route.bearing}
          size={32}
          dim={dim}
          testID="boat-next-bearing"
        />
        <Reading
          label={tr('Distance')}
          value={route.distance}
          size={32}
          dim={dim}
          testID="boat-next-distance"
        />
        <Reading
          label={tr('Time')}
          value={route.time}
          size={26}
          dim={dim}
          testID="boat-next-time"
        />
      </View>
      <View style={READINGS}>
        <Reading
          label={tr('Off line')}
          value={route.offLine}
          size={24}
          dim={dim}
          testID="boat-off-line"
        />
        <Reading
          label={tr('Arrival')}
          value={route.arrival}
          size={24}
          dim={dim}
          detail={route.arrivalBasis}
          testID="boat-arrival"
        />
        {trip}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  fill: { flex: 1 },
  speed: { flex: 1.35 },
  next: { flex: 1, minWidth: 0 },
  trip: { flex: 1, minHeight: 56 },
  pressed: { opacity: 0.6 },
  resume: { gap: 10, borderWidth: 1, borderRadius: 16, padding: 12 },
  limit: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 7,
    borderColor: '#c62828',
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  limitOver: { backgroundColor: '#c62828' },
  limitText: { fontSize: 24, lineHeight: 27, fontWeight: '800', color: '#0b1117' },
  limitTextOver: { color: '#ffffff' },
  limitUnit: { fontSize: 11, lineHeight: 12, fontWeight: '700', color: '#0b1117' },
});
