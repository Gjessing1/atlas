import { LUCIDE_GLYPHS, lucideIcon, type LucideGlyphId, type LucideIconId } from '@atlas/core';

interface LucidePathProps {
  path: string;
  size: number;
  stroke: number;
  filled?: boolean;
}

function LucidePath({ path, size, stroke, filled }: LucidePathProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

/** One of the icons a user can choose for their own things (`LUCIDE_ICONS`). */
export function LucideIcon({ id, size = 24 }: { id: LucideIconId; size?: number }) {
  return <LucidePath path={lucideIcon(id).path} size={size} stroke={2} />;
}

/** A glyph of the app's own controls (`LUCIDE_GLYPHS`), in the app's lighter stroke. */
export function Glyph({
  name,
  size = 20,
  filled,
}: {
  name: LucideGlyphId;
  size?: number;
  filled?: boolean;
}) {
  return <LucidePath path={LUCIDE_GLYPHS[name]} size={size} stroke={1.8} filled={filled} />;
}
