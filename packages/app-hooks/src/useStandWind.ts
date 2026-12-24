import type { WeatherForecast } from '@atlas/conditions';
import { standScentExposure, type LatLng, type StandGeometry, tr } from '@atlas/core';
import { useEffect, useState } from 'react';

const HOUR_MS = 3_600_000;

export function useStandWind(origin: string, at: LatLng, stand: StandGeometry) {
  const lat = at.lat.toFixed(4);
  const lng = at.lng.toFixed(4);
  const url = `${origin}/api/weather?lat=${lat}&lon=${lng}`;
  const [answer, setAnswer] = useState<{ url: string; forecast: WeatherForecast | null }>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let cancelled = false;
    const request = async () => {
      const forecast = await fetch(url, { signal: AbortSignal.timeout(8_000) })
        .then((res) => (res.ok ? (res.json() as Promise<WeatherForecast>) : null))
        .catch(() => null);
      if (!cancelled) {
        setAnswer({ url, forecast });
        setNow(Date.now());
      }
    };
    void request();
    const timer = setInterval(() => {
      setNow(Date.now());
      void request();
    }, 15 * 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [url]);

  if (answer?.url !== url) return { detail: tr('Reading the wind forecast…') };
  const step = answer.forecast?.series.find(({ time }) => {
    const start = Date.parse(time);
    // Forecasts commonly start on the next whole hour.
    return Math.abs(start - now) < HOUR_MS;
  });
  if (step?.windSpeed === 0) return { detail: tr('Calm forecast. Wind direction is unavailable.') };
  const scent = standScentExposure(stand, step?.windFromDir);
  if (!step || !scent) return { detail: tr('Current wind forecast unavailable.') };
  const label = { good: tr('Wind clean'), crosswind: tr('Crosswind'), blown: tr('Blown out') }[
    scent.verdict
  ];
  const time = new Date(step.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return {
    detail: tr('{label} · {time} forecast. {detail}', { label, time, detail: scent.detail }),
  };
}
