import {
  flattenFolders,
  folderPath,
  includesTag,
  libraryEditableTags,
  mergeLibraryTags,
  searchTagOptions,
  tagLabeller,
  tagOptions,
  toggleTag,
  withAssignedTags,
  type TagOption,
} from '@atlas/app-hooks';
import {
  fmtCoords,
  isLucideIconId,
  placeColorChoices,
  placeColorName,
  recentLucideIcons,
  storedIconLabel,
  type LucideGlyphId,
  tr,
} from '@atlas/core';
import type { CollectionRecord, PlaceRecord, TrackRecord } from '@atlas/storage';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Glyph } from '../LucideIcon.js';
import { LucideIconPicker } from '../LucideIconPicker.js';
import { FolderGlyph, PlaceIcon } from '../PlaceIcon.js';
import { FolderChoices } from './RowDialogs.js';

/** The fields the editor can change; every key is optional and auto-saved. */
export interface ItemPatch {
  name?: string;
  address?: string;
  notes?: string;
  tags?: string[];
  collectionId?: string | null;
  icon?: string;
  color?: string;
}

interface EditorProps {
  /** A track has no address, icon or colour: nothing draws them. */
  item: { kind: 'place'; record: PlaceRecord } | { kind: 'track'; record: TrackRecord };
  /** Everything saved: the tags and icons already in use come from all of it. */
  places: readonly PlaceRecord[];
  tracks: readonly TrackRecord[];
  collections: CollectionRecord[];
  onPatch: (patch: ItemPatch) => void;
  /** Asks first; that is the caller's to do. */
  onDelete: () => void;
  /** Extra actions rendered beside Delete. */
  actions?: ReactNode;
}

type Page = 'summary' | 'icon' | 'folder' | 'tags';

const PAGE_TITLES: Record<Exclude<Page, 'summary'>, string> = {
  icon: tr('Choose an icon'),
  folder: tr('Choose a folder'),
  tags: tr('Tags'),
};

/**
 * Inline detail editor shared by places and tracks: what the item is set to, with
 * the longer choices on a page each. Every change saves itself, unlike the phone's
 * (`ItemEditSheet`), where no blur can be told from a tap that missed.
 */
