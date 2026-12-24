import {
  includesTag,
  libraryEditableTags,
  libraryPlaceName,
  libraryTrackLine,
  mergeLibraryTags,
  searchTagOptions,
  tagLabeller,
  tagOptions,
  toggleTag,
  withAssignedTags,
  type TagOption,
  flattenFolders,
  folderPath,
} from '@atlas/app-hooks';
import {
  fmtCoords,
  isLucideIconId,
  placeColorChoices,
  placeColorName,
  recentLucideIcons,
  storedIconLabel,
  tr,
} from '@atlas/core';
import type { CollectionRecord, PlaceRecord, TrackRecord } from '@atlas/storage';
import { useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { BottomSheet, type BottomSheetHandle } from './BottomSheet';
import { Button, ListRow, RemovableChip } from './controls';
import { FolderList } from './FolderPicker';
import { CheckIcon } from './icons';
import { Glyph } from './LucideIcon';
import { LucideIconPicker } from './LucideIconPicker';
import { useCardColors } from './PlaceCardParts';
import { FolderGlyph, PlaceIcon } from './PlaceIcon';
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

/** What the editor is open on. */
export type EditableItem =
  { kind: 'place'; record: PlaceRecord } | { kind: 'track'; record: TrackRecord };

/**
 * Ask before a delete. The undo banner catches mistakes afterwards, but these
 * buttons sit in dense rows where a mis-tap is easy — cheaper to ask first.
 */
export function confirmDelete(title: string, message: string, onConfirm: () => void): void {
  Alert.alert(title, message, [
    { text: tr('Cancel'), style: 'cancel' },
    { text: tr('Delete'), style: 'destructive', onPress: onConfirm },
  ]);
}

type Page = 'summary' | 'icon' | 'folder' | 'tags' | 'address' | 'notes';

const PAGE_TITLES: Record<Exclude<Page, 'summary'>, string> = {
  icon: tr('Choose an icon'),
  folder: tr('Choose a folder'),
  tags: tr('Tags'),
  address: tr('Address'),
  notes: tr('Notes'),
};

/**
 * The editor for one saved item, on a sheet of its own: from the place card, and
 * over Collections from a row's menu. It shows what the item is set to, and each
 * row opens the choices on a page inside the sheet. Every option used to be on
 * screen at once, so changing a name meant scrolling past forty-eight icons.
 * Places and tracks share it: a track has no address and no icon or colour,
 * since nothing draws them.
 *
 * The one deliberate difference from web's `sidebar/ItemEditor` is *when* a
 * change lands. Web saves each field as it changes; here everything lands
 * together on Save, which stays at the sheet's foot. On a phone the keyboard
 * covers the row being edited, so "blur" is whatever the next tap happens to be:
 * an explicit Save is the only commit the user can see. Closing the sheet
 * cancels.
 *
 * Mount it with the item's id as `key`: the draft is read once.
 */
export function ItemEditSheet({
  item,
  places,
  tracks,
  collections,
  onSave,
  onDelete,
  onClose,
  bottomInset = 0,
}: {
  item: EditableItem;
  /** Everything saved: the tags and icons already in use come from all of it. */
  places: readonly PlaceRecord[];
  tracks: readonly TrackRecord[];
  collections: CollectionRecord[];
  onSave: (patch: ItemPatch) => void;
  onDelete: () => void;
  onClose: () => void;
  bottomInset?: number;
}) {
  const { kind, record } = item;
  const place = item.kind === 'place' ? item.record : null;
  // The testIDs each kind's rows have always been keyed by.
  const testID = (part: string) => `${place ? 'favorite' : 'track'}-${part}-${record.id}`;
  const colors = useCardColors();

  const [page, setPage] = useState<Page>('summary');
  const [name, setName] = useState(record.name);
  const [address, setAddress] = useState(place?.address ?? '');
  const [icon, setIcon] = useState(place?.icon ?? '');
  const [color, setColor] = useState(place?.color ?? '');
  const [folderId, setFolderId] = useState(record.collectionId);
  const [notes, setNotes] = useState(record.notes);
  const [tags, setTags] = useState(() => libraryEditableTags(record.tags));
  const nameField = useRef<TextInput>(null);
  const sheet = useRef<BottomSheetHandle>(null);

  const folders = useMemo(() => flattenFolders(collections), [collections]);
  const records = useMemo(() => [...places, ...tracks], [places, tracks]);
  const labelOf = useMemo(() => tagLabeller(records), [records]);
  const options = useMemo(() => tagOptions(records), [records]);
  const recentIcons = useMemo(
    () => recentLucideIcons([...places, ...collections]),
    [places, collections],
  );

  const show = (next: Page) => {
    Keyboard.dismiss();
    setPage(next);
  };
  const save = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    Keyboard.dismiss();
    onSave({
      name: trimmedName,
      // Only places carry these; sending them for a track would put keys the
      // track patch has no column for through storage.
      ...(place ? { address: address.trim(), icon, color } : {}),
      collectionId: folderId,
      notes,
      tags: mergeLibraryTags(record.tags, tags),
    });
    onClose();
  };
  const askDelete = () => {
    Keyboard.dismiss();
    const title = place ? libraryPlaceName(place) : record.name;
    confirmDelete(tr('Delete “{title}”?', { title }), tr('You can undo this right after.'), () => {
      onClose();
      onDelete();
    });
  };

  const muted = { color: colors.onSurfaceVariant };
  const rowGlyph = (glyph: 'shapes' | 'tags' | 'map-pin' | 'notebook-pen') => (
    <Glyph name={glyph} size={24} color={colors.onSurfaceVariant} />
  );
  const divider = <View style={styles.divider} />;

  const summary = () => (
    <>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          {tr('Edit {kind}', { kind: kind === 'place' ? tr('place') : tr('track') })}
        </Text>
        <Pressable
          style={styles.close}
          onPress={onClose}
          accessibilityLabel={tr('Close without saving')}
          testID="item-edit-close"
        >
          <Glyph name="x" size={24} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>
      <ScrollView style={styles.body} keyboardShouldPersistTaps="handled" testID="item-edit-scroll">
        <View style={styles.identity}>
          {place ? (
            <Pressable
              style={[styles.tile, { backgroundColor: tint(color) }]}
              onPress={() => show('icon')}
              accessibilityLabel={tr('Change icon')}
            >
              <PlaceIcon icon={icon} color={color} size={30} />
            </Pressable>
          ) : null}
          <View style={styles.names}>
            <Text style={[styles.caption, muted]}>
              {place ? tr('Place name') : tr('Track name')}
            </Text>
            <View style={styles.nameRow}>
              <TextInput
                ref={nameField}
                style={styles.name}
                value={name}
                onChangeText={setName}
                placeholder={place ? tr('Name this place') : tr('Name this track')}
                placeholderTextColor={colors.onSurfaceVariant}
                returnKeyType="done"
                selectTextOnFocus={false}
                disableFullscreenUI
                accessibilityLabel={tr('Name')}
                testID={testID('name')}
              />
              <Pressable
                style={styles.pencil}
                onPress={() => nameField.current?.focus()}
                accessibilityLabel={tr('Edit name')}
              >
                <Glyph name="pencil" color={colors.onSurfaceVariant} />
              </Pressable>
            </View>
            <Text style={[styles.caption, muted]} numberOfLines={1}>
              {item.kind === 'place' ? fmtCoords(item.record) : libraryTrackLine(item.record)}
            </Text>
          </View>
        </View>
        {place ? (
          <>
            {divider}
            <Text style={[styles.section, muted]} accessibilityRole="header">
              {tr('Appearance')}
            </Text>
            <ListRow
              icon={rowGlyph('shapes')}
              title={tr('Icon')}
              accessibilityLabel={tr('Icon: {storedIconLabel}', {
                storedIconLabel: storedIconLabel(icon),
              })}
              trailing={
                <View style={styles.trailing}>
                  <PlaceIcon icon={icon} color={colors.onSurfaceVariant} size={24} />
                  <Glyph name="chevron-right" color={colors.onSurfaceVariant} />
                </View>
              }
              onPress={() => show('icon')}
              testID={testID('icon')}
            />
            <View style={styles.colourRow}>
              <Glyph name="palette" size={24} color={colors.onSurfaceVariant} />
              <Text style={styles.colourTitle}>{tr('Colour')}</Text>
              <View style={styles.swatches} accessibilityRole="radiogroup">
                {placeColorChoices(place.color).map((choice) => {
                  const on = choice.toLowerCase() === color.toLowerCase();
                  return (
                    <Pressable
                      key={choice}
                      style={styles.swatchTarget}
                      onPress={() => setColor(choice)}
                      accessibilityRole="radio"
                      accessibilityLabel={placeColorName(choice)}
                      accessibilityState={{ checked: on }}
                      testID={`${testID('color')}-${choice}`}
                    >
                      <View style={[styles.swatch, { backgroundColor: choice }]}>
                        {on ? <Glyph name="check" size={18} color={theme.onAccent} /> : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </>
        ) : null}
        {divider}
        <Text style={[styles.section, muted]} accessibilityRole="header">
          {tr('Organisation')}
        </Text>
        <ListRow
          icon={
            <FolderGlyph
              icon={folders.find(({ folder }) => folder.id === folderId)?.folder.icon ?? null}
              color={colors.onSurfaceVariant}
              size={24}
            />
          }
          title={tr('Collections')}
          value={folderPath(folders, folderId) ?? tr('No folder')}
          stacked
          onPress={() => show('folder')}
          testID={testID('folder')}
        />
        <ListRow
          icon={rowGlyph('tags')}
          title={tr('Tags')}
          accessibilityLabel={tr('Add tags')}
          trailing={<Glyph name="plus" color={colors.onSurfaceVariant} />}
          onPress={() => show('tags')}
          testID={testID('tags')}
        />
        {tags.length > 0 ? (
          <View style={styles.chips}>
            {tags.map((tag) => (
              <RemovableChip
                key={tag}
                label={labelOf(tag)}
                onRemove={() => setTags(tags.filter((other) => other !== tag))}
                testID={`${testID('tag')}-${tag}`}
              />
            ))}
          </View>
        ) : null}
        {divider}
        {place ? (
          <ListRow
            icon={rowGlyph('map-pin')}
            title={tr('Address')}
            value={address.trim() || tr('Add address')}
            onPress={() => show('address')}
            testID={testID('address')}
          />
        ) : null}
        <ListRow
          icon={rowGlyph('notebook-pen')}
          title={tr('Notes')}
          value={notes.trim().split('\n')[0] || tr('Add notes')}
          onPress={() => show('notes')}
          testID={testID('notes')}
        />
        {divider}
        <Button
          kind="dangerText"
          style={styles.delete}
          icon={<Glyph name="trash" color={theme.danger} />}
          onPress={askDelete}
          testID={testID('delete')}
        >
          {tr('Delete {kind}', { kind: kind === 'place' ? tr('place') : tr('track') })}
        </Button>
      </ScrollView>
      <Button style={styles.footer} disabled={!name.trim()} onPress={save} testID={testID('save')}>
        {tr('Save changes')}
      </Button>
    </>
  );

  const textPage = (
    label: string,
    value: string,
    onChange: (text: string) => void,
    placeholder: string,
    id: string,
    multiline: boolean,
  ) => (
    <View style={styles.body}>
      <TextInput
        style={[styles.field, multiline && styles.fieldTall]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.onSurfaceVariant}
        autoFocus
        multiline={multiline}
        returnKeyType={multiline ? undefined : 'done'}
        onSubmitEditing={multiline ? undefined : () => show('summary')}
        disableFullscreenUI
        accessibilityLabel={label}
        testID={id}
      />
    </View>
  );

  return (
    <BottomSheet
      ref={sheet}
      visible
      // Back, the backdrop and a swipe leave a page before they leave the editor. After a
      // swipe the sheet is down at its lowest, so the summary asks for its height back.
      onClose={() => {
        if (page === 'summary') return onClose();
        show('summary');
        sheet.current?.snapTo('full');
      }}
      initialSnap="full"
      bottomInset={bottomInset}
      testID="item-edit-sheet"
    >
      {page === 'summary' ? (
        summary()
      ) : (
        <>
          <View style={styles.header}>
            <Pressable
              style={styles.back}
              onPress={() => show('summary')}
              accessibilityLabel={tr('Back to the {kind}', {
                kind: kind === 'place' ? tr('place') : tr('track'),
              })}
              testID="item-edit-back"
            >
              <Glyph name="chevron-left" size={24} color={colors.onSurfaceVariant} />
            </Pressable>
            <Text style={styles.title} accessibilityRole="header">
              {PAGE_TITLES[page]}
            </Text>
          </View>
          {page === 'icon' ? (
            <LucideIconPicker
              value={isLucideIconId(icon) ? icon : null}
              recent={recentIcons}
              onPick={(next) => {
                setIcon(next);
                show('summary');
              }}
            />
          ) : page === 'folder' ? (
            <ScrollView style={styles.body} testID="item-edit-scroll">
              <FolderList
                folders={folders}
                value={folderId}
                onChange={(next) => {
                  setFolderId(next);
                  show('summary');
                }}
                testID={testID('folder')}
              />
            </ScrollView>
          ) : page === 'tags' ? (
            <TagPicker
              options={withAssignedTags(options, tags, labelOf)}
              value={tags}
              onChange={setTags}
            />
          ) : page === 'address' ? (
            textPage(
              tr('Address'),
              address,
              setAddress,
              tr('Street, postcode, city'),
              testID('address-field'),
              false,
            )
          ) : (
            textPage(
              tr('Notes'),
              notes,
              setNotes,
              tr('Add details about this {kind}', {
                kind: kind === 'place' ? tr('place') : tr('track'),
              }),
              testID('notes-field'),
              true,
            )
          )}
          {/* Icon and folder are one choice, and picking it returns; these take more. */}
          {page === 'icon' || page === 'folder' ? null : (
            <Button
              kind="tonal"
              style={styles.footer}
              onPress={() => show('summary')}
              testID="item-edit-done"
            >
              {tr('Done')}
            </Button>
          )}
        </>
      )}
    </BottomSheet>
  );
}

/** The tags already in use, to tick, over a search field that can also make a new one. */
function TagPicker({
  options,
  value,
  onChange,
}: {
  options: readonly TagOption[];
  value: readonly string[];
  onChange: (tags: string[]) => void;
}) {
  const colors = useCardColors();
  const [query, setQuery] = useState('');
  const { matches, create, named } = searchTagOptions(options, query);
  const add = (tags: readonly string[]) => {
    onChange([...value, ...tags.filter((tag) => !includesTag(value, tag))]);
    setQuery('');
  };
  return (
    <>
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder={tr('Search or create a tag')}
        placeholderTextColor={colors.onSurfaceVariant}
        autoCapitalize="none"
        returnKeyType="done"
        onSubmitEditing={() => add(named)}
        disableFullscreenUI
        accessibilityLabel={tr('Search or create a tag')}
        testID="tag-search"
      />
      <FlatList
        style={styles.body}
        data={matches}
        keyExtractor={({ tag }) => tag}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          create.length > 0 ? (
            <Pressable style={styles.tagRow} onPress={() => add(create)} testID="tag-create">
              <Glyph name="plus" color={theme.accent} />
              <Text style={[styles.tagName, styles.tagCreate]}>
                {tr('Create ')}
                {create.map((tag) => `“${tag}”`).join(', ')}
              </Text>
            </Pressable>
          ) : null
        }
        ListEmptyComponent={
          create.length > 0 ? null : (
            <Text style={[styles.empty, { color: colors.onSurfaceVariant }]}>
              {tr('No tags yet. Type one to create it.')}
            </Text>
          )
        }
        renderItem={({ item: { tag, label } }) => {
          const on = includesTag(value, tag);
          return (
            <Pressable
              style={styles.tagRow}
              onPress={() => onChange(toggleTag(value, tag))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              testID={`tag-option-${tag}`}
            >
              <Text style={styles.tagName}>{label}</Text>
              {on ? <CheckIcon color={theme.accent} /> : null}
            </Pressable>
          );
        }}
      />
    </>
  );
}

/** The place's colour thinned out behind its icon; any other spelling than #rrggbb stays plain. */
const tint = (color: string) => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}2e` : theme.accentFaint);

const styles = StyleSheet.create({
  header: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 22, fontWeight: '700', color: theme.text },
  // The glyph lines up with the sheet's margin; the target reaches past it.
  close: {
    width: 48,
    height: 48,
    marginRight: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  back: { width: 48, height: 48, marginLeft: -14, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 4, marginBottom: 16 },
  tile: {
    width: 76,
    height: 76,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  names: { flex: 1 },
  caption: { fontSize: 14 },
  nameRow: { flexDirection: 'row', alignItems: 'center' },
  name: { flex: 1, minHeight: 44, padding: 0, fontSize: 22, fontWeight: '700', color: theme.text },
  pencil: {
    width: 48,
    height: 44,
    marginRight: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: { height: 1, backgroundColor: theme.outlineVariant },
  section: { fontSize: 14, marginTop: 16, marginBottom: 2 },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  colourRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8,
  },
  colourTitle: { fontSize: 16, color: theme.text },
  // Shares what the label leaves, so eight fit beside it on the narrowest phone.
  swatches: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end' },
  swatchTarget: {
    flex: 1,
    maxWidth: 44,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  delete: { alignSelf: 'flex-start', paddingHorizontal: 2, marginVertical: 8 },
  footer: { marginTop: 8 },
  field: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: theme.text,
  },
  fieldTall: { flex: 1, textAlignVertical: 'top' },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
    borderRadius: 24,
    paddingHorizontal: 18,
    fontSize: 15,
    color: theme.text,
    marginBottom: 4,
  },
  tagRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 },
  tagName: { flex: 1, fontSize: 16, color: theme.text },
  tagCreate: { color: theme.accent, fontWeight: '600' },
  empty: { fontSize: 14, paddingVertical: 16 },
});
