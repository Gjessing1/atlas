import {
  speedLimitCellsNear,
  speedLimitCellUrl,
  type LatLng,
  type SeaSpeedLimitCell,
} from '@atlas/core';
import { seaSpeedLimitAt, type SeaSpeedLimitAnswer } from '@atlas/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { SeaStore } from './useSeaNotices.js';

/** Read again this often: the register is renewed weekly on the server. */
const REFRESH_MS = 24 * 60 * 60_000;
const RETRY_MS = 30_000;
/** Those around the boat (four, nine in the far north) and the way it came. */
const MAX_CELLS = 24;

/**
 * The speed limit where the boat is, answered on the device. The cells around
 * the boat are fetched before it reaches them and kept, so losing coverage does
 * not lose the answer; where no cell is held it says so.
 */
export function useSeaSpeedLimit(
  origin: string,
  position: LatLng | null,
  enabled: boolean,
  store?: SeaStore,
): SeaSpeedLimitAnswer {
  const [cells, setCells] = useState<ReadonlyMap<string, SeaSpeedLimitCell>>(new Map());
  const fetchedAt = useRef(new Map<string, number>());
  const storeRef = useRef(store);
  storeRef.current = store;
  const [attempt, setAttempt] = useState(0);

  const wanted =
    enabled && position
      ? speedLimitCellsNear(position)
          .map(({ x, y }) => `${x}/${y}`)
          .sort()
          .join()
      : '';

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const keep = (key: string, cell: SeaSpeedLimitCell) =>
      setCells((all) => {
        const next = new Map(all);
        next.delete(key);
        next.set(key, cell);
        while (next.size > MAX_CELLS) next.delete(next.keys().next().value!);
        return next;
      });
    const load = async (key: string) => {
      const [x, y] = key.split('/').map(Number) as [number, number];
      const name = `sea-speed-limits-${x}-${y}`;
      if (!fetchedAt.current.has(key)) {
        fetchedAt.current.set(key, 0);
        const saved = await storeRef.current?.read(name).catch(() => null);
        const cell = saved ? parseCell(saved, x, y) : null;
        if (cell && fetchedAt.current.get(key) === 0) keep(key, cell);
      }
      if (Date.now() - fetchedAt.current.get(key)! < REFRESH_MS) return;
      try {
        const res = await fetch(speedLimitCellUrl(origin, { x, y }));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const cell = parseCell(text, x, y);
        if (!cell) throw new Error('not a cell');
        fetchedAt.current.set(key, Date.now());
        keep(key, cell);
        await storeRef.current?.write(name, text).catch(() => {});
      } catch {
        if (!cancelled) retry ??= setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
      }
    };
    for (const key of wanted.split(',')) void load(key);
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
  }, [origin, wanted, attempt]);

  const lat = position?.lat;
  const lng = position?.lng;
  return useMemo(
    () =>
      enabled && lat !== undefined && lng !== undefined
        ? seaSpeedLimitAt({ lat, lng }, Date.now(), cells.values())
        : { kind: 'unknown' },
    [enabled, lat, lng, cells],
  );
}

function parseCell(text: string, x: number, y: number): SeaSpeedLimitCell | null {
  try {
    const cell = JSON.parse(text) as Partial<SeaSpeedLimitCell> | null;
    return cell?.x === x && cell.y === y && Array.isArray(cell.areas) && cell.asOf
      ? (cell as SeaSpeedLimitCell)
      : null;
  } catch {
    return null;
  }
}
