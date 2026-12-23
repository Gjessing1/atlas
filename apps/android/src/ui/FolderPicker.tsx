import { useState, type ReactNode } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';

import { folderPath, type FlatFolder } from './folders';
import { CheckIcon, ChevronRightIcon } from './icons';
import { FolderIcon, FolderPlusIcon } from './modeIcons';
import { Pressable } from './Pressable';
import { theme } from './theme';

/** Deeper folders stop indenting here, so a name always keeps most of the row. */
const MAX_INDENT_DEPTH = 5;

/**
 * Which folder something belongs in: the current one's path, which opens the
 * folder tree in place. The only folder picker — the editor, the import form and
 * the planner's Save track all use it.
 *
 * One folder per full-width row, never a chip sized to its text. Android can
 * draw a name wider than React Native measured it (bold text in the system's
 * accessibility settings does it), and a chip then wrapped the name onto a
 * second line it had no height for: only the folder glyph showed.
 */
export function FolderPicker({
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
  /** Also the rows' prefix: `<testID>-none`, `<testID>-<folder id>`, `<testID>-new`. */
  testID: string;
}) {
  const [open, setOpen] = useState(false);
  const creating = newFolder?.selected ?? false;
  const path = folderPath(folders, value);
  const current = creating ? 'New folder' : (path ?? 'No folder');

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
      onPress={() => {
        onPress();
        setOpen(false);
      }}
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
    <View style={styles.picker}>
      <Pressable
        style={styles.current}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(!open);
        }}
        accessibilityLabel={`Folder: ${current}`}
        accessibilityState={{ expanded: open }}
        testID={`${testID}-toggle`}
      >
        <FolderIcon color={theme.icon} size={20} />
        <Text style={styles.name} numberOfLines={2}>
          {current}
        </Text>
        <View style={open ? styles.chevronOpen : styles.chevron}>
          <ChevronRightIcon />
        </View>
      </Pressable>
      {open ? (
        <View style={styles.list} accessibilityRole="radiogroup">
          {row(
            'none',
            'No folder',
            'No folder',
            !creating && path === null,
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
              <FolderIcon color={theme.icon} size={20} />,
              depth,
            ),
          )}
          {newFolder
            ? row(
                'new',
                'New folder',
                'New folder',
                creating,
                newFolder.onSelect,
                <FolderPlusIcon color={theme.icon} size={20} />,
              )
            : null}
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
