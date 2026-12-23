import { describe, expect, it, vi } from 'vitest';
import { createTideReader, parseTides, tideCardRows } from './tides.js';

const forecast = `<tide><locationdata>
  <location name="Viker" code="VIK" delay="10" factor="1.01"/>
  <reflevelcode>CD</reflevelcode>
  <data type="prediction" unit="cm">
    <waterlevel value="76.9" time="2026-12-08T03:20:00+00:00" flag="high"/>
    <waterlevel time="2026-12-08T09:49:00+01:00" value="56.1" flag="low"/>
    <waterlevel value="88" time="2026-12-08T11:00:00+00:00" flag="forecast"/>
    <waterlevel value="90" time="2026-12-08T16:00:00" flag="high"/>
  </data>
</locationdata></tide>`;
const inland = '<tide><locationdata><nodata info="for langt frå kysten"/></locationdata></tide>';
const at = (iso: string) => Date.parse(iso);

describe('tide predictions', () => {
  it('uses high/low predictions relative to chart datum with explicit offsets', () => {
    expect(parseTides(forecast)).toEqual({
      station: 'Viker',
      events: [
        { kind: 'high', at: at('2026-12-08T03:20:00Z'), heightCm: 76.9 },
        { kind: 'low', at: at('2026-12-08T08:49:00Z'), heightCm: 56.1 },
      ],
    });
    expect(parseTides(forecast.replace('>CD<', '>MSL<'))).toBeNull();
    expect(parseTides('<error>Unknown location</error>')).toBeNull();
  });

  it('tells a place without tides from a service that did not answer', async () => {
    let now = at('2026-12-08T02:00:00Z');
    const onError = vi.fn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(inland))
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(async () => new Response(forecast));
    const read = createTideReader({ fetchImpl, now: () => now, userAgent: 'test', onError });
    await expect(read(61.5, 9)).resolves.toBeNull();
    await expect(read(61.5, 9)).resolves.toBeNull();
    expect(onError).not.toHaveBeenCalled();
    // One failed request, whoever waits on it, and not asked again for a minute.
    const waiting = await Promise.allSettled([read(59, 10), read(59, 10)]);
    expect(waiting.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    await expect(read(59, 10)).rejects.toThrow('offline');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    now += 61_000;
    await expect(read(59, 10)).resolves.toMatchObject({ station: 'Viker' });
  });

  it('writes the next four turns in order, in Norwegian time', () => {
    const tides = {
      station: 'Bergen',
      events: [
        { kind: 'low' as const, at: at('2026-12-23T15:07:00Z'), heightCm: 45.4 },
        { kind: 'high' as const, at: at('2026-12-23T21:21:00Z'), heightCm: 161.6 },
        { kind: 'low' as const, at: at('2026-12-24T03:29:00Z'), heightCm: 44.6 },
        { kind: 'high' as const, at: at('2026-12-24T09:50:00Z'), heightCm: 163 },
        { kind: 'low' as const, at: at('2026-12-24T16:04:00Z'), heightCm: 40 },
        { kind: 'high' as const, at: at('2026-12-24T22:20:00Z'), heightCm: 160 },
      ],
    };
    expect(Object.entries(tideCardRows(tides, at('2026-12-23T18:00:00Z')))).toEqual([
      ['Tide', 'Rising until 22:21'],
      ['Next high water', 'Wed 22:21 · 162 cm'],
      ['Next low water', 'Thu 04:29 · 45 cm'],
      ['Then high water', 'Thu 10:50 · 163 cm'],
      ['Then low water', 'Thu 17:04 · 40 cm'],
      ['Heights', 'Above chart datum, predicted from Bergen'],
    ]);
  });
});
