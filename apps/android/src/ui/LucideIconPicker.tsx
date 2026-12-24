import {
  lucideIconSections,
  RECENT_ICONS,
  type LucideIcon as LucideIconData,
  type LucideIconId,
  tr,
} from '@atlas/core';
import { useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';

import { LucideIcon } from './LucideIcon';
import { Pressable } from './Pressable';
import { theme } from './theme';

const COLUMNS = RECENT_ICONS / 2;

type Row = { key: string; title: string } | { key: string; icons: readonly LucideIconData[] };

/** The sections as list rows, so only what is on screen is drawn. */
function toRows(query: string, recent: readonly LucideIconId[]): Row[] {
  return lucideIconSections(query, recent).flatMap(({ title, icons }) => {
    const rows: Row[] = title ? [{ key: title, title }] : [];
    for (let i = 0; i < icons.length; i += COLUMNS)
      rows.push({ key: `${title}/${icons[i]!.id}`, icons: icons.slice(i, i + COLUMNS) });
    return rows;
  });
}

/**
 * Choose an icon: a search field over the icons by category, led by the ones
 * already in use. It knows nothing about what the icon is for, so any editor can
 * show it. Fills its parent, which owns the surrounding sheet, title and way back.
 */
export function LucideIconPicker({
  value,
  recent,
  onPick,
  testID = 'icon-picker',
}: {
  value: LucideIconId | null;
  /** From `recentLucideIcons`. */
  recent: readonly LucideIconId[];
  onPick: (icon: LucideIconId) => void;
  testID?: string;
}) {
  const [query, setQuery] = useState('');
  const rows = useMemo(() => toRows(query, recent), [query, recent]);
  return (
    <>
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder={tr('Search icons')}
        accessibilityLabel={tr('Search icons')}
        autoCorrect={false}
        disableFullscreenUI
        testID={`${testID}-search`}
      />
      <FlatList
        style={styles.list}
        data={rows}
        keyExtractor={({ key }) => key}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={14}
        testID={testID}
        ListEmptyComponent={<Text style={styles.empty}>{tr('No icon matches.')}</Text>}
        renderItem={({ item }) =>
          'title' in item ? (
            <Text style={styles.title} accessibilityRole="header">
              {item.title}
            </Text>
          ) : (
            <View style={styles.row}>
              {item.icons.map(({ id, label }) => {
                const on = id === value;
                return (
                  <Pressable
                    key={id}
                    style={[styles.icon, on && styles.iconOn]}
                    onPress={() => onPick(id)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={label}
                    testID={`${testID}-${id}`}
                  >
                    <LucideIcon id={id} color={on ? theme.accent : theme.icon} />
                  </Pressable>
                );
              })}
            </View>
          )
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
    borderRadius: 24,
    paddingHorizontal: 18,
    fontSize: 15,
    color: theme.text,
    marginBottom: 8,
  },
  list: { flex: 1 },
  title: { fontSize: 13, color: theme.textMuted, opacity: 0.7, marginTop: 12, marginBottom: 2 },
  row: { flexDirection: 'row' },
  icon: {
    width: `${100 / COLUMNS}%`,
    height: 52,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconOn: { backgroundColor: theme.accentFaint },
  empty: { fontSize: 14, color: theme.textMuted, paddingVertical: 16 },
});
