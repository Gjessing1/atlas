import { tr } from '../i18n/index.js';
import type { OverlayIdentifyGroup } from '../layers.js';

/**
 * Ship positions from Kystverket's open AIS stream (NLOD, no registration): raw
 * NMEA sentences over TCP. Decoded here (ITU-R M.1371 message types 1–3, 5, 18,
 * 19, 24 and 27), so the backend only holds the socket and the table.
 *
 * The open stream leaves out leisure craft under 45 m and fishing vessels under
 * 15 m. A map of it is not a picture of the traffic, and nothing here may be
 * used to say that the way is clear.
 */

export const SHIP_TRAFFIC_ID = 'ship-traffic';

/** What one message adds to what is known about a ship. */
export interface AisReport {
  mmsi: number;
  position?: { lat: number; lng: number };
  /** Knots over ground. */
  sog?: number;
  /** Course over ground, degrees true. */
  cog?: number;
  heading?: number;
  /** ITU navigational status, 0–15. */
  status?: number;
  name?: string;
  shipType?: number;
  lengthM?: number;
  draughtM?: number;
  destination?: string;
}

const six = (c: number): number => {
  const v = c - 48;
  return v > 40 ? v - 8 : v;
};

class Bits {
  constructor(private readonly payload: string) {}

  get length(): number {
    return this.payload.length * 6;
  }

  uint(start: number, len: number): number {
    let out = 0;
    for (let i = start; i < start + len; i++) {
      const code = i >= this.length ? 0 : six(this.payload.charCodeAt(Math.floor(i / 6)));
      out = out * 2 + ((code >> (5 - (i % 6))) & 1);
    }
    return out;
  }

  int(start: number, len: number): number {
    const v = this.uint(start, len);
    return v >= 2 ** (len - 1) ? v - 2 ** len : v;
  }

  text(start: number, chars: number): string {
    let out = '';
    for (let i = 0; i < chars; i++) {
      const c = this.uint(start + i * 6, 6);
      if (c === 0) break;
      out += String.fromCharCode(c < 32 ? c + 64 : c);
    }
    return out.trim();
  }
}

