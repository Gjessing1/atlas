import { tr } from '@atlas/core';
import type { ReactNode } from 'react';
import { StyleSheet, Text, useColorScheme, View, type ColorValue } from 'react-native';

import { Pressable } from '../ui/Pressable';
import { theme } from '../ui/theme';
import { splitUnit, spokenReading } from './boatWords';

/** Nothing on the boat screen is smaller to press than this (docs/BOAT.md B8). */
export const BOAT_TOUCH = 56;
/** The big numbers are big already; past this they push each other off the panel. */
export const BIG_TEXT_SCALE = 1.15;
const TEXT_SCALE = 1.4;

/**
 * Colours for a panel read in glare: solid, and further apart than the app's own
 * quiet tones. `danger` and `warning` carry white and black text.
 */
const LIGHT = {
  panel: '#ffffff',
  ink: '#0b1117',
  quiet: '#46505a',
  button: '#e3e8ee',
  line: '#ccd3da',
  accent: '#0b57c2',
  onAccent: '#ffffff',
  danger: '#c62828',
  dangerInk: '#b3201f',
  warning: '#ffc233',
  ok: '#0a6b4a',
};
const DARK: typeof LIGHT = {
  panel: '#14191f',
  ink: '#f6f8fa',
  quiet: '#b9c2cc',
  button: '#2b333c',
  line: '#39424c',
  accent: '#8ab8ff',
  onAccent: '#08182c',
  danger: '#c62828',
  dangerInk: '#ff9a94',
  warning: '#ffc233',
  ok: '#74d6ac',
};
export const useBoatColors = () => (useColorScheme() === 'dark' ? DARK : LIGHT);

/** One number and what it is. The unit is smaller, so that the number carries. */
export function Reading({
  label,
  value,
  size,
  dim = false,
  detail,
  testID,
}: {
  label: string;
  /** As the shared panel words it: "5.4 kn", "047°", "–". */
  value: string;
  size: number;
  /** Not to be trusted now: kept, and visibly faded (B5). */
  dim?: boolean;
  /** Under it, small: what an arrival time builds on. */
  detail?: string;
  testID?: string;
}) {
  const colors = useBoatColors();
  const { value: number, unit } = splitUnit(value);
  return (
    <View
      style={styles.reading}
      accessible
      accessibilityLabel={`${label}: ${spokenReading(value)}${detail ? `, ${spokenReading(detail)}` : ''}${dim ? tr(', old') : ''}`}
      testID={testID}
    >
      <Text
        style={[styles.label, { color: colors.quiet }]}
        maxFontSizeMultiplier={TEXT_SCALE}
        numberOfLines={1}
      >
        {label}
      </Text>
      <Text
        style={[
          styles.number,
          { color: colors.ink, fontSize: size, lineHeight: Math.round(size * 1.12) },
          dim && styles.dim,
        ]}
        maxFontSizeMultiplier={BIG_TEXT_SCALE}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
      >
        {number}
        {unit ? (
          <Text style={{ fontSize: Math.max(15, Math.round(size * 0.4)) }}>{` ${unit}`}</Text>
        ) : null}
      </Text>
      {detail ? (
        <Text
          style={[styles.detail, { color: colors.quiet }]}
          maxFontSizeMultiplier={TEXT_SCALE}
          numberOfLines={2}
        >
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

/** A button for wet fingers. */
export function BoatButton({
  children,
  onPress,
  kind = 'plain',
  icon,
  disabled = false,
  grow = false,
  label,
  role,
  testID,
}: {
  children: ReactNode;
  onPress: () => void;
  kind?: 'plain' | 'accent' | 'danger';
  icon?: ReactNode;
  disabled?: boolean;
  /** Share the row's width with the others that grow. */
  grow?: boolean;
  label?: string;
  role?: 'link';
  testID: string;
}) {
  const colors = useBoatColors();
  const [fill, ink] =
    kind === 'accent'
      ? [colors.accent, colors.onAccent]
      : kind === 'danger'
        ? [colors.danger, '#ffffff']
        : [colors.button, colors.ink];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityRole={role ?? 'button'}
      accessibilityState={{ disabled }}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: fill },
        grow && styles.grow,
        disabled && styles.off,
        pressed && styles.pressed,
      ]}
    >
      {icon}
      <Text
        style={[styles.buttonText, { color: ink }]}
        maxFontSizeMultiplier={TEXT_SCALE}
        numberOfLines={grow ? 1 : 2}
        adjustsFontSizeToFit={grow}
        minimumFontScale={0.75}
      >
        {children}
      </Text>
    </Pressable>
  );
}

