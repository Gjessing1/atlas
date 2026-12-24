import { flattenFolders, garminCourseIdOf } from '@atlas/app-hooks';
import type { GarminState } from '@atlas/app-hooks';
import { isLucideIconId, type LucideIconId, tr } from '@atlas/core';
import type { CollectionRecord, TrackRecord } from '@atlas/storage';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Glyph } from '../LucideIcon.js';
import { LucideIconPicker } from '../LucideIconPicker.js';
import { FolderGlyph } from '../PlaceIcon.js';
import { useModalFocus } from '../useModalFocus.js';

/** The backdrop and box every small dialog shares with ConfirmDialog; Escape and a click outside close it. */
export function RowDialog({
  title,
  onClose,
  children,
  testId,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId: string;
}) {
  const dialogRef = useModalFocus<HTMLDivElement>();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="confirm-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="confirm-dialog row-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="confirm-title">{title}</p>
        {children}
      </div>
    </div>
  );
}

/** Every folder, indented as in the tree, with the current one marked. */
export function FolderChoices({
  collections,
  value,
  onPick,
}: {
  collections: CollectionRecord[];
  value: string | null;
  onPick: (id: string | null) => void;
}) {
  const option = (id: string | null, label: string, depth: number, icon: ReactNode) => (
    <button
      key={id ?? 'root'}
      type="button"
      className={id === value ? 'current' : undefined}
      aria-current={id === value ? 'true' : undefined}
      style={{ paddingLeft: 10 + depth * 14 }}
      onClick={() => onPick(id)}
    >
      {icon}
      <span>{label}</span>
      {id === value && <Glyph name="check" size={16} />}
    </button>
  );
  return (
    <div className="move-dialog-list">
      {option(null, tr('No folder'), 0, null)}
      {flattenFolders(collections).map(({ folder, depth }) =>
        option(folder.id, folder.name, depth, <FolderGlyph icon={folder.icon} size={16} />),
      )}
    </div>
  );
}

/** Give a folder an icon of its own, or put the plain folder back. */
export function FolderIconDialog({
  folder,
  recent,
  onPick,
  onClose,
}: {
  folder: CollectionRecord;
  recent: readonly LucideIconId[];
  onPick: (icon: LucideIconId | null) => void;
  onClose: () => void;
}) {
  const value = isLucideIconId(folder.icon) ? folder.icon : null;
  const pick = (icon: LucideIconId | null) => {
    onPick(icon);
    onClose();
  };
  return (
    <RowDialog
      title={tr('Icon for “{name}”', { name: folder.name })}
      onClose={onClose}
      testId="folder-icon-dialog"
    >
      <LucideIconPicker value={value} recent={recent} onPick={pick} />
      <div className="confirm-actions">
        {value && (
          <button type="button" onClick={() => pick(null)}>
            {tr('Use the plain folder')}
          </button>
        )}
        <button type="button" onClick={onClose}>
          {tr('Cancel')}
        </button>
      </div>
    </RowDialog>
  );
}

/**
 * A row's Move to folder: every folder, indented as in the tree, with the record's current
 * one marked. Picking one files it there at once — the list is the whole decision.
 */
export function MoveDialog({
  name,
  collectionId,
  collections,
  onMove,
  onClose,
}: {
  name: string;
  collectionId: string | null;
  collections: CollectionRecord[];
  onMove: (collectionId: string | null) => void;
  onClose: () => void;
}) {
  const pick = (id: string | null) => {
    if (id !== collectionId) onMove(id);
    onClose();
  };
  return (
    <RowDialog title={tr('Move “{name}” to…', { name })} onClose={onClose} testId="move-dialog">
      <FolderChoices collections={collections} value={collectionId} onPick={pick} />
      <div className="confirm-actions">
        <button type="button" onClick={onClose}>
          {tr('Cancel')}
        </button>
      </div>
    </RowDialog>
  );
}

/**
 * Send to Garmin from a library row: a course name and, when Garmin lists any, the watch to
 * queue it for. A saved copy of a Garmin course is already in Connect, so it only asks for
 * the watch — sending it again by name would leave a duplicate beside the original.
 */
export function GarminSendDialog({
  track,
  garmin,
  onClose,
}: {
  track: TrackRecord;
  garmin: GarminState;
  onClose: () => void;
}) {
  const existing = garminCourseIdOf(track) !== null;
  const [name, setName] = useState(track.name);
  const [device, setDevice] = useState('');
  const [sent, setSent] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const { clearCourseResult, loadDevices } = garmin;
  useEffect(() => {
    clearCourseResult();
    void loadDevices();
    nameRef.current?.select();
  }, [clearCourseResult, loadDevices]);
  const done = sent && !garmin.busy && !garmin.error;
  return (
    <RowDialog
      title={tr('Send “{name}” to Garmin', { name: track.name })}
      onClose={onClose}
      testId="garmin-send-dialog"
    >
      {!existing && (
        <label className="row-dialog-field">
          {tr('Course name')}
          <input
            ref={nameRef}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            data-testid="garmin-send-name"
          />
        </label>
      )}
      {garmin.devices.length > 0 && (
        <label className="row-dialog-field">
          {tr('Device')}
          <select
            value={device}
            onChange={(event) => setDevice(event.currentTarget.value)}
            data-testid="garmin-send-device"
          >
            <option value="">
              {existing ? tr('Choose a watch') : tr('Save in Garmin Connect only')}
            </option>
            {garmin.devices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {existing && garmin.devices.length === 0 && !garmin.busy && (
        <p className="confirm-body">
          {tr('This course is already in Garmin Connect, and Garmin lists no watch to send it to.')}
        </p>
      )}
      {garmin.error && (
        <p className="confirm-body row-dialog-error" role="alert">
          {garmin.error}
        </p>
      )}
      {done && garmin.lastCourseUrl && (
        <p className="confirm-body" role="status">
          {device
            ? garmin.lastCourseQueued
              ? tr('Queued for your watch. It arrives on its next sync with Garmin Connect.')
              : tr('Saved in Garmin Connect, but the watch did not confirm. Send it from Connect.')
            : tr('Saved in Garmin Connect.')}{' '}
          <a href={garmin.lastCourseUrl} target="_blank" rel="noreferrer">
            {tr('Open in Garmin Connect')}
          </a>
        </p>
      )}
      <div className="confirm-actions">
        <button type="button" onClick={onClose}>
          {done ? tr('Close') : tr('Cancel')}
        </button>
        {!done && (
          <button
            type="button"
            className="primary"
            data-testid="garmin-send-submit"
            disabled={garmin.busy || (existing ? !device : !name.trim())}
            onClick={() => {
              setSent(true);
              void garmin.sendTrack(track, name.trim(), device || undefined);
            }}
          >
            {garmin.busy && sent ? tr('Sending…') : tr('Send')}
          </button>
        )}
      </div>
    </RowDialog>
  );
}
