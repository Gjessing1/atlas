import { tr } from '@atlas/core';
import { folderPath, type FlatFolder } from '@atlas/app-hooks';
import { useState, type ReactNode } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';

import { CheckIcon, ChevronRightIcon } from './icons';
import { FolderPlusIcon } from './modeIcons';
import { FolderGlyph } from './PlaceIcon';
import { Pressable } from './Pressable';
import { theme } from './theme';

/** Deeper folders stop indenting here, so a name always keeps most of the row. */
const MAX_INDENT_DEPTH = 5;

/**
 * The folder tree as a choice of one: a full-width row per folder, never a chip
 * sized to its text. Android can draw a name wider than React Native measured it
 * (bold text in the system's accessibility settings does it), and a chip then
 * wrapped the name onto a second line it had no height for: only the folder
 * glyph showed.
 */
export function FolderList({
  folders,
  value,
  onChange,
  newFolder,
  testID,
}: {
  folders: readonly FlatFolder[];
  /** Folder id, or null for no folder. */
  value: string | null;
  onChange: (id: string | null) => void;
  /** Offers "New folder"; the caller asks for its name while `selected`. */
  newFolder?: { selected: boolean; onSelect: () => void };
  /** The rows' prefix: `<testID>-none`, `<testID>-<folder id>`, `<testID>-new`. */
  testID: string;
}) {
  const creating = newFolder?.selected ?? false;
  const row = (
    key: string,
    label: string,
    spoken: string,
    selected: boolean,
    onPress: () => void,
    icon: ReactNode,
    depth = 0,
  ) => (
    <Pressable
      key={key}
      style={[
        styles.row,
        { paddingLeft: 12 + 20 * Math.min(depth, MAX_INDENT_DEPTH) },
        selected && styles.rowSelected,
      ]}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={spoken}
      testID={`${testID}-${key}`}
    >
      {icon}
      <Text style={styles.name} numberOfLines={2}>
        {label}
      </Text>
      {selected ? <CheckIcon color={theme.accent} /> : null}
    </Pressable>
  );
  return (
    <View accessibilityRole="radiogroup">
      {row(
        'none',
        tr('No folder'),
        tr('No folder'),
        !creating && folderPath(folders, value) === null,
        () => onChange(null),
        <View style={styles.noIcon} />,
      )}
      {folders.map(({ folder, depth }) =>
        row(
          folder.id,
          folder.name,
          folderPath(folders, folder.id) ?? folder.name,
          !creating && folder.id === value,
          () => onChange(folder.id),
          <FolderGlyph icon={folder.icon} size={20} />,
          depth,
        ),
      )}
      {newFolder
        ? row(
            'new',
            tr('New folder'),
            tr('New folder'),
            creating,
            newFolder.onSelect,
            <FolderPlusIcon color={theme.icon} size={20} />,
          )
        : null}
    </View>
  );
}

/**
 * Which folder something belongs in: the current one's path, which opens the
 * tree in place. For a form with room for it (the import form, the planner's
 * Save track); the item editor gives the tree a page of its own.
 */
export function FolderPicker({ onChange, newFolder, ...list }: Parameters<typeof FolderList>[0]) {
  const [open, setOpen] = useState(false);
  const { folders, value, testID } = list;
  const current = newFolder?.selected
    ? tr('New folder')
    : (folderPath(folders, value) ?? tr('No folder'));
  const chosen = folders.find(({ folder }) => folder.id === value)?.folder;
  return (
    <View style={styles.picker}>
      <Pressable
        style={styles.current}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(!open);
        }}
        accessibilityLabel={tr('Folder: {current}', { current })}
        accessibilityState={{ expanded: open }}
        testID={`${testID}-toggle`}
      >
        <FolderGlyph icon={newFolder?.selected ? null : (chosen?.icon ?? null)} size={20} />
        <Text style={styles.name} numberOfLines={2}>
          {current}
        </Text>
        <View style={open ? styles.chevronOpen : styles.chevron}>
          <ChevronRightIcon />
        </View>
      </Pressable>
      {open ? (
        <View style={styles.list}>
          <FolderList
            {...list}
            onChange={(id) => {
              setOpen(false);
              onChange(id);
            }}
            newFolder={
              newFolder && {
                selected: newFolder.selected,
                onSelect: () => {
                  setOpen(false);
                  newFolder.onSelect();
                },
              }
            }
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { borderWidth: 1, borderColor: theme.border, borderRadius: 10, overflow: 'hidden' },
  current: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  list: { borderTopWidth: 1, borderTopColor: theme.border },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingRight: 12,
    paddingVertical: 8,
  },
  rowSelected: { backgroundColor: theme.surfaceActive },
  name: { flex: 1, fontSize: 15, color: theme.text },
  noIcon: { width: 20 },
  chevron: { transform: [{ rotate: '90deg' }] },
  chevronOpen: { transform: [{ rotate: '-90deg' }] },
});