export function ItemEditor({
  item,
  places,
  tracks,
  collections,
  onPatch,
  onDelete,
  actions,
}: EditorProps) {
  const { kind, record } = item;
  const place = item.kind === 'place' ? item.record : null;
  const [page, setPage] = useState<Page>('summary');
  // Kept here as well as in the record, so two quick clicks build on each other.
  const [tags, setTags] = useState(() => libraryEditableTags(record.tags));
  const root = useRef<HTMLDivElement>(null);

  const folders = useMemo(() => flattenFolders(collections), [collections]);
  const records = useMemo(() => [...places, ...tracks], [places, tracks]);
  const labelOf = useMemo(() => tagLabeller(records), [records]);
  const options = useMemo(() => tagOptions(records), [records]);

  // Changing page removes the button that had focus. Typing narrows a picker
  // fastest, but on a touch screen that would raise the keyboard over it.
  const shown = useRef(page);
  useEffect(() => {
    const from = shown.current;
    shown.current = page;
    if (from === page) return;
    const field = window.matchMedia('(pointer: fine)').matches
      ? root.current?.querySelector<HTMLElement>('input[type="search"]')
      : null;
    const row = root.current?.querySelector<HTMLElement>(`[data-page="${from}"]`);
    (row ?? field ?? root.current?.querySelector('button'))?.focus();
  }, [page]);

  const commitTags = (next: string[]) => {
    setTags(next);
    onPatch({ tags: mergeLibraryTags(record.tags, next) });
  };

  if (page !== 'summary') {
    return (
      <div
        ref={root}
        className="item-editor"
        // Escape leaves the page before it leaves whatever the editor sits in.
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          setPage('summary');
        }}
      >
        <div className="item-editor-page-head">
          <button
            type="button"
            aria-label={tr('Back to the {kind}', {
              kind: kind === 'place' ? tr('place') : tr('track'),
            })}
            onClick={() => setPage('summary')}
          >
            <Glyph name="chevron-left" />
          </button>
          <strong>{PAGE_TITLES[page]}</strong>
        </div>
        {page === 'icon' ? (
          <LucideIconPicker
            value={place && isLucideIconId(place.icon) ? place.icon : null}
            recent={recentLucideIcons([...places, ...collections])}
            onPick={(icon) => {
              onPatch({ icon });
              setPage('summary');
            }}
          />
        ) : page === 'folder' ? (
          <FolderChoices
            collections={collections}
            value={record.collectionId}
            onPick={(collectionId) => {
              if (collectionId !== record.collectionId) onPatch({ collectionId });
              setPage('summary');
            }}
          />
        ) : (
          <TagPicker
            options={withAssignedTags(options, tags, labelOf)}
            value={tags}
            onChange={commitTags}
          />
        )}
      </div>
    );
  }

  const row = (target: Exclude<Page, 'summary'>, icon: ReactNode, title: string, value: string) => (
    <button
      type="button"
      className="item-editor-row"
      data-page={target}
      aria-label={value ? `${title}: ${value}` : title}
      onClick={() => setPage(target)}
    >
      {icon}
      <span className="item-editor-row-text">
        <span>{title}</span>
        {target === 'folder' && <span>{value}</span>}
      </span>
      {target === 'icon' && place && (
        <span className="item-editor-icon">
          <PlaceIcon icon={place.icon} size={20} />
        </span>
      )}
      <Glyph name={target === 'tags' ? 'plus' : 'chevron-right'} />
    </button>
  );

  return (
    <div ref={root} className="item-editor">
      <div className="item-editor-identity">
        {place && (
          <button
            type="button"
            className="item-editor-tile"
            style={{
              color: place.color,
              background: `color-mix(in srgb, ${place.color} 18%, transparent)`,
            }}
            aria-label={tr('Change icon')}
            onClick={() => setPage('icon')}
          >
            <PlaceIcon icon={place.icon} size={26} />
          </button>
        )}
        <div className="item-editor-names">
          <label>
            {place ? tr('Place name') : tr('Track name')}
            <span className="item-editor-name">
              <input
                defaultValue={record.name}
                onBlur={(e) => {
                  const value = e.target.value.trim();
                  if (value && value !== record.name) onPatch({ name: value });
                }}
              />
              <Glyph name="pencil" size={16} />
            </span>
          </label>
          {place && <small>{fmtCoords(place)}</small>}
        </div>
      </div>
      {place && (
        <>
          <h4>{tr('Appearance')}</h4>
          {row('icon', <Glyph name="shapes" />, tr('Icon'), storedIconLabel(place.icon))}
          <div className="item-editor-row item-editor-colours">
            <Glyph name="palette" />
            <span id={`colour-${place.id}`}>{tr('Colour')}</span>
            <span role="group" aria-labelledby={`colour-${place.id}`}>
              {placeColorChoices(place.color).map((c) => {
                const on = c.toLowerCase() === place.color.toLowerCase();
                return (
                  <button
                    key={c}
                    type="button"
                    style={{ '--swatch': c } as React.CSSProperties}
                    aria-label={placeColorName(c)}
                    title={placeColorName(c)}
                    aria-pressed={on}
                    onClick={() => onPatch({ color: c })}
                  >
                    {on && <Glyph name="check" size={14} />}
                  </button>
                );
              })}
            </span>
          </div>
        </>
      )}
      <h4>{tr('Organisation')}</h4>
      {row(
        'folder',
        <FolderGlyph
          icon={collections.find(({ id }) => id === record.collectionId)?.icon ?? null}
          size={20}
        />,
        tr('Collections'),
        folderPath(folders, record.collectionId) ?? tr('No folder'),
      )}
      {row('tags', <Glyph name="tags" />, tr('Add tags'), '')}
      {tags.length > 0 && (
        <div className="item-editor-tags">
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-label={tr('Remove {labelOf}', { labelOf: labelOf(tag) })}
              onClick={() => commitTags(tags.filter((other) => other !== tag))}
            >
              {labelOf(tag)}
              <Glyph name="x" size={14} />
            </button>
          ))}
        </div>
      )}
      <hr />
      {place && (
        <TextRow
          icon="map-pin"
          title={tr('Address')}
          value={place.address}
          hint={tr('Street, postcode, city')}
          onCommit={(address) => onPatch({ address })}
        />
      )}
      <TextRow
        icon="notebook-pen"
        title={tr('Notes')}
        value={record.notes}
        hint={tr('Add details about this {kind}', {
          kind: kind === 'place' ? tr('place') : tr('track'),
        })}
        multiline
        onCommit={(notes) => onPatch({ notes })}
      />
      <div className="editor-actions">
        <button type="button" className="danger" onClick={onDelete}>
          <Glyph name="trash" size={16} />
          {tr('Delete {kind}', { kind: kind === 'place' ? tr('place') : tr('track') })}
        </button>
        {actions}
      </div>
    </div>
  );
}