/** One armoured payload as a report; null for message types a ship layer has no use for. */
export function decodeAisPayload(payload: string): AisReport | null {
  if (payload.length < 10 || !/^[0-W`-w]+$/.test(payload)) return null;
  const b = new Bits(payload);
  const type = b.uint(0, 6);
  const mmsi = b.uint(8, 30);
  // Ships start with 2–7. The rest are coast stations, buoys, aircraft and beacons.
  if (mmsi < 200_000_000 || mmsi > 799_999_999) return null;

  const at = (lngBit: number, latBit: number, coarse = false) => {
    const lng = b.int(lngBit, coarse ? 18 : 28) / (coarse ? 600 : 600_000);
    const lat = b.int(latBit, coarse ? 17 : 27) / (coarse ? 600 : 600_000);
    // 181 / 91 are "not available"; 0,0 is a receiver that never had a fix.
    return Math.abs(lng) <= 180 && Math.abs(lat) <= 90 && (lng !== 0 || lat !== 0)
      ? { position: { lat, lng } }
      : {};
  };
  const motion = (sogBit: number, cogBit: number, hdgBit: number) => {
    const sog = b.uint(sogBit, 10);
    const cog = b.uint(cogBit, 12);
    const heading = b.uint(hdgBit, 9);
    return {
      ...(sog < 1023 ? { sog: sog / 10 } : {}),
      ...(cog < 3600 ? { cog: cog / 10 } : {}),
      ...(heading < 360 ? { heading } : {}),
    };
  };
  const hull = (start: number) => {
    const lengthM = b.uint(start, 9) + b.uint(start + 9, 9);
    return lengthM > 0 ? { lengthM } : {};
  };
  const named = (name: string) => (name ? { name } : {});

  switch (type) {
    case 1:
    case 2:
    case 3:
      if (b.length < 137) return null;
      return { mmsi, status: b.uint(38, 4), ...motion(50, 116, 128), ...at(61, 89) };
    case 18:
      if (b.length < 133) return null;
      return { mmsi, ...motion(46, 112, 124), ...at(57, 85) };
    case 19:
      if (b.length < 289) return null;
      return {
        mmsi,
        ...motion(46, 112, 124),
        ...at(57, 85),
        ...named(b.text(143, 20)),
        shipType: b.uint(263, 8),
        ...hull(271),
      };
    case 5: {
      if (b.length < 420) return null;
      const draught = b.uint(294, 8) / 10;
      const destination = b.text(302, 20);
      return {
        mmsi,
        ...named(b.text(112, 20)),
        shipType: b.uint(232, 8),
        ...hull(240),
        ...(draught > 0 ? { draughtM: draught } : {}),
        ...(destination ? { destination } : {}),
      };
    }
    case 24:
      if (b.uint(38, 2) === 0) return { mmsi, ...named(b.text(40, 20)) };
      return b.length >= 162 ? { mmsi, shipType: b.uint(40, 8), ...hull(132) } : null;
    case 27: {
      if (b.length < 94) return null;
      const sog = b.uint(79, 6);
      const cog = b.uint(85, 9);
      return {
        mmsi,
        status: b.uint(40, 4),
        ...at(44, 62, true),
        ...(sog < 63 ? { sog } : {}),
        ...(cog < 360 ? { cog } : {}),
      };
    }
    default:
      return null;
  }
}

/** Halves of long messages waiting for the rest; a lost one is pushed out by newer ones. */
const MAX_PENDING = 200;

/**
 * Lines of the stream in, reports out. Sentences are checksummed; a long
 * message comes as several, matched by station, channel and sequence number.
 */
export class AisLineDecoder {
  private readonly pending = new Map<string, string[]>();

  decode(line: string): AisReport | null {
    // `\s:2573335,c:1798068780*0C\!BSVDM,2,1,2,A,…,0*20`
    const m =
      /^(?:\\([^\\]*)\\)?!([A-Z0-9]{2}VDM,(\d),(\d),(\d?),([AB12]?),([^,*]*),\d)\*([\dA-F]{2})\s*$/.exec(
        line,
      );
    if (!m) return null;
    let sum = 0;
    for (let i = 0; i < m[2]!.length; i++) sum ^= m[2]!.charCodeAt(i);
    if (sum !== parseInt(m[8]!, 16)) return null;
    const total = Number(m[3]);
    const part = Number(m[4]);
    const payload = m[7]!;
    if (total <= 1) return decodeAisPayload(payload);
    if (part < 1 || part > total) return null;
    const station = /s:([^,*]+)/.exec(m[1] ?? '')?.[1] ?? '';
    const key = `${station}/${m[5]}/${m[6]}/${total}`;
    const parts = part === 1 ? [] : this.pending.get(key);
    if (!parts || parts.length !== part - 1) {
      this.pending.delete(key);
      return null;
    }
    parts.push(payload);
    this.pending.delete(key);
    if (part === total) return decodeAisPayload(parts.join(''));
    this.pending.set(key, parts);
    if (this.pending.size > MAX_PENDING) {
      this.pending.delete(this.pending.keys().next().value!);
    }
    return null;
  }
}

/** ITU ship type codes in the words a skipper uses. */
export function shipTypeWord(code: number | undefined): string | null {
  if (code === undefined) return null;
  const exact: Readonly<Record<number, string>> = {
    30: tr('Fishing vessel'),
    31: tr('Tug'),
    32: tr('Tug'),
    33: tr('Dredger'),
    34: tr('Diving vessel'),
    35: tr('Naval vessel'),
    36: tr('Sailing vessel'),
    37: tr('Leisure craft'),
    50: tr('Pilot boat'),
    51: tr('Rescue vessel'),
    52: tr('Tug'),
    53: tr('Port tender'),
    55: tr('Police or coastguard'),
    58: tr('Medical transport'),
  };
  if (exact[code]) return exact[code];
  if (code >= 40 && code < 50) return tr('High-speed craft');
  if (code >= 60 && code < 70) return tr('Passenger ship');
  if (code >= 70 && code < 80) return tr('Cargo ship');
  if (code >= 80 && code < 90) return tr('Tanker');
  return null;
}

const STATUS_WORDS: Readonly<Record<number, string>> = {
  1: tr('At anchor'),
  2: tr('Not under command'),
  3: tr('Restricted in its ability to manoeuvre'),
  4: tr('Constrained by its draught'),
  5: tr('Moored'),
  6: tr('Aground'),
  7: tr('Fishing||ship'),
};

export interface ShipProperties {
  mmsi: number;
  name: string;
  /** Turns the symbol: the course when moving, else the heading. */
  rotation: number;
  moving: boolean;
  /** Epoch ms of the position. */
  seenAt: number;
  sog?: number;
  cog?: number;
  type?: string;
  status?: string;
  lengthM?: number;
  destination?: string;
}

/** Under this a course over ground is noise. */
const MOVING_KN = 0.5;

export function shipProperties(r: AisReport, seenAt: number): ShipProperties {
  const moving = (r.sog ?? 0) >= MOVING_KN;
  const type = shipTypeWord(r.shipType);
  const status = r.status === undefined ? undefined : STATUS_WORDS[r.status];
  return {
    mmsi: r.mmsi,
    name: r.name ?? `MMSI ${r.mmsi}`,
    rotation: Math.round((moving ? r.cog : undefined) ?? r.heading ?? r.cog ?? 0),
    moving,
    seenAt,
    ...(r.sog !== undefined ? { sog: r.sog } : {}),
    ...(r.cog !== undefined ? { cog: r.cog } : {}),
    ...(type ? { type } : {}),
    ...(status ? { status } : {}),
    ...(r.lengthM ? { lengthM: r.lengthM } : {}),
    ...(r.destination ? { destination: r.destination } : {}),
  };
}

export interface ShipsResponse {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: ShipProperties;
  }[];
  /**
   * Epoch ms since when the backend has listened. It starts when somebody looks,
   * and a ship at anchor reports every three minutes: a young table is not full.
   */
  listeningSince: number | null;
}

/** Ships at anchor or in harbour report every three minutes; one report can be lost. */
const SHIPS_COMPLETE_MS = 6 * 60_000;

/** Said until every ship has had time to report: the stream is only heard while somebody looks. */
export function shipsGap(listeningSince: number, now: number): string | null {
  return now - listeningSince < SHIPS_COMPLETE_MS
    ? tr('Ships: just started listening, more will appear')
    : null;
}

const count = (v: unknown): number | null => {
  const n = typeof v === 'string' && v ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

export function shipIdentify(
  p: Record<string, unknown> | null,
  now = Date.now(),
): OverlayIdentifyGroup | null {
  if (!p || p['mmsi'] === undefined) return null;
  const sog = count(p['sog']);
  const cog = count(p['cog']);
  const seen = count(p['seenAt']);
  const length = count(p['lengthM']);
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const what = [text(p['type']), length ? `${Math.round(length)} m` : null].filter(Boolean);
  const moving = p['moving'] === true || p['moving'] === 'true';
  const rows: Record<string, string> = {};
  if (what.length > 0) rows['Ship'] = what.join(', ');
  const status = text(p['status']);
  if (sog !== null) {
    rows['Speed'] =
      `${sog.toFixed(1)} kn${moving && cog !== null ? tr(', course {cog}°', { cog: String(Math.round(cog) % 360).padStart(3, '0') }) : ''}`;
  }
  if (status) rows['Status'] = status;
  if (text(p['destination'])) rows['Bound for'] = text(p['destination'])!;
  if (seen !== null) {
    const s = Math.max(0, Math.round((now - seen) / 1000));
    rows['Position from'] =
      s < 90 ? tr('{s} s ago', { s }) : tr('{s} min ago', { s: Math.round(s / 60) });
  }
  rows['Source'] = tr('Kystverket AIS; small craft are not in it');
  return { title: String(p['name'] ?? tr('Ship')), properties: rows };
}
