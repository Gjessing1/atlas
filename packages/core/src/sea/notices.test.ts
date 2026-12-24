import { describe, expect, it } from 'vitest';

import {
  efsNotice,
  navcoNotices,
  noticeEnded,
  noticePeriod,
  noticePeriodWords,
  reportsLightFault,
  seaNoticeFeatures,
  seaNoticesGap,
  seaNoticesIdentify,
  type SeaNotice,
} from './notices.js';

const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const points = (...coordinates: number[][]) => ({ type: 'MultiPoint', coordinates });

const notice = (over: Partial<SeaNotice> = {}): SeaNotice => ({
  id: 'efs-1',
  kind: 'temporary',
  title: 'Cable work',
  text: 'Cable work.',
  ref: 'Efs notice 1',
  publishedAt: day('2026-12-01'),
  geometry: { type: 'MultiPoint', coordinates: [[10, 59]] },
  ...over,
});

describe('noticePeriod', () => {
  const words = (line: string) => {
    const { startsAt, endsAt } = noticePeriod(`Something.\nPeriod: ${line}\nChart: 1`);
    return [startsAt, endsAt].map((ms) =>
      ms === undefined ? '-' : new Date(ms).toISOString().slice(0, 10),
    );
  };

  it.each([
    ['1 December 2026 - 15 January 2027', '2026-12-01', '2027-01-15'],
    ['1 - 15 December 2026', '2026-12-01', '2026-12-15'],
    ['September - October 2026', '2026-09-01', '2026-10-31'],
    ['Until 25 December 2026', '-', '2026-12-25'],
    ['Until the end of March 2027', '-', '2027-03-31'],
    ['17 Mai 2026', '2026-05-17', '2026-05-17'],
  ])('reads %s', (line, from, to) => {
    expect(words(line)).toEqual([from, to]);
  });

  it.each(['Indefinitely', 'By the end of 2027', 'Until arrival of the new light'])(
    'leaves %s open rather than guess an end',
    (line) => {
      expect(words(line)[1]).toBe('-');
    },
  );

  it('takes the widest of several periods, and no end when one has none', () => {
    const both = noticePeriod('Period: 1 May 2026 - 2 May 2026\nPeriod: 5 May 2026 - 9 May 2026');
    expect(new Date(both.startsAt!).toISOString()).toMatch(/^2026-05-01/);
    expect(new Date(both.endsAt!).toISOString()).toMatch(/^2026-05-09/);
    expect(noticePeriod('Period: 1 May 2026 - 2 May 2026\nPeriod: Indefinitely')).toEqual({});
  });
});

