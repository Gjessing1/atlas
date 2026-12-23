import type { LucideGlyphId } from '@atlas/core';
import { Children, type ReactNode } from 'react';
import { StyleSheet, Text, useColorScheme, View } from 'react-native';

import { Glyph } from './LucideIcon';
import { Pressable } from './Pressable';
import { theme } from './theme';

/**
 * The Material 3 roles the platform theme has no attribute for. Picked in script
 * because an SVG stroke needs a plain colour string; `useColorScheme` follows
 * both the system and Atlas's own Light/Dark setting.
 */
const LIGHT = {
  container: '#f1f2f3',
  onSurfaceVariant: '#5a5d61',
  tonal: '#e2e9f2',
  onTonal: '#3f566d',
  /** A live time, readable as text on the container where `theme.success` is not. */
  live: '#1e6b34',
};
const DARK: typeof LIGHT = {
  container: '#4e5053',
  onSurfaceVariant: '#cfd2d6',
  tonal: '#53667b',
  onTonal: '#e3edf8',
  live: '#7fd49a',
};
export const useCardColors = () => (useColorScheme() === 'dark' ? DARK : LIGHT);

/** Diameter of a quick action; the card's opening height counts on it. */
export const ACTION_SIZE = 56;
/** Height of a section's heading row, for the same reason. */
export const SECTION_HEAD = 52;

/** One of the round icon-only actions above the card's divider. */
export function CardAction({
  glyph,
  label,
  primary = false,
  expanded,
  onPress,
  testID,
}: {
  glyph: LucideGlyphId;
  /** What a screen reader says; the button itself shows no words. */
  label: string;
  primary?: boolean;
  /** For an action that opens something in the card. */
  expanded?: boolean;
  onPress: () => void;
  testID: string;
}) {
  const colors = useCardColors();
  // An open toggle swaps its tones; the accent stays with the one main action.
  const [fill, ink] = primary
    ? [theme.accent, theme.onAccent]
    : expanded
      ? [colors.onTonal, colors.tonal]
      : [colors.tonal, colors.onTonal];
  return (
    <Pressable
      style={({ pressed }) => [styles.action, { backgroundColor: fill }, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      testID={testID}
    >
      <Glyph name={glyph} size={24} color={ink} filled={primary} />
    </Pressable>
  );
}

/** A heading that folds its contents away, with an optional answer on its own line. */
export function CardSection({
  title,
  value,
  open,
  hidden = false,
  onToggle,
  children,
  testID,
}: {
  title: string;
  value?: string;
  open?: boolean;
  /** Its contents are below the sheet's edge, so the heading must not claim they show. */
  hidden?: boolean;
  /** Left out, the heading is only a heading. */
  onToggle?: () => void;
  children?: ReactNode;
  testID?: string;
}) {
  const colors = useCardColors();
  const showing = open && !hidden;
  const head = (
    <>
      <Text style={styles.sectionTitle}>{title}</Text>
      {value ? (
        <Text style={styles.sectionValue} numberOfLines={2}>
          {value}
        </Text>
      ) : null}
      {onToggle ? (
        <Glyph
          name={showing ? 'chevron-up' : 'chevron-down'}
          color={colors.onSurfaceVariant}
          size={22}
        />
      ) : null}
    </>
  );
  return (
    <View testID={testID}>
      {onToggle ? (
        <Pressable
          style={styles.sectionHead}
          onPress={onToggle}
          accessibilityLabel={value ? `${title}, ${value}` : title}
          accessibilityState={{ expanded: showing }}
        >
          {head}
        </Pressable>
      ) : (
        <View style={styles.sectionHead}>{head}</View>
      )}
      {open === false ? null : children}
    </View>
  );
}

/** The tinted box a section's rows sit in, with a hairline between them. */
export function CardGroup({ children, testID }: { children: ReactNode; testID?: string }) {
  const colors = useCardColors();
  return (
    <View style={[styles.group, { backgroundColor: colors.container }]} testID={testID}>
      {Children.toArray(children).map((row, index) => (
        <View key={index} style={index > 0 && styles.groupDivider}>
          {row}
        </View>
      ))}
    </View>
  );
}

/** Icon, label and value on one line; a link when it can be pressed. */
export function CardRow({
  glyph,
  label,
  value,
  onPress,
}: {
  glyph: LucideGlyphId;
  label: string;
  value: string;
  onPress?: () => void;
}) {
  const colors = useCardColors();
  const content = (
    <>
      <Glyph name={glyph} color={colors.onSurfaceVariant} />
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, onPress && styles.rowLink]}>{value}</Text>
    </>
  );
  return onPress ? (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={`${label}, ${value}`}
    >
      {content}
    </Pressable>
  ) : (
    <View style={styles.row}>{content}</View>
  );
}

/** Material 3 assist chip: an outline at rest, tonal while what it opened is showing. */
export function CardChip({
  glyph,
  text,
  label,
  expanded,
  onPress,
  testID,
}: {
  glyph: LucideGlyphId;
  text: string;
  label: string;
  expanded?: boolean;
  onPress: () => void;
  testID: string;
}) {
  const colors = useCardColors();
  return (
    <Pressable
      style={({ pressed }) => [
        styles.chip,
        expanded && { backgroundColor: colors.tonal, borderColor: colors.tonal },
        pressed && styles.pressed,
      ]}
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      testID={testID}
    >
      <Glyph name={glyph} size={18} color={expanded ? colors.onTonal : colors.onSurfaceVariant} />
      <Text style={styles.chipText}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  action: {
    width: ACTION_SIZE,
    height: ACTION_SIZE,
    borderRadius: ACTION_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHead: {
    minHeight: SECTION_HEAD,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sectionTitle: { flex: 1, color: theme.text, fontSize: 17, fontWeight: '600' },
  sectionValue: { flexShrink: 1, color: theme.text, fontSize: 14, textAlign: 'right' },
  group: { borderRadius: 16, paddingHorizontal: 14, marginBottom: 8 },
  groupDivider: { borderTopWidth: 1, borderTopColor: theme.outlineVariant },
  row: {
    minHeight: 48,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowLabel: { color: theme.text, fontSize: 15 },
  rowValue: {
    flex: 1,
    color: theme.text,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'right',
  },
  rowLink: { color: theme.accent },
  chip: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 9,
    paddingRight: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
  },
  chipText: { color: theme.text, fontSize: 14, fontWeight: '500' },
  pressed: { opacity: 0.65 },
});
