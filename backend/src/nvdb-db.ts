import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { LatLng } from '@atlas/core';
import type {
  NvdbCameraPoint,
  NvdbCameraSection,
  NvdbLaneSegment,
  NvdbSpeedSegment,
  NvdbTravelDirection,
  NvdbVariableSegment,
  TollStation,
} from '@atlas/routing';
import { variableRuleFromRow } from '@atlas/routing';

/**
 * Read side of the NVDB dataset: the SQLite the import pipeline
 * (infrastructure/nvdb/build-nvdb.mjs) writes to `<dataDir>/nvdb/nvdb.sqlite` —
 * speed limits (type 105), dedicated turn lanes (616) and the ATK speed
 * cameras (162 points, 823 average-speed sections).
 *
 * Static, read-only, and entirely optional — without the file the backend
 * simply reports no dataset and every route keeps its OSM/tile limits, exactly
 * as before NVDB existed. The Android app carries the same table inside a
 * region pack and reads it the same way; only the file's location differs.
 *
 * Schema (mirror of build-nvdb.mjs):
 *   speed_segment(id, limit_kph, direction, geom)   -- geom = JSON "[[lat,lng],…]"
 *   speed_rtree(id, min_lng, max_lng, min_lat, max_lat)  -- bbox index
 *   variable_speed_segment(id, limit_kph, kind, direction, date_from, date_to,
 *                          time_from, time_to, weekdays, note, geom)
 *                                                        + variable_speed_rtree
 *   lane_segment(id, field_codes, geom)  + lane_rtree
 *   camera_point(id, name, bearing_deg, lat, lng)        + camera_point_rtree
 *   camera_section(id, name, geom)                       + camera_section_rtree
 *   toll_station(id, lat, lng, data)  data = JSON TollStation + toll_station_rtree
 *
 * The camera, direction and variable-limit data arrived after the speed tables,
 * so a dataset built by an older pipeline may not have them — that is a valid
 * file without those features, not a corrupt one.
 */
const travelDirectionOf = (value: unknown): NvdbTravelDirection =>
  value === 1 || value === -1 ? value : 0;

export class NvdbStore {
  private constructor(
    private readonly db: DatabaseSync,
    private readonly hasCameras: boolean,
    private readonly hasLanes: boolean,
    private readonly hasDirection: boolean,
    private readonly hasVariable: boolean,
    private readonly hasTolls: boolean,
  ) {}

  /** Open the dataset under `dataDir`, or null when it isn't present. */
  static open(dataDir: string): NvdbStore | null {
    const file = path.join(dataDir, 'nvdb', 'nvdb.sqlite');
    if (!existsSync(file)) return null;
    const db = new DatabaseSync(file, { readOnly: true });
    // Fail closed if the file exists but isn't the shape we expect (a stale or
    // half-written build): treat it as "no dataset" rather than crashing routes.
    try {
      db.prepare('SELECT id, limit_kph, geom FROM speed_segment LIMIT 0').all();
      db.prepare('SELECT id FROM speed_rtree LIMIT 0').all();
    } catch {
      db.close();
      return null;
    }
    let hasCameras = true;
    try {
      db.prepare('SELECT id, name, bearing_deg, lat, lng FROM camera_point LIMIT 0').all();
      db.prepare('SELECT id, name, geom FROM camera_section LIMIT 0').all();
      db.prepare('SELECT id FROM camera_point_rtree LIMIT 0').all();
      db.prepare('SELECT id FROM camera_section_rtree LIMIT 0').all();
    } catch {
      hasCameras = false;
    }
    let hasLanes = true;
    try {
      db.prepare('SELECT id, field_codes, geom FROM lane_segment LIMIT 0').all();
      db.prepare('SELECT id FROM lane_rtree LIMIT 0').all();
    } catch {
      hasLanes = false;
    }
    let hasDirection = true;
    try {
      db.prepare('SELECT direction FROM speed_segment LIMIT 0').all();
    } catch {
      hasDirection = false;
    }
    let hasVariable = true;
    try {
      db.prepare(
        `SELECT id, limit_kph, kind, direction, date_from, date_to, time_from, time_to,
                weekdays, note, geom FROM variable_speed_segment LIMIT 0`,
      ).all();
      db.prepare('SELECT id FROM variable_speed_rtree LIMIT 0').all();
    } catch {
      hasVariable = false;
    }
    let hasTolls = true;
    try {
      db.prepare('SELECT id, lat, lng, data FROM toll_station LIMIT 0').all();
      db.prepare('SELECT id FROM toll_station_rtree LIMIT 0').all();
    } catch {
      hasTolls = false;
    }
    return new NvdbStore(db, hasCameras, hasLanes, hasDirection, hasVariable, hasTolls);
  }

