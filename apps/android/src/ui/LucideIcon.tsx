import { LUCIDE_GLYPHS, lucideIcon, type LucideGlyphId, type LucideIconId } from '@atlas/core';
import Svg, { Path } from 'react-native-svg';

import { theme } from './theme';

interface LucidePathProps {
  path: string;
  color: string;
  size: number;
  stroke: number;
  filled?: boolean;
}

function LucidePath({ path, color, size, stroke, filled }: LucidePathProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={path}
        fill={filled ? color : 'none'}
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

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
  return <LucidePath path={lucideIcon(id).path} color={color} size={size} stroke={2} />;
}

/** A glyph of the app's own controls (`LUCIDE_GLYPHS`), in the app's lighter stroke. */
export function Glyph({
  name,
  color = theme.icon,
  size = 20,
  filled,
}: {
  name: LucideGlyphId;
  color?: string;
  size?: number;
  filled?: boolean;
}) {
  return (
    <LucidePath path={LUCIDE_GLYPHS[name]} color={color} size={size} stroke={1.8} filled={filled} />
  );
}
