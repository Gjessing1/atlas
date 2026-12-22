import { lucideIcon, type LucideIconId } from '@atlas/core';

/** One of the icons a user can choose for their own things (`LUCIDE_ICONS`). */
export function LucideIcon({ id, size = 24 }: { id: LucideIconId; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={lucideIcon(id).path} />
    </svg>
  );
}
