import {
  libraryEditableTags,
  mergeLibraryTags,
  includesTag,
  parseTagList,
  toggleTag,
} from '@atlas/app-hooks';
import { PLACE_COLORS, PLACE_ICONS } from '@atlas/core';
import { useState, type ReactNode } from 'react';
import { Alert, Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import { FolderPicker } from './FolderPicker';
import type { FlatFolder } from './folders';
import { Pressable } from './Pressable';

import { theme } from './theme';

/** The fields the editor can change — a superset of `PlacePatch` and `TrackPatch`. */
export interface ItemPatch {
  name?: string;
  address?: string;
  icon?: string;
  color?: string;
  collectionId?: string | null;
  notes?: string;
  tags?: string[];
}

/**
 * Ask before a delete. The undo banner catches mistakes afterwards, but these
 * buttons sit in dense rows where a mis-tap is easy — cheaper to ask first.
 */
export function confirmDelete(title: string, message: string, onConfirm: () => void): void {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: onConfirm },
  ]);
}

/**
 * The inline detail editor for one saved item — the counterpart of web's
 * `sidebar/ItemEditor`. Places and tracks share it: a track has no address and
 * no icon/colour (nothing draws them), everything else — name, folder, notes,
 * tags, delete — is the same record shape and the same editing.
 *
 * The one deliberate difference from web is *when* a change lands. Web
 * auto-saves each field on blur; here everything lands together on Save. On a
 * phone the keyboard covers the row being edited, so "blur" is whatever the
 * next tap happens to be — an explicit Save is the only commit the user can
 * see. Cancel is the sheet's own close.
 */
