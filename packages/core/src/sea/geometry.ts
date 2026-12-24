import { destinationPoint, type LatLng } from '../geo.js';

/** GeoJSON position, `[lng, lat]`. */
export type LngLat = [number, number];

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
export const lngLat = (p: LatLng): LngLat => [r6(p.lng), r6(p.lat)];

/**
 * The slice of a disc between two true bearings outward from `at`, clockwise.
 * `from === to` is the whole disc.
 */
export function wedgeRing(at: LatLng, fromDeg: number, toDeg: number, radiusM: number): LngLat[] {
  const span = (((toDeg - fromDeg) % 360) + 360) % 360 || 360;
  const steps = Math.max(2, Math.ceil(span / 6));
  const arc = Array.from({ length: steps + 1 }, (_, i) =>
    lngLat(destinationPoint(at, fromDeg + (span * i) / steps, radiusM)),
  );
  if (span === 360) return [...arc.slice(0, -1), arc[0]!];
  return [lngLat(at), ...arc, lngLat(at)];
}

/** Whether a point is inside a polygon's rings (even–odd, so holes count as outside). */
export function inRings(p: LatLng, rings: readonly (readonly (readonly number[])[])[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** Text out of the HTML these agencies send, block ends as line breaks. */
export function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(br|\/p|\/li|\/tr|\/h\d|\/dd|\/dt|\/div|\/blockquote)\b[^>]*>/gi, '\n')
      .replace(/<\/t[dh]>/gi, '  ')
      .replace(/<li\b[^>]*>/gi, '• ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  oslash: 'ø',
  Oslash: 'Ø',
  aring: 'å',
  Aring: 'Å',
  aelig: 'æ',
  AElig: 'Æ',
  ouml: 'ö',
  Ouml: 'Ö',
  auml: 'ä',
  Auml: 'Ä',
  uuml: 'ü',
  Uuml: 'Ü',
  eacute: 'é',
  egrave: 'è',
  ndash: '–',
  mdash: '—',
  deg: '°',
  prime: '′',
  Prime: '″',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  sup2: '²',
  sup3: '³',
  hellip: '…',
  bull: '•',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  times: '×',
  asymp: '≈',
  shy: '',
};

/** Character references to characters; one it does not know is left as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, ref: string) => {
    if (ref[0] !== '#') return NAMED[ref] ?? whole;
    const code = /^#x/i.test(ref) ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
