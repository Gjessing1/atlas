import { nextShoreTides, shoreTideLabel, type ShoreConditions } from '@atlas/potential';
import { useEffect, useState } from 'react';

export function useShoreConditions(origin: string, enabled: boolean) {
  const [reading, setReading] = useState<{ origin: string; data: ShoreConditions | null } | null>(
    null,
  );
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let request: AbortController | undefined;
    const load = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const timeout = setTimeout(() => controller.abort(), 8_000);
      let data = null;
      try {
        const response = await fetch(`${origin}/api/potential/shore/conditions`, {
          signal: controller.signal,
        });
        if (response.ok) data = (await response.json()) as ShoreConditions;
      } catch {
        // The charted shortlist can still be read from the app.
      } finally {
        clearTimeout(timeout);
      }
      if (active && request === controller) setReading({ origin, data });
    };
    setNow(Date.now());
    void load();
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    const refresh = setInterval(() => void load(), 10 * 60_000);
    return () => {
      active = false;
      request?.abort();
      clearInterval(clock);
      clearInterval(refresh);
    };
  }, [enabled, origin]);
  const result = reading?.origin === origin ? reading : null;
  const tides = result?.data?.tides;
  return {
    loading: !result,
    walks: result?.data?.walks,
    station: tides?.station,
    nextTides: tides ? nextShoreTides(tides, now).map(shoreTideLabel) : [],
  };
}
