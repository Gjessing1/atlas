import { trn, tr } from './i18n/index.js';
import { haversineM, type LatLng } from './geo.js';

/**
 * Parking areas from Statens vegvesen's *parkeringsregisteret* — the register
 * every operator of paid or enforced parking in Norway must report to under the
 * parking regulations (parkeringsforskriften). Open, no key, NLOD.
 *
 * Two shapes of the same register are read:
 *
 * - **The list**, `GET …/parkeringsomraade?datafelter=kart`: every area ever
 *   registered (23 060 on 2026-12-02, 8 MB, 5 s), with its position, name,
 *   address and operator, and `deaktivert` set on the 12 163 that have closed.
 *   This is what the map draws.
 * - **One area**, `GET …/parkeringsomraade/{id}`: the current version's counts
 *   (paid, free, EV-charging and accessible spaces), its kind and whether it is
 *   park-and-ride. Asked only for an area someone taps.
 *
 * The list with every field (`datafelter=alle`) is 178 MB, because each area
 * carries its whole version history — which is why the counts are fetched per
 * area instead of once for the country.
 *
 * What the register is *not*: a list of all parking. A free, unenforced lot (a
 * trailhead, a supermarket that does not ticket) has no duty to register, so
 * the layer's coverage note says an empty map is not an empty street.
 */
export const PARKING_AREAS_ID = 'parking-areas';

/** The feature properties both clients draw and the backend identify reads back. */
export interface ParkingAreaProperties {
  id: number;
  name: string;
  /** Street address with postcode and town, when the register has one. */
  address?: string;
  operator?: string;
}

export interface ParkingAreaFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: ParkingAreaProperties;
  }>;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;

/** "Maridalsveien 10, 0178 Oslo" — the register writes towns in capitals. */
function addressLine(record: Record<string, unknown>): string | undefined {
  const street = text(record['adresse']);
  const town = text(record['poststed']);
  const postcode = text(record['postnummer']);
  const place = [
    postcode,
    town &&
      town
        .toLowerCase()
        .replace(
          /(^|[\s-])(\p{L})/gu,
          (_, gap: string, letter: string) => gap + letter.toUpperCase(),
        ),
  ]
    .filter(Boolean)
    .join(' ');
  return [street, place].filter(Boolean).join(', ') || undefined;
}

/**
 * The register's list as map points: active areas only, each with a usable
 * position. Decoded, not cast — this is a third party's JSON, and one malformed
 * row must cost that row, not the layer.
 */
export function parkingAreaFeatureCollection(list: unknown): ParkingAreaFeatureCollection {
  if (!Array.isArray(list)) throw new Error('parking register list is not an array');
  const features: ParkingAreaFeatureCollection['features'] = [];
  for (const raw of list) {
    if (typeof raw !== 'object' || raw === null) continue;
    const record = raw as Record<string, unknown>;
    if (record['deaktivert'] != null) continue;
    const id = record['id'];
    const lat = record['breddegrad'];
    const lng = record['lengdegrad'];
    if (
      typeof id !== 'number' ||
      !Number.isInteger(id) ||
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    ) {
      continue;
    }
    const address = addressLine(record);
    const operator = text(record['parkeringstilbyderNavn']);
    features.push({
      type: 'Feature',
      // Five decimals is a metre — the register's seventh is a fingertip.
      geometry: {
        type: 'Point',
        coordinates: [Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5],
      },
      properties: {
        id,
        name: text(record['navn']) ?? text(record['adresse']) ?? tr('Parking'),
        ...(address ? { address } : {}),
        ...(operator ? { operator } : {}),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** The register's three kinds of area, in the words a driver uses. */
const AREA_KIND: Record<string, string> = {
  PARKERINGSHUS: tr('Parking garage'),
  AVGRENSET_OMRADE: tr('Car park'),
  LANGS_KJOREBANE: tr('On-street'),
};

/**
 * What a tap on one area says. `detail` is the single-area answer, or null when
 * it could not be fetched — the card then still names the place from the list.
 *
 * Counts of zero are left out except for the spaces themselves: "0 EV charging"
 * on every kerbside stretch in Oslo is noise, while "0 free" next to "12 paid"
 * is the answer to "do I have to pay?".
 */
export function parkingAreaRows(
  area: ParkingAreaProperties,
  detail: unknown,
): Record<string, string> {
  const rows: Record<string, string> = { Name: area.name };
  // Often the name *is* the street address; the line still adds the town.
  if (area.address && area.address !== area.name) rows['Address'] = area.address;
  const version =
    typeof detail === 'object' && detail !== null
      ? ((detail as Record<string, unknown>)['aktivVersjon'] as Record<string, unknown> | undefined)
      : undefined;
  if (version && typeof version === 'object') {
    const kind = AREA_KIND[text(version['typeParkeringsomrade']) ?? ''];
    if (kind) rows['Type'] = kind;
    const paid = count(version['antallAvgiftsbelagtePlasser']);
    const free = count(version['antallAvgiftsfriePlasser']);
    if (paid !== undefined || free !== undefined) {
      rows['Spaces'] = [
        paid !== undefined ? tr('{paid} paid', { paid }) : undefined,
        free !== undefined ? tr('{free} free', { free }) : undefined,
      ]
        .filter(Boolean)
        .join(', ');
    }
    const ev = count(version['antallLadeplasser']);
    const spaces = (n: number) => trn(n, '{n} space', '{n} spaces');
    if (ev) rows['EV charging'] = spaces(ev);
    const accessible = count(version['antallForflytningshemmede']);
    if (accessible) rows['Accessible'] = spaces(accessible);
    if (version['innfartsparkering'] === 'JA') rows['Park & ride'] = tr('Yes');
  }
  if (area.operator) rows['Operator'] = area.operator;
  return rows;
}

/**
 * The areas within `radiusM` of a tap, nearest first. Several areas often sit
 * on one spot — a garage and the street outside it, or two operators' halves
 * of one lot — so the caller gets them all and decides how many to describe.
 */
export function parkingAreasNear(
  collection: ParkingAreaFeatureCollection,
  at: LatLng,
  radiusM: number,
): { properties: ParkingAreaProperties; distanceM: number }[] {
  // A cheap box first: the haversine for 11 000 points per tap is waste.
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.max(0.01, Math.cos((at.lat * Math.PI) / 180)));
  const near: { properties: ParkingAreaProperties; distanceM: number }[] = [];
  for (const feature of collection.features) {
    const [lng, lat] = feature.geometry.coordinates;
    if (Math.abs(lat - at.lat) > dLat || Math.abs(lng - at.lng) > dLng) continue;
    const distanceM = haversineM(at, { lat, lng });
    if (distanceM <= radiusM) near.push({ properties: feature.properties, distanceM });
  }
  return near.sort((a, b) => a.distanceM - b.distanceM);
}