  /** Whether this dataset build carries NVDB 45 toll stations. */
  get hasTollData(): boolean {
    return this.hasTolls;
  }

  /**
   * Toll stations inside `[sw, ne]` padded by `padDeg`. A row whose JSON is
   * not a station (a hand-edited file) is skipped, not trusted.
   */
  queryTollStations(sw: LatLng, ne: LatLng, padDeg = 0.001): TollStation[] {
    if (!this.hasTolls) return [];
    const rows = this.db
      .prepare(
        `SELECT t.data AS data
           FROM toll_station_rtree r JOIN toll_station t ON t.id = r.id
          WHERE r.min_lng <= ? AND r.max_lng >= ? AND r.min_lat <= ? AND r.max_lat >= ?`,
      )
      .all(ne.lng + padDeg, sw.lng - padDeg, ne.lat + padDeg, sw.lat - padDeg) as {
      data: string;
    }[];
    const out: TollStation[] = [];
    for (const row of rows) {
      try {
        const station = JSON.parse(row.data) as TollStation;
        if (
          typeof station.lat === 'number' &&
          typeof station.lng === 'number' &&
          station.rates &&
          Array.isArray(station.rush)
        ) {
          out.push(station);
        }
      } catch {
        // Skipped: a corrupt row must not take the toll estimate down.
      }
    }
    return out;
  }

  /** Whether this dataset build carries the ATK camera tables at all. */
  get hasCameraData(): boolean {
    return this.hasCameras;
  }

  /** Whether this dataset build carries NVDB 616 dedicated-lane rows. */
  get hasLaneData(): boolean {
    return this.hasLanes;
  }