export function ItemEditor({
  id,
  noun,
  testPrefix,
  name,
  address,
  style,
  collectionId,
  notes,
  tags,
  folders,
  tagSuggestions = [],
  actions,
  onSave,
  onDelete,
  onClose,
  inset = false,
}: {
  /** Record id — only used to key the testIDs to a row. */
  id: string;
  /** What this is, in the user's words — fills the placeholders and Delete. */
  noun: 'place' | 'track';
  /** Prefix for testIDs, e.g. `favorite` or `track`. */
  testPrefix: string;
  name: string;
  /** Present for places; tracks have no address field. */
  address?: string;
  /** Present for places: the current icon/colour, enabling the style picker. */
  style?: { icon: string; color: string };
  collectionId: string | null;
  notes: string;
  tags: string[];
  folders: FlatFolder[];
  /**
   * Every tag already in use across saved places and tracks, offered as pills
   * so filing into a group is a tap instead of retyping its exact spelling.
   */
  tagSuggestions?: readonly string[];
  /** Extra actions rendered beside Delete (e.g. a track's GPX/KML export). */
  actions?: ReactNode;
  onSave: (patch: ItemPatch) => void;
  onDelete: () => void;
  onClose: () => void;
  inset?: boolean;
}) {
  const [nameValue, setNameValue] = useState(name);
  const [addressValue, setAddressValue] = useState(address ?? '');
  const [icon, setIcon] = useState(style?.icon ?? '');
  const [color, setColor] = useState(style?.color ?? '');
  const [folderId, setFolderId] = useState(collectionId);
  const [notesValue, setNotesValue] = useState(notes);
  const [tagsValue, setTagsValue] = useState(libraryEditableTags(tags).join(', '));
  const Noun = noun[0]!.toUpperCase() + noun.slice(1);
  const typedTags = parseTagList(tagsValue);

  const save = () => {
    const trimmedName = nameValue.trim();
    if (!trimmedName) return;
    Keyboard.dismiss();
    onSave({
      name: trimmedName,
      // Only places carry these; sending them for a track would put keys the
      // track patch has no column for through storage.
      ...(address !== undefined ? { address: addressValue.trim() } : {}),
      ...(style ? { icon, color } : {}),
      collectionId: folderId,
      notes: notesValue,
      tags: mergeLibraryTags(tags, typedTags),
    });
    onClose();
  };

  return (
    <View style={[styles.picker, inset && styles.pickerInset]}>
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>Name</Text>
        <TextInput
          style={styles.nameInput}
          value={nameValue}
          onChangeText={setNameValue}
          placeholder={`${Noun} name`}
          returnKeyType="done"
          accessibilityLabel="Name"
          testID={`${testPrefix}-name-${id}`}
        />
      </View>
      {address !== undefined ? (
        <View style={styles.field}>
          <Text style={styles.fieldLabel}>Address</Text>
          <TextInput
            style={styles.nameInput}
            value={addressValue}
            onChangeText={setAddressValue}
            placeholder="Street, postcode, city"
            returnKeyType="done"
            accessibilityLabel="Address"
            testID={`${testPrefix}-address-${id}`}
          />
        </View>
      ) : null}
      {style ? (
        <>
          <Text style={styles.fieldLabel}>Icon</Text>
          <View style={styles.choiceRow}>
            {PLACE_ICONS.map((candidate) => (
              <Pressable
                key={candidate}
                style={[styles.iconChoice, candidate === icon && styles.choiceSelected]}
                onPress={() => setIcon(candidate)}
                testID={`${testPrefix}-icon-${id}-${candidate}`}
              >
                <Text style={styles.iconChoiceText}>{candidate}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.fieldLabel}>Colour</Text>
          <View style={styles.choiceRow}>
            {PLACE_COLORS.map((candidate) => (
              <Pressable
                key={candidate}
                style={[
                  styles.colorChoice,
                  { backgroundColor: candidate },
                  candidate === color && styles.colorChoiceSelected,
                ]}
                onPress={() => setColor(candidate)}
                accessibilityRole="radio"
                accessibilityLabel={`Colour ${candidate}`}
                accessibilityState={{ checked: candidate === color }}
                testID={`${testPrefix}-color-${id}-${candidate}`}
              />
            ))}
          </View>
        </>
      ) : null}
      <Text style={styles.fieldLabel}>Folder</Text>
      <FolderPicker
        folders={folders}
        value={folderId}
        onChange={setFolderId}
        testID={`${testPrefix}-folder-${id}`}
      />
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>Notes</Text>
        <TextInput
          style={[styles.nameInput, styles.notesInput]}
          value={notesValue}
          onChangeText={setNotesValue}
          placeholder={`Add details about this ${noun}`}
          multiline
          accessibilityLabel="Notes"
          testID={`${testPrefix}-notes-${id}`}
        />
      </View>
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>Tags</Text>
        <TextInput
          style={styles.nameInput}
          value={tagsValue}
          onChangeText={setTagsValue}
          placeholder="hike, family, todo"
          returnKeyType="done"
          accessibilityLabel="Tags"
          testID={`${testPrefix}-tags-${id}`}
        />
      </View>
      {tagSuggestions.length > 0 ? (
        <View style={styles.choiceRow}>
          {tagSuggestions.map((tag) => {
            const on = includesTag(typedTags, tag);
            return (
              <Pressable
                key={tag}
                style={[styles.tagChip, on && styles.tagChipSelected]}
                onPress={() => setTagsValue(toggleTag(typedTags, tag).join(', '))}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                testID={`${testPrefix}-tag-${id}-${tag}`}
              >
                <Text style={styles.tagChipText}>{tag}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View style={styles.editorActions}>
        <Pressable
          style={[styles.button, !nameValue.trim() && styles.buttonDisabled]}
          disabled={!nameValue.trim()}
          onPress={save}
          testID={`${testPrefix}-save-${id}`}
        >
          <Text style={styles.buttonText}>Save</Text>
        </Pressable>
        {actions}
        <Pressable
          style={[styles.button, styles.buttonDanger]}
          onPress={() => {
            Keyboard.dismiss();
            confirmDelete(`Delete “${name}”?`, 'You can undo this right after.', () => {
              onClose();
              onDelete();
            });
          }}
          testID={`${testPrefix}-delete-${id}`}
        >
          <Text style={styles.buttonText}>Delete {noun}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { paddingBottom: 10, gap: 8 },
  pickerInset: { paddingLeft: 42 },
  field: { gap: 5 },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: theme.textMuted },
  nameInput: {
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
    color: theme.text,
  },
  notesInput: { minHeight: 60, textAlignVertical: 'top' },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  iconChoice: {
    width: 44,
    height: 44,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.surfaceMuted,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  iconChoiceText: { fontSize: 18 },
  colorChoice: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  colorChoiceSelected: { borderColor: theme.text },
  choiceSelected: { borderColor: theme.accent },
  tagChip: {
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: theme.surfaceMuted,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  tagChipSelected: { borderColor: theme.accent, backgroundColor: theme.surfaceActive },
  tagChipText: { fontSize: 13, color: theme.text, fontWeight: '600' },
  editorActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: {
    backgroundColor: theme.accent,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: theme.onAccent, fontWeight: '600' },
  buttonDanger: { backgroundColor: theme.danger, alignSelf: 'flex-start' },
});
