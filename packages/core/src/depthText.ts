/** "2.5 m", "12 m", "Dries 1.1 m": a charted depth in words. Cut, never rounded deeper. */

import { tr } from './i18n/index.js';
export function chartDepthText(metres: number): string {
  if (metres < 0)
    return tr('Dries {metres} m', { metres: trim(Math.ceil(-metres * 10 - 1e-9) / 10) });
  const cut = metres < 10 ? Math.floor(metres * 10 + 1e-9) / 10 : Math.floor(metres + 1e-9);
  return `${trim(cut)} m`;
}

const trim = (value: number) => String(Math.round(value * 10) / 10);

/** "0.5–5 m": the shallowest and deepest an area can be. */
export function depthRangeText(minM: number, maxM: number | null): string {
  if (maxM === null || maxM <= minM) return chartDepthText(minM);
  return `${chartDepthText(minM).replace(/ m$/, '')}–${chartDepthText(maxM)}`;
}
