import { tr } from '@atlas/core';
import type { BoatController } from '@atlas/app-hooks';
import type { MobView } from '@atlas/navigation';
import { Linking, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Glyph } from '../ui/LucideIcon';
import { BIG_TEXT_SCALE, BoatButton, BoatText, Reading, Strip, useBoatColors } from './boatParts';

/** Norwegian sea rescue ashore; the coast radio watch listens on channel 16. */
const RESCUE = '120';

/** Red across the panel's top, with the time since the button was pressed. */
export function MobHead({ mob }: { mob: MobView }) {
  return (
    <View style={styles.head} accessibilityLiveRegion="assertive">
      <Text
        style={styles.title}
        maxFontSizeMultiplier={BIG_TEXT_SCALE}
        numberOfLines={1}
        adjustsFontSizeToFit
        accessibilityRole="header"
      >
        {tr('Man overboard')}
      </Text>
      <Text
        style={styles.elapsed}
        maxFontSizeMultiplier={BIG_TEXT_SCALE}
        accessibilityLabel={tr('{elapsed} since marked', { elapsed: mob.elapsed })}
        testID="boat-mob-elapsed"
      >
        {mob.elapsed}
      </Text>
    </View>
  );
}

/**
 * The way back, and nothing else (docs/BOAT.md B20): where to turn, how far, and
 * the position to read out.
 */
export function MobBody({ boat, mob }: { boat: BoatController; mob: MobView }) {
  const colors = useBoatColors();
  const { status, error, fix, panel } = boat;
  const live = status.state === 'live';
  const course = live ? (fix?.courseDeg ?? null) : null;
  // Relative to the bow, since that is how one steers. At rest a phone does not
  // know where the bow points, and then only the bearing is said.
  const turn =
    mob.bearingDeg !== null && course !== null ? (mob.bearingDeg - course + 360) % 360 : null;
  return (
    <>
      {(error ?? status.message) ? (
        <Strip level={error ? 'danger' : 'warning'} testID={error ? 'boat-error' : 'boat-status'}>
          {error ?? status.message}
        </Strip>
      ) : null}
      {error ? (
        <BoatButton onPress={boat.retry} testID="boat-retry">
          {tr('Try again')}
        </BoatButton>
      ) : null}
      <View style={styles.row}>
        {turn !== null ? (
          <View
            style={{ transform: [{ rotate: `${Math.round(turn)}deg` }] }}
            accessible
            accessibilityLabel={turnWords(turn)}
            testID="boat-mob-arrow"
          >
            <Svg width={84} height={84} viewBox="0 0 24 24">
              <Path d="M12 1.5 20 21l-8-4.6L4 21z" fill={colors.dangerInk} />
            </Svg>
          </View>
        ) : null}
        <Reading
          label={tr('Bearing')}
          value={mob.bearing}
          size={46}
          dim={!live}
          testID="boat-mob-bearing"
        />
        <Reading
          label={tr('Distance')}
          value={mob.distance}
          size={46}
          dim={!live}
          testID="boat-mob-distance"
        />
      </View>
      {mob.note ? (
        <BoatText bold color={colors.dangerInk} testID="boat-mob-note">
          {mob.note}
        </BoatText>
      ) : null}
      {mob.position ? (
        <View style={[styles.position, { borderColor: colors.line }]}>
          <BoatText quiet size={14}>
            {tr('Position to give')}
          </BoatText>
          <Text
            style={[styles.coords, { color: colors.ink }]}
            maxFontSizeMultiplier={BIG_TEXT_SCALE}
            selectable
            testID="boat-mob-position"
          >
            {mob.position}
          </Text>
        </View>
      ) : null}
      <BoatText quiet size={15} testID="boat-mob-speed">
        {tr('Speed {speed} · Course {course}', { speed: panel.speed, course: panel.course })}
      </BoatText>
    </>
  );
}

/** Who to call. Under the panel's scrolling part, so that it is on screen however little fits. */
export function MobCalls() {
  const colors = useBoatColors();
  return (
    <>
      <BoatButton
        grow
        kind="danger"
        role="link"
        icon={<Glyph name="phone" size={24} color="#ffffff" />}
        label={tr('Call {rescue}, sea rescue', { rescue: RESCUE })}
        onPress={() => void Linking.openURL(`tel:${RESCUE}`).catch(() => undefined)}
        testID="boat-mob-call"
      >
        {tr('Call {rescue}', { rescue: RESCUE })}
      </BoatButton>
      <View
        style={[styles.vhf, { borderColor: colors.line }]}
        accessible
        accessibilityLabel={tr('Or call on VHF, channel 16')}
        testID="boat-mob-vhf"
      >
        <BoatText bold size={20}>
          {tr('VHF 16')}
        </BoatText>
      </View>
    </>
  );
}

function turnWords(turn: number): string {
  const degrees = Math.round(turn <= 180 ? turn : 360 - turn);
  if (degrees <= 10) return tr('Straight ahead');
  if (degrees >= 170) return tr('Straight behind you');
  return turn <= 180
    ? tr('{degrees} degrees to the right', { degrees })
    : tr('{degrees} degrees to the left', { degrees });
}

const styles = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#c62828',
  },
  title: { flexShrink: 1, color: '#ffffff', fontSize: 24, fontWeight: '800' },
  elapsed: {
    color: '#ffffff',
    fontSize: 30,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  position: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8 },
  coords: { fontSize: 25, lineHeight: 33, fontWeight: '700', fontVariant: ['tabular-nums'] },
  vhf: {
    minHeight: 56,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