  /**
   * Speed stretches whose bounding box intersects `[sw, ne]` padded by
   * `padDeg`. The pad matters: a stretch just outside the route's own bbox can
   * still pass within the match tolerance of a border vertex, and dropping it
   * would leave a limit gap exactly at the region edge.
   */
  querySpeedSegments(sw: LatLng, ne: LatLng, padDeg = 0.001): NvdbSpeedSegment[] {
    const minLng = sw.lng - padDeg;
    const maxLng = ne.lng + padDeg;
    const minLat = sw.lat - padDeg;
    const maxLat = ne.lat + padDeg;
    const rows = this.db
      .prepare(
        `SELECT s.limit_kph AS limitKph, ${this.hasDirection ? 's.direction' : '0'} AS direction,
                s.geom AS geom
           FROM speed_rtree r JOIN speed_segment s ON s.id = r.id
          WHERE r.min_lng <= ? AND r.max_lng >= ? AND r.min_lat <= ? AND r.max_lat >= ?`,
      )
      .all(maxLng, minLng, maxLat, minLat) as {
      limitKph: number;
      direction: number;
      geom: string;
    }[];

    const out: NvdbSpeedSegment[] = [];
    for (const row of rows) {
      let coords: unknown;
      try {
        coords = JSON.parse(row.geom);
      } catch {
        continue;
      }
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const points: LatLng[] = [];
      for (const c of coords) {
        if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
          points.push({ lat: c[0], lng: c[1] });
        }
      }
      if (points.length >= 2 && typeof row.limitKph === 'number' && row.limitKph > 0) {
        out.push({
          limitKph: row.limitKph,
          points,
          direction: travelDirectionOf(row.direction),
        });
      }
    }
    return out;
  }

  /** Time-dependent limits (NVDB 721) intersecting the route corridor. */
  queryVariableSegments(sw: LatLng, ne: LatLng, padDeg = 0.001): NvdbVariableSegment[] {
    if (!this.hasVariable) return [];
    const rows = this.db
      .prepare(
        `SELECT s.limit_kph AS limitKph, s.kind AS kind, s.direction AS direction,
                s.date_from AS dateFrom, s.date_to AS dateTo, s.time_from AS timeFrom,
                s.time_to AS timeTo, s.weekdays AS weekdays, s.note AS note, s.geom AS geom
           FROM variable_speed_rtree r JOIN variable_speed_segment s ON s.id = r.id
          WHERE r.min_lng <= ? AND r.max_lng >= ? AND r.min_lat <= ? AND r.max_lat >= ?`,
      )
      .all(ne.lng + padDeg, sw.lng - padDeg, ne.lat + padDeg, sw.lat - padDeg) as (Parameters<
      typeof variableRuleFromRow
    >[0] & { direction: number; geom: string })[];
    const out: NvdbVariableSegment[] = [];
    for (const row of rows) {
      const rule = variableRuleFromRow(row);
      let coords: unknown;
      try {
        coords = JSON.parse(row.geom);
      } catch {
        continue;
      }
      if (!rule || !Array.isArray(coords)) continue;
      const points: LatLng[] = [];
      for (const c of coords) {
        if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
          points.push({ lat: c[0], lng: c[1] });
        }
      }
      if (points.length >= 2) {
        out.push({ rule, points, direction: travelDirectionOf(row.direction) });
      }
    }
    return out;
  }

  /** Dedicated turn-lane stretches intersecting the route corridor. */
  queryLaneSegments(sw: LatLng, ne: LatLng, padDeg = 0.001): NvdbLaneSegment[] {
    if (!this.hasLanes) return [];
    const rows = this.db
      .prepare(
        `SELECT s.field_codes AS fieldCodes, s.geom AS geom
           FROM lane_rtree r JOIN lane_segment s ON s.id = r.id
          WHERE r.min_lng <= ? AND r.max_lng >= ? AND r.min_lat <= ? AND r.max_lat >= ?`,
      )
      .all(ne.lng + padDeg, sw.lng - padDeg, ne.lat + padDeg, sw.lat - padDeg) as {
      fieldCodes: string;
      geom: string;
    }[];
    const out: NvdbLaneSegment[] = [];
    for (const row of rows) {
      let coords: unknown;
      try {
        coords = JSON.parse(row.geom);
      } catch {
        continue;
      }
      if (!Array.isArray(coords) || coords.length < 2 || typeof row.fieldCodes !== 'string') {
        continue;
      }
      const points = coords.flatMap((coord): LatLng[] =>
        Array.isArray(coord) && typeof coord[0] === 'number' && typeof coord[1] === 'number'
          ? [{ lat: coord[0], lng: coord[1] }]
          : [],
      );
      const fieldCodes = row.fieldCodes
        .split('#')
        .map((code) => code.trim())
        .filter(Boolean);
      if (points.length >= 2 && fieldCodes.length >= 2) out.push({ fieldCodes, points });
    }
    return out;
  }

  /** ATK point cameras whose position falls inside `[sw, ne]` padded by `padDeg`. */
  queryCameraPoints(sw: LatLng, ne: LatLng, padDeg = 0.001): NvdbCameraPoint[] {
    if (!this.hasCameras) return [];
    const rows = this.db
      .prepare(
        `SELECT c.name AS name, c.bearing_deg AS bearingDeg, c.lat AS lat, c.lng AS lng
           FROM camera_point_rtree r JOIN camera_point c ON c.id = r.id
          WHERE r.min_lng <= ? AND r.max_lng >= ? AND r.min_lat <= ? AND r.max_lat >= ?`,
      )
      .all(ne.lng + padDeg, sw.lng - padDeg, ne.lat + padDeg, sw.lat - padDeg) as {
      name: string | null;
      bearingDeg: number | null;
      lat: number;
      lng: number;
    }[];
    return rows
      .filter((r) => typeof r.lat === 'number' && typeof r.lng === 'number')
      .map((r) => ({
        lat: r.lat,
        lng: r.lng,
        bearingDeg: typeof r.bearingDeg === 'number' ? r.bearingDeg : null,
        name: typeof r.name === 'string' && r.name.length > 0 ? r.name : null,
      }));
  }

  /**
   * ATK average-speed sections whose bounding box intersects `[sw, ne]`. The
   * geometry comes back in the controlled travel direction — the pipeline
   * already flipped it, so the conflation only has to check traversal order.
   */
  queryCameraSections(sw: LatLng, ne: LatLng, padDeg = 0.001): NvdbCameraSection[] {
    if (!this.hasCameras) return [];
    const rows = this.db
      .prepare(
        `SELECT c.name AS name, c.geom AS geom
           FROM camera_section_rtree r JOIN camera_section c ON c.id = r.id
          WHERE r.min_lng <= ? AND r.max_lng >= ? AND r.min_lat <= ? AND r.max_lat >= ?`,
      )
      .all(ne.lng + padDeg, sw.lng - padDeg, ne.lat + padDeg, sw.lat - padDeg) as {
      name: string | null;
      geom: string;
    }[];

    const out: NvdbCameraSection[] = [];
    for (const row of rows) {
      let coords: unknown;
      try {
        coords = JSON.parse(row.geom);
      } catch {
        continue;
      }
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const points: LatLng[] = [];
      for (const c of coords) {
        if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
          points.push({ lat: c[0], lng: c[1] });
        }
      }
      if (points.length >= 2) {
        out.push({
          name: typeof row.name === 'string' && row.name.length > 0 ? row.name : null,
          points,
        });
      }
    }
    return out;
  }

  close(): void {
    this.db.close();
  }
}