describe('efsNotice', () => {
  it('uses the English half of a temporary notice', () => {
    const n = efsNotice('temporary_notices', {
      geometry: points([11.964833, 66.134667]),
      properties: {
        notice_id: 39875,
        active: true,
        full_text:
          "39875. * (T) Sør- Helgeland. Djupna. Sandsundvær. Jernstang havarert. Sandsundvær jernstang i følgende posisjon er havarert: WGS84 DATUM 66° 08.08' N, 11° 57.89' E Kart: 58. (Kystverket N, 27. oktober 2011). * (T) Sør- Helgeland. Djupna. Sandsundvær. Iron pole. Sandsundvær iron pole in the following position has been damaged: WGS84 DATUM 66° 08.08' N, 11° 57.89' E Chart: 58.",
        header_eng: '* (P) Sør- Helgeland. Djupna. Sandsundvær. Iron pole.',
        efs_edition_url: 'https://kartverket.no/efs.pdf',
        efs_release_date: '2011-11-15',
      },
    })!;
    expect(n.title).toBe('Djupna. Sandsundvær. Iron pole');
    expect(n.text).toBe(
      "Sandsundvær iron pole in the following position has been damaged: 66° 08.08' N, 11° 57.89' E\nChart: 58.",
    );
    expect(n).toMatchObject({ id: 'efs-39875', kind: 'temporary', ref: 'Efs notice 39875' });
    expect(n.geometry).toEqual({ type: 'MultiPoint', coordinates: [[11.964833, 66.134667]] });
  });

  it('never reads the drafts that lag the published text', () => {
    const n = efsNotice('temporary_notices', {
      geometry: points([10, 59]),
      properties: {
        notice_id: 83470,
        full_text: '83470. * (T) Oslo. Cable work. Period: 1 December 2026 - 15 January 2027 Chart: 4.', // prettier-ignore
        header_eng: '* (T) Oslo. Cable work.',
        main_text_eng: 'Period: 1 December 2026 - 25 December 2026',
        efs_release_date: '2026-12-01',
      },
    })!;
    expect(new Date(n.endsAt!).toISOString()).toMatch(/^2027-01-15/);
  });

  it('draws each firing area from the corners in its table cell', () => {
    const cell = (name: string, w: number) =>
      `&lt;td&gt;${name} 60° 08.0' N, 0${w}° 00.0' E 60° 08.0' N, 0${w}° 52.0' E 59° 55.0' N, 0${w}° 52.0' E&lt;/td&gt;`;
    const n = efsNotice('gunnery_exercises', {
      geometry: points([4, 60.13], [4.86, 60.13]),
      properties: {
        notice_id: 4383,
        main_text_html:
          '&lt;h3&gt;* Hordaland. Stolmen. Skyteøvingar.&lt;/h3&gt;&lt;blockquote&gt;&lt;h3&gt;* Hordaland. Stolmen. Gunnery exercises.&lt;/h3&gt;&lt;table&gt;&lt;tr&gt;' +
          cell('END205', 4) +
          cell('END206', 5) +
          '&lt;/tr&gt;&lt;/table&gt;&lt;/blockquote&gt;',
        efs_release_date: '2026-12-15',
      },
    })!;
    expect(n.title).toBe('Stolmen. Gunnery exercises');
    expect(n.geometry.type).toBe('MultiPolygon');
    expect(n.geometry.coordinates).toHaveLength(2);
  });

  it('turns a radius into a circle and numbered corners into an area', () => {
    const made = (body: string, ...at: number[][]) =>
      efsNotice('temporary_notices', {
        geometry: points(...at),
        properties: {
          notice_id: 1,
          full_text: `1. * (T) Oslo. Work. ${body}`,
          header_eng: '* (T) Oslo. Work.',
          efs_release_date: '2026-12-15',
        },
      })!.geometry;
    const circle = made('Keep clear within a radius of 500 m.', [10, 59]);
    expect(circle.type).toBe('MultiPolygon');
    const north = Math.max(...(circle.coordinates as number[][][][])[0]![0]!.map((c) => c[1]!));
    expect((north - 59) * 111_195).toBeCloseTo(500, -1);
    expect(
      made('Precautionary area: (1) here (2) there (3) yonder', [10, 59], [10.1, 59], [10, 59.1])
        .type,
    ).toBe('MultiPolygon');
    expect(made('Buoys missing.', [10, 59], [10.1, 59], [10, 59.1]).type).toBe('MultiPoint');
  });

  it('skips what is withdrawn, unplaced or of an unknown kind', () => {
    const properties = {
      notice_id: 1,
      full_text: '1. * (T) Oslo. Work.',
      header_eng: '* (T) Oslo. Work.',
      efs_release_date: '2026-12-15',
    };
    const geometry = points([10, 59]);
    expect(efsNotice('temporary_notices', { geometry, properties })).not.toBeNull();
    expect(
      efsNotice('temporary_notices', { geometry, properties: { ...properties, active: false } }),
    ).toBeNull();
    expect(efsNotice('temporary_notices', { geometry: null, properties })).toBeNull();
    expect(efsNotice('somethingelse', { geometry, properties })).toBeNull();
  });
});

