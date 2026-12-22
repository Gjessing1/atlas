import { lucideIcon, type LucideIconId } from '@atlas/core';
import Svg, { Path } from 'react-native-svg';

import { theme } from './theme';

/** One of the icons a user can choose for their own things (`LUCIDE_ICONS`). */
export function LucideIcon({
  id,
  color = theme.icon,
  size = 24,
}: {
  id: LucideIconId;
  color?: string;
  size?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={lucideIcon(id).path}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