/** Readings side by side: their labels on one line, whatever the size of the numbers. */
export const READINGS = {
  flexDirection: 'row',
  alignItems: 'flex-start',
  gap: 10,
} as const;

/** A square button with a picture for a name. */
export function BoatIconButton({
  children,
  label,
  onPress,
  disabled = false,
  testID,
}: {
  children: ReactNode;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID: string;
}) {
  const colors = useBoatColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      testID={testID}
      style={({ pressed }) => [
        styles.square,
        { backgroundColor: colors.button },
        disabled && styles.off,
        pressed && styles.pressed,
      ]}
    >
      {children}
    </Pressable>
  );
}

/** Man overboard: the same red button in the same corner, whatever else is on the panel. */
export function MobButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={tr('Man overboard. Marks the position at once.')}
      testID="boat-mob"
      style={({ pressed }) => [styles.mob, pressed && styles.pressed]}
    >
      <Text style={styles.mobText} maxFontSizeMultiplier={BIG_TEXT_SCALE}>
        {tr('MOB')}
      </Text>
    </Pressable>
  );
}

export interface AskAction {
  label: string;
  onPress: () => void;
  kind?: 'plain' | 'accent' | 'danger';
  testID: string;
}

/**
 * A question in the panel itself, where the thumb already is. The first answer is
 * the harmless one.
 */
export function Ask({
  title,
  detail,
  actions,
}: {
  title: string;
  detail?: string;
  actions: readonly AskAction[];
}) {
  const colors = useBoatColors();
  return (
    <View style={styles.ask} accessibilityLiveRegion="polite" testID="boat-ask">
      <Text style={[styles.askTitle, { color: colors.ink }]} maxFontSizeMultiplier={TEXT_SCALE}>
        {title}
      </Text>
      {detail ? (
        <Text style={[styles.body, { color: colors.quiet }]} maxFontSizeMultiplier={TEXT_SCALE}>
          {detail}
        </Text>
      ) : null}
      {actions.map((action) => (
        <BoatButton
          key={action.testID}
          kind={action.kind}
          onPress={action.onPress}
          testID={action.testID}
        >
          {action.label}
        </BoatButton>
      ))}
    </View>
  );
}

/** A line across the panel that something is wrong. */
export function Strip({
  children,
  level,
  testID,
}: {
  children: ReactNode;
  level: 'warning' | 'danger';
  testID?: string;
}) {
  const colors = useBoatColors();
  const danger = level === 'danger';
  return (
    <View
      style={[styles.strip, { backgroundColor: danger ? colors.danger : colors.warning }]}
      accessibilityLiveRegion="polite"
    >
      <Text
        style={[styles.stripText, { color: danger ? '#ffffff' : '#1c1300' }]}
        maxFontSizeMultiplier={TEXT_SCALE}
        testID={testID}
      >
        {children}
      </Text>
    </View>
  );
}

export function BoatText({
  children,
  quiet = false,
  color,
  size = 16,
  bold = false,
  lines,
  testID,
}: {
  children: ReactNode;
  quiet?: boolean;
  color?: ColorValue;
  size?: number;
  bold?: boolean;
  lines?: number;
  testID?: string;
}) {
  const colors = useBoatColors();
  return (
    <Text
      style={{
        color: color ?? (quiet ? colors.quiet : colors.ink),
        fontSize: size,
        lineHeight: Math.round(size * 1.35),
        fontWeight: bold ? '700' : '400',
        fontVariant: ['tabular-nums'],
      }}
      maxFontSizeMultiplier={TEXT_SCALE}
      numberOfLines={lines}
      testID={testID}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  reading: { flex: 1, minWidth: 0 },
  label: { fontSize: 14, fontWeight: '600' },
  number: { fontWeight: '700', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  detail: { fontSize: 13, lineHeight: 17 },
  dim: { opacity: 0.35 },
  button: {
    minHeight: BOAT_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  // Up to four share a row, so the words get the room.
  grow: { flex: 1, paddingHorizontal: 6 },
  buttonText: { fontSize: 17, fontWeight: '700', textAlign: 'center', flexShrink: 1 },
  square: {
    width: BOAT_TOUCH,
    height: BOAT_TOUCH,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  off: { opacity: 0.35 },
  pressed: { opacity: 0.7 },
  mob: {
    minWidth: 104,
    height: 64,
    borderRadius: 18,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#c62828',
  },
  mobText: { color: theme.onAccent, fontSize: 24, fontWeight: '900', letterSpacing: 1 },
  ask: { gap: 10 },
  askTitle: { fontSize: 20, fontWeight: '800' },
  body: { fontSize: 15, lineHeight: 20 },
  strip: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  stripText: { fontSize: 17, fontWeight: '700' },
});
