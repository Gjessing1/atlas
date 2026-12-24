import type { SeaNoticesResponse } from '@atlas/core';
import { useEffect, useRef, useState } from 'react';

/** What a client keeps on the device: files on Android. The web leaves it out and has coverage. */
export interface SeaStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export interface SeaNoticesState {
  /** The newest list there is, however old: `sources` say when each was read. */
  notices: SeaNoticesResponse | null;
  /** The last attempt got no answer. With `notices` null, nothing is known at all. */
  failed: boolean;
}

/** Warnings are renewed by the hour. */
const REFRESH_MS = 15 * 60_000;
const RETRY_MS = 30_000;
const STORE_KEY = 'sea-notices';

/**
 * The newest list per server, shared by the planner and the boat screen: it covers
 * the whole coast, so nobody needs it twice in a quarter of an hour.
 */
const latest = new Map<string, { notices: SeaNoticesResponse; at: number }>();

function parse(text: string): SeaNoticesResponse | null {
  try {
    const body = JSON.parse(text) as Partial<SeaNoticesResponse> | null;
    return Array.isArray(body?.notices) &&
      Array.isArray(body.sources) &&
      Array.isArray(body.unplaced)
      ? (body as SeaNoticesResponse)
      : null;
  } catch {
    return null;
  }
}

/** Notices and warnings for the coast, kept current while `enabled`. */
export function useSeaNotices(origin: string, enabled: boolean, store?: SeaStore): SeaNoticesState {
  const [state, setState] = useState<SeaNoticesState>(() => ({
    notices: latest.get(origin)?.notices ?? null,
    failed: false,
  }));
  const storeRef = useRef(store);
  storeRef.current = store;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = (ms: number) => {
      if (!cancelled) timer = setTimeout(() => void load(), ms);
    };
    const show = (next: SeaNoticesState) => {
      if (!cancelled) setState(next);
    };
    const load = async () => {
      const held = latest.get(origin);
      if (held && Date.now() - held.at < REFRESH_MS) {
        show({ notices: held.notices, failed: false });
        return again(REFRESH_MS - (Date.now() - held.at));
      }
      try {
        const res = await fetch(`${origin}/api/sea/notices`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const notices = parse(text);
        if (!notices) throw new Error('not a list of notices');
        latest.set(origin, { notices, at: Date.now() });
        show({ notices, failed: false });
        await storeRef.current?.write(STORE_KEY, text).catch(() => undefined);
        again(REFRESH_MS);
      } catch {
        // The copy from last time is old, and says so by its own dates.
        const saved = held ? null : await storeRef.current?.read(STORE_KEY).catch(() => null);
        show({ notices: held?.notices ?? (saved ? parse(saved) : null), failed: true });
        again(RETRY_MS);
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [origin, enabled]);

  return state;
}