describe('navcoNotices', () => {
  const row = (nr: number, english: string) =>
    `<tr><td width="4%">2026</td><td width="3%">${nr}</td><td>11.12.2026 09:07 UTC</td><td>NORSK</td><td>${english}</td></tr>`;

  it('reads the page and names warnings that give no position', () => {
    const { notices, rows, unplaced } = navcoNotices(
      `<table>${row(489, 'TROMS&#216; BRU LIGHTS 69-39.07N 018-58.73E ARE UNRELIABLE.')}${row(490, 'GPS JAMMING IN THE BARENTS SEA.')}</table>`,
    );
    expect(rows).toBe(2);
    expect(unplaced).toEqual(['GPS JAMMING IN THE BARENTS SEA.']);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      id: 'navco-489/2026',
      kind: 'warning',
      title: 'Tromsø bru lights are unreliable',
      ref: 'Navco 489/26',
      publishedAt: Date.UTC(2026, 11, 11, 9, 7),
    });
    expect(notices[0]!.geometry.coordinates).toEqual([[18.978833, 69.651167]]);
  });

  it('finds no rows on a page that has changed', () => {
    expect(navcoNotices('<html><p>Under maintenance</p></html>').rows).toBe(0);
  });
});

describe('what a notice says about itself', () => {
  const now = day('2026-12-24');

  it('says a period has ended without hiding the notice', () => {
    const over = notice({ endsAt: day('2026-12-20') });
    expect(noticeEnded(over, now)).toBe(true);
    expect(noticePeriodWords(over, now)).toBe('Its period ended 20 Dec 2026, not withdrawn yet');
    expect(noticePeriodWords(notice({ startsAt: day('2027-02-01') }), now)).toBe('From 1 Feb 2027');
    expect(noticePeriodWords(notice(), now)).toBeNull();
  });

  it('reports a light only from warnings in force', () => {
    const text = 'GRIP LIGHTHOUSE IS UNLIT.';
    expect(reportsLightFault(notice({ kind: 'warning', text }), now)).toBe('Unlit');
    expect(reportsLightFault(notice({ text: 'Lights are unreliable.' }), now)).toBe('Unreliable');
    expect(reportsLightFault(notice({ kind: 'preliminary', text }), now)).toBeNull();
    expect(reportsLightFault(notice({ text, endsAt: day('2026-12-20') }), now)).toBeNull();
  });

  it('gives an area a point to find it by', () => {
    const area = notice({
      geometry: {
        type: 'MultiPolygon',
        coordinates: [[[[10, 59], [11, 59], [11, 60], [10, 60], [10, 59]]]], // prettier-ignore
      },
    });
    const features = seaNoticeFeatures(area);
    expect(features.map((f) => f.properties['shape'])).toEqual(['area', 'point']);
    expect(features[1]!.geometry.coordinates).toEqual([[10.5, 59.5]]);
    expect(seaNoticeFeatures(notice())).toHaveLength(1);
  });

  it('answers a tap once per notice, warnings first', () => {
    const [soft] = seaNoticeFeatures(notice());
    const [hard] = seaNoticeFeatures(notice({ id: 'navco-1', kind: 'warning', title: 'Wreck' }));
    const groups = seaNoticesIdentify([soft!.properties, hard!.properties, soft!.properties], now);
    expect(groups.map((g) => g.title)).toEqual(['Wreck', 'Cable work']);
    expect(groups[1]!.properties['Source']).toBe('Efs notice 1, 1 Dec 2026');
  });

  it('says which source is silent or old, and lets corrections be a day old', () => {
    const hours = (n: number) => now - n * 3_600_000;
    expect(
      seaNoticesGap(
        [
          { name: 'Kystverket warnings', asOf: hours(1) },
          { name: 'Kartverket corrections', asOf: hours(30) },
        ],
        now,
      ),
    ).toBeNull();
    expect(
      seaNoticesGap(
        [
          { name: 'Kystverket warnings', asOf: null },
          { name: 'Kartverket notices', asOf: hours(30) },
        ],
        now,
      ),
    ).toBe('Kystverket warnings did not answer. Kartverket notices last read 30 hours ago');
  });
});
