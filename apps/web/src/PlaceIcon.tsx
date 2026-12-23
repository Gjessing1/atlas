import { isLucideIconId, storedIcon } from '@atlas/core';
import { FolderIcon } from './icons.js';
import { LucideIcon } from './LucideIcon.js';

/** A place's stored icon: Lucide art in the text colour, or the emoji an older place still has. */
export function PlaceIcon({ icon, size }: { icon: string; size: number }) {
  const stored = storedIcon(icon);
  return 'lucide' in stored ? <LucideIcon id={stored.lucide} size={size} /> : <>{stored.emoji}</>;
}

/** A folder's own icon, or the plain folder. */
export function FolderGlyph({
  icon,
  open,
  size,
}: {
  icon: string | null;
  open?: boolean;
  size: number;
}) {
  return isLucideIconId(icon) ? (
    <LucideIcon id={icon} size={size} />
  ) : (
    <FolderIcon open={open} size={size} />
  );
}