/** A row that shows a text's first line, and opens the field to change it in its place. */
function TextRow({
  icon,
  title,
  value,
  hint,
  multiline = false,
  onCommit,
}: {
  icon: LucideGlyphId;
  title: string;
  value: string;
  hint: string;
  multiline?: boolean;
  onCommit: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    const first = value.trim().split('\n')[0];
    return (
      <button
        type="button"
        className="item-editor-row"
        aria-label={
          first ? `${title}: ${first}` : tr('Add {title}', { title: title.toLowerCase() })
        }
        onClick={() => setOpen(true)}
      >
        <Glyph name={icon} />
        <span className="item-editor-row-text">
          <span>{title}</span>
        </span>
        <span className="item-editor-value">
          {first || tr('Add {title}', { title: title.toLowerCase() })}
        </span>
        <Glyph name="chevron-right" />
      </button>
    );
  }
  const field = {
    defaultValue: value,
    placeholder: hint,
    autoFocus: true,
    onBlur: (event: { target: { value: string } }) => {
      if (event.target.value !== value) onCommit(event.target.value);
    },
  };
  return (
    <label>
      {title}
      {multiline ? <textarea rows={4} {...field} /> : <input {...field} />}
    </label>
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
  const [query, setQuery] = useState('');
  const { matches, create, named } = searchTagOptions(options, query);
  const add = (tags: readonly string[]) => {
    onChange([...value, ...tags.filter((tag) => !includesTag(value, tag))]);
    setQuery('');
  };
  return (
    <>
      <label className="row-dialog-field">
        {tr('Search or create a tag')}
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (named.length > 0) add(named);
          }}
        />
      </label>
      <div className="move-dialog-list" role="group" aria-label={tr('Tags')}>
        {create.length > 0 && (
          <button type="button" className="current" onClick={() => add(create)}>
            <Glyph name="plus" size={16} />
            {tr('Create ')}
            {create.map((tag) => `“${tag}”`).join(', ')}
          </button>
        )}
        {matches.map(({ tag, label }) => {
          const on = includesTag(value, tag);
          return (
            <button
              key={tag}
              type="button"
              className={on ? 'current' : undefined}
              aria-pressed={on}
              onClick={() => onChange(toggleTag(value, tag))}
            >
              <span>{label}</span>
              {on && <Glyph name="check" size={16} />}
            </button>
          );
        })}
        {matches.length + create.length === 0 && (
          <p className="confirm-body">{tr('No tags yet. Type one to create it.')}</p>
        )}
      </div>
    </>
  );
}
