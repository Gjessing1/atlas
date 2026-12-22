import { searchLucideIcons, type LucideIconId } from '@atlas/core';
import { useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput } from 'react-native';

import { LucideIcon } from './LucideIcon';
import { Pressable } from './Pressable';
import { theme } from './theme';

const COLUMNS = 6;

/**
 * Choose an icon: a search field over a grid. It knows nothing about what the
 * icon is for, so any editor can show it. Fills its parent, which owns the
 * surrounding sheet, title and way back.
 */
export function LucideIconPicker({
  value,
  onPick,
  testID = 'icon-picker',
}: {
  value: LucideIconId | null;
  onPick: (icon: LucideIconId) => void;
  testID?: string;
}) {
  const [query, setQuery] = useState('');
  const icons = useMemo(() => [...searchLucideIcons(query)], [query]);
  return (
    <>
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="Search icons"
        accessibilityLabel="Search icons"
        autoCorrect={false}
        disableFullscreenUI
        testID={`${testID}-search`}
      />
      <FlatList
        style={styles.list}
        data={icons}
        numColumns={COLUMNS}
        keyExtractor={({ id }) => id}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={60}
        testID={testID}
        ListEmptyComponent={<Text style={styles.empty}>No icon matches.</Text>}
        renderItem={({ item: { id, label } }) => {
          const on = id === value;
          return (
            <Pressable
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
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 15,
    color: theme.text,
    marginBottom: 8,
  },
  list: { flex: 1 },
  icon: {
    width: `${100 / COLUMNS}%`,
    height: 52,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconOn: { backgroundColor: theme.accentFaint },
  empty: { fontSize: 14, color: theme.textMuted, paddingVertical: 16 },
});
