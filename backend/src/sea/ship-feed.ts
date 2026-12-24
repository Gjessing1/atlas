import { connect, type Socket } from 'node:net';

import {
  AisLineDecoder,
  shipProperties,
  type AisReport,
  type LngLatBbox,
  type ShipsResponse,
} from '@atlas/core';

import { LruMap } from '../upstream.js';

/**
 * Kystverket's open AIS stream (NLOD, no registration), held only while somebody
 * looks at the layer: the first request opens the socket, and it closes ten
 * minutes after the last one.
 */

export const AIS_HOST = '153.44.253.27';
export const AIS_PORT = 5631;

const LINGER_MS = 10 * 60_000;
/** Anchored ships report every three minutes; older than this a position is history. */
export const SHIP_MAX_AGE_MS = 12 * 60_000;
/** About 2 500 ships send at once along this coast. */
const MAX_SHIPS = 8_000;
const MAX_NAMES = 30_000;
/** Most ships in one answer. */
const MAX_ANSWER = 2_000;
const MAX_LINE = 1_024;
const RECONNECT_MS = [2_000, 10_000, 60_000, 5 * 60_000] as const;
/** The stream carries dozens of lines a second; silence this long is a dead socket. */
const SILENT_MS = 60_000;

type Position = Pick<AisReport, 'position' | 'sog' | 'cog' | 'heading' | 'status'> & { at: number };
type Particulars = Pick<AisReport, 'name' | 'shipType' | 'lengthM' | 'destination'>;

export interface ShipFeedOptions {
  host?: string;
  port?: number;
  now?: () => number;
  report?: (ok: boolean, error?: unknown) => void;
}

export class ShipFeed {
  private socket: Socket | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private buffer = '';
  private decoder = new AisLineDecoder();
  /** Kept in order of the latest report, so the first is the one to drop. */
  private readonly positions = new Map<number, Position>();
  /** Names arrive every six minutes, so they are kept between viewings. */
  private readonly particulars = new LruMap<number, Particulars>(MAX_NAMES);
  private readonly now: () => number;
  listeningSince: number | null = null;

  constructor(private readonly options: ShipFeedOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  /** Somebody is looking: connect if needed, and stay for a while. */
  watch(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), LINGER_MS);
    this.idle.unref();
    if (!this.socket && !this.retry) this.open();
  }

  close(): void {
    if (this.idle) clearTimeout(this.idle);
    if (this.retry) clearTimeout(this.retry);
    this.idle = null;
    this.retry = null;
    const socket = this.socket;
    this.socket = null;
    socket?.destroy();
    this.listeningSince = null;
    this.failures = 0;
  }

  private open(): void {
    const socket = connect({
      host: this.options.host ?? AIS_HOST,
      port: this.options.port ?? AIS_PORT,
    });
    this.socket = socket;
    this.buffer = '';
    this.decoder = new AisLineDecoder();
    socket.setEncoding('latin1');
    socket.setTimeout(SILENT_MS, () => socket.destroy(new Error('no data')));
    socket.on('data', (chunk) => this.read(String(chunk)));
    socket.on('error', (error) => this.options.report?.(false, error));
    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.listeningSince = null;
      const wait = RECONNECT_MS[Math.min(this.failures, RECONNECT_MS.length - 1)]!;
      this.failures++;
      this.retry = setTimeout(() => {
        this.retry = null;
        this.open();
      }, wait);
      this.retry.unref();
    });
  }

  private read(chunk: string): void {
    if (this.listeningSince === null) {
      this.listeningSince = this.now();
      this.failures = 0;
      this.options.report?.(true);
    }
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    const rest = lines.pop()!;
    this.buffer = rest.length > MAX_LINE ? '' : rest;
    for (const line of lines) {
      const report = line.length <= MAX_LINE ? this.decoder.decode(line.trim()) : null;
      if (report) this.accept(report);
    }
  }

  private accept(r: AisReport): void {
    if (r.position) {
      const { position, sog, cog, heading, status } = r;
      this.positions.delete(r.mmsi);
      if (this.positions.size >= MAX_SHIPS) {
        this.positions.delete(this.positions.keys().next().value!);
      }
      this.positions.set(r.mmsi, {
        position,
        at: this.now(),
        ...(sog !== undefined ? { sog } : {}),
        ...(cog !== undefined ? { cog } : {}),
        ...(heading !== undefined ? { heading } : {}),
        ...(status !== undefined ? { status } : {}),
      });
    }
    if (r.name || r.shipType !== undefined || r.lengthM || r.destination) {
      const { name, shipType, lengthM, destination } = r;
      this.particulars.set(r.mmsi, {
        ...this.particulars.get(r.mmsi),
        ...(name ? { name } : {}),
        ...(shipType !== undefined ? { shipType } : {}),
        ...(lengthM ? { lengthM } : {}),
        ...(destination ? { destination } : {}),
      });
    }
  }

  inBox([w, s, e, n]: LngLatBbox): ShipsResponse {
    const oldest = this.now() - SHIP_MAX_AGE_MS;
    const features: ShipsResponse['features'] = [];
    for (const [mmsi, { at, position, ...motion }] of this.positions) {
      if (at < oldest) {
        this.positions.delete(mmsi);
        continue;
      }
      if (!position) continue;
      if (position.lng < w || position.lng > e || position.lat < s || position.lat > n) continue;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [round5(position.lng), round5(position.lat)],
        },
        properties: shipProperties({ mmsi, ...motion, ...this.particulars.get(mmsi) }, at),
      });
      if (features.length >= MAX_ANSWER) break;
    }
    return { type: 'FeatureCollection', features, listeningSince: this.listeningSince };
  }
}

const round5 = (v: number) => Math.round(v * 1e5) / 1e5;
