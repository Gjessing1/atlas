import { tr } from '@atlas/core';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { ChevronRightIcon } from './icons';
import { Glyph } from './LucideIcon';
import { useCardColors } from './PlaceCardParts';
import { Pressable } from './Pressable';
import { theme } from './theme';

/**
 * The app's buttons, chips and list rows, after Material 3. Every sheet used to
 * define its own, so two sheets a tap apart disagreed on height, corner and
 * colour. Use these; a sheet's own styles only place them (`style`).
 */

type ControlProps = Omit<PressableProps, 'style' | 'children'> & {
  /** Placement only: margins, flex, alignment. The look belongs here. */
  style?: StyleProp<ViewStyle>;
};

/**
 * `filled` is the one action a screen wants tapped, `tonal` anything beside it, `danger` a
 * destructive one that is the point of its dialog, and `text` / `dangerText` the quiet ones.
 */
export type ButtonKind = 'filled' | 'tonal' | 'danger' | 'text' | 'dangerText';

export function Button({
  children,
  kind = 'filled',
  icon,
  busy = false,
  disabled,
  style,
  ...props
}: ControlProps & {
  /** The words on it. */
  children: ReactNode;
  kind?: ButtonKind;
  /** Drawn before the words. */
  icon?: ReactNode;
  /** Working on it: a spinner in place of the words. Disable it separately. */
  busy?: boolean;
}) {
  return (
    <Pressable
      disabled={disabled}
      {...props}
      style={[styles.button, BUTTON_FILL[kind], disabled && styles.disabled, style]}
    >
      {busy ? (
        <ActivityIndicator color={kind === 'filled' ? theme.onAccent : theme.accent} />
      ) : (
        <>
          {icon}
          <Text style={[styles.buttonText, { color: BUTTON_INK[kind] }]}>{children}</Text>
        </>
      )}
    </Pressable>
  );
}

const BUTTON_INK = {
  filled: theme.onAccent,
  tonal: theme.text,
  danger: theme.onAccent,
  text: theme.accent,
  dangerText: theme.danger,
} as const;

/** One choice among a few, or a filter: outlined at rest, tinted while selected. */
export function Chip({
  children,
  selected = false,
  icon,
  disabled,
  style,
  ...props
}: ControlProps & { children: ReactNode; selected?: boolean; icon?: ReactNode }) {
  return (
    <Pressable
      disabled={disabled}
      accessibilityState={{ selected }}
      {...props}
      style={[styles.chip, selected && styles.chipOn, disabled && styles.disabled, style]}
    >
      {icon}
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{children}</Text>
    </Pressable>
  );
}

/** Something assigned, which pressing takes off again: a tag on a place. */
export function RemovableChip({
  label,
  onRemove,
  testID,
}: {
  label: string;
  onRemove: () => void;
  testID?: string;
}) {
  const colors = useCardColors();
  return (
    <Pressable
      style={styles.chip}
      onPress={onRemove}
      accessibilityLabel={tr('Remove {label}', { label })}
      testID={testID}
    >
      <Text style={styles.chipText}>{label}</Text>
      <Glyph name="x" size={16} color={colors.onSurfaceVariant} />
    </Pressable>
  );
}

/**
 * A setting as one row: what it is, what it is set to, and a way in. The value sits after the
 * title, or under it with `stacked` where it can be long.
 */
export function ListRow({
  icon,
  title,
  value,
  stacked = false,
  trailing,
  onPress,
  accessibilityLabel,
  testID,
}: {
  icon: ReactNode;
  title: string;
  value?: string;
  stacked?: boolean;
  /** Replaces the chevron. */
  trailing?: ReactNode;
  onPress: () => void;
  /** When the value is drawn rather than written. */
  accessibilityLabel?: string;
  testID?: string;
}) {
  const colors = useCardColors();
  const valueText = value ? (
    <Text
      style={[stacked ? styles.rowUnder : styles.rowValue, { color: colors.onSurfaceVariant }]}
      numberOfLines={stacked ? 2 : 1}
    >
      {value}
    </Text>
  ) : null;
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel ?? (value ? `${title}: ${value}` : title)}
      testID={testID}
    >
      <View style={styles.rowIcon}>{icon}</View>
      <View style={stacked ? styles.rowGrow : null}>
        <Text style={styles.rowTitle}>{title}</Text>
        {stacked ? valueText : null}
      </View>
      {stacked ? null : <View style={styles.rowGrow}>{valueText}</View>}
      {trailing ?? <ChevronRightIcon color={colors.onSurfaceVariant} />}
    </Pressable>
  );
}

/** A floating button on the map that opens a list, placed by its caller. */
export function MapPill({
  children,
  top,
  left,
  onPress,
  testID,
}: {
  children: ReactNode;
  top: number;
  left: number;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable style={[styles.mapPill, { top, left }]} onPress={onPress} testID={testID}>
      <Text style={styles.mapPillText}>{children}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 24,
    paddingHorizontal: 18,
  },
  buttonText: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  disabled: { opacity: 0.5 },
  chip: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
    paddingHorizontal: 14,
  },
  chipOn: { borderColor: theme.accent, backgroundColor: theme.accentFaint },
  chipText: { fontSize: 14, color: theme.text },
  chipTextOn: { fontWeight: '700' },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowIcon: { width: 24, alignItems: 'center' },
  rowTitle: { fontSize: 16, color: theme.text },
  rowGrow: { flex: 1 },
  rowValue: { fontSize: 14, textAlign: 'right' },
  rowUnder: { fontSize: 14 },
  pressed: { opacity: 0.65 },
  mapPill: {
    position: 'absolute',
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: theme.surfaceOverlay,
    elevation: 3,
  },
  mapPillText: { color: theme.text, fontSize: 12, fontWeight: '700' },
});

const BUTTON_FILL = StyleSheet.create({
  filled: { backgroundColor: theme.accent },
  tonal: { backgroundColor: theme.surfaceMuted },
  danger: { backgroundColor: theme.danger },
  text: {},
  dangerText: {},
});
