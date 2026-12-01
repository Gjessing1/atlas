import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { StatusRegistry } from './status.js';
import { registerPlaceContentApi } from './place-content-api.js';

describe('place content API', () => {
  it('returns matching, attributed summaries from both Wikimedia projects', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const project = new URL(String(input)).hostname.includes('wikivoyage')
        ? 'Wikivoyage'
        : 'Wikipedia';
      return new Response(
        JSON.stringify({
          query: {
            pages: [
              {
                title: 'Preikestolen',
                extract: `${project} describes the cliff.`,
                fullurl: `https://example.test/${project}`,
                coordinates: [{ lat: 58.9864, lon: 6.1904 }],
              },
            ],
          },
        }),
      );
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    const response = await app.inject({
      url: '/api/place-content?name=Preikestolen&lat=58.9864&lon=6.1904&lang=no',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().content).toEqual([
      {
        source: 'wikipedia',
        title: 'Preikestolen',
        extract: 'Wikipedia describes the cliff.',
        url: 'https://example.test/Wikipedia',
        language: 'no',
      },
      {
        source: 'wikivoyage',
        title: 'Preikestolen',
        extract: 'Wikivoyage describes the cliff.',
        url: 'https://example.test/Wikivoyage',
        // Wikivoyage has no Norwegian edition, so that project skips straight
        // to English rather than following no.wikivoyage.org's redirect.
        language: 'en',
      },
    ]);
    expect(fetchImpl.mock.calls.some((call) => String(call[0]).includes('no.wikivoyage.org'))).toBe(
      false,
    );
    await app.close();
  });

  it('falls back to the local language where English describes nothing', async () => {
    const hosts: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      hosts.push(url.hostname);
      if (!url.hostname.startsWith('no.')) return new Response('{}');
      return new Response(
        JSON.stringify({
          query: {
            pages: [
              {
                title: 'Rondvassbu',
                extract: 'Turisthytte i Rondane.',
                fullurl: 'https://no.wikipedia.org/wiki/Rondvassbu',
                coordinates: [{ lat: 61.7167, lon: 9.75 }],
              },
            ],
          },
        }),
      );
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    // An English-language phone standing at a Norwegian mountain hut: the hut
    // is described only on no.wikipedia, which is the whole point.
    const response = await app.inject({
      url: '/api/place-content?name=Rondvassbu&lat=61.7167&lon=9.75&lang=en-GB',
    });

    expect(hosts[0]).toBe('en.wikipedia.org');
    expect(hosts).toContain('no.wikipedia.org');
    expect(response.json().content).toHaveLength(1);
    expect(response.json().content[0]).toMatchObject({
      title: 'Rondvassbu',
      language: 'no',
    });
    await app.close();
  });

  it('keeps looking past an edition that only knows the surrounding place', async () => {
    // Asker rådhus: every large edition has an article on the municipality
    // "Asker", only the Norwegian one describes the town hall. Answering with
    // the first edition that matched *anything* handed readers the municipality.
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.hostname.startsWith('en.wikipedia')) {
        return new Response(
          JSON.stringify({
            query: {
              pages: [
                {
                  title: 'Asker',
                  extract: 'A municipality in Akershus.',
                  fullurl: 'https://en.wikipedia.org/wiki/Asker',
                  coordinates: [{ lat: 59.8353, lon: 10.435 }],
                },
              ],
            },
          }),
        );
      }
      if (url.hostname.startsWith('no.wikipedia')) {
        return new Response(
          JSON.stringify({
            query: {
              pages: [
                {
                  title: 'Asker rådhus',
                  extract: 'Rådhus for Asker kommune.',
                  fullurl: 'https://no.wikipedia.org/wiki/Asker_rådhus',
                  coordinates: [{ lat: 59.8371, lon: 10.4362 }],
                },
              ],
            },
          }),
        );
      }
      return new Response('{}');
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    const response = await app.inject({
      url: '/api/place-content?name=Asker%20r%C3%A5dhus&lat=59.8371&lon=10.4362&lang=en',
    });

    expect(response.json().content).toHaveLength(1);
    expect(response.json().content[0]).toMatchObject({
      title: 'Asker rådhus',
      language: 'no',
    });
    await app.close();
  });

  it('still answers with the surrounding place when nothing names the POI', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      new URL(String(input)).hostname.startsWith('en.wikipedia')
        ? new Response(
            JSON.stringify({
              query: {
                pages: [
                  {
                    title: 'Asker',
                    extract: 'A municipality in Akershus.',
                    fullurl: 'https://en.wikipedia.org/wiki/Asker',
                    coordinates: [{ lat: 59.8353, lon: 10.435 }],
                  },
                ],
              },
            }),
          )
        : new Response('{}'),
    );
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    const response = await app.inject({
      url: '/api/place-content?name=Asker%20r%C3%A5dhus&lat=59.8371&lon=10.4362&lang=en',
    });

    // A broader article beats a blank card — it just must not pre-empt a better
    // one, which is what the previous test proves.
    expect(response.json().content[0]).toMatchObject({ title: 'Asker', language: 'en' });
    await app.close();
  });

  it('asks for a card-sized lead photo and passes it through', async () => {
    const requested: URL[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      requested.push(url);
      if (url.hostname.includes('wikivoyage')) return new Response('{}');
      return new Response(
        JSON.stringify({
          query: {
            pages: [
              {
                title: 'Nidarosdomen',
                extract: 'The cathedral in Trondheim.',
                fullurl: 'https://no.wikipedia.org/wiki/Nidarosdomen',
                coordinates: [{ lat: 63.4267, lon: 10.3969 }],
                thumbnail: {
                  source: 'https://upload.wikimedia.org/a/b.jpg',
                  width: 640,
                  height: 747,
                },
              },
            ],
          },
        }),
      );
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl });
    const response = await app.inject({
      url: '/api/place-content?name=Nidarosdomen&lat=63.4267&lon=10.3969&lang=no',
    });
    expect(response.json().content[0].image).toEqual({
      url: 'https://upload.wikimedia.org/a/b.jpg',
      width: 640,
      height: 747,
    });
    expect(requested[0]!.searchParams.get('prop')).toContain('pageimages');
    expect(requested[0]!.searchParams.get('pithumbsize')).toBe('640');
    await app.close();
  });

  it('leaves the image out when the article has none', async () => {
    const app = Fastify();
    registerPlaceContentApi(app, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            query: {
              pages: [
                {
                  title: 'Trolltunga',
                  extract: 'A rock formation.',
                  fullurl: 'https://en.wikipedia.org/wiki/Trolltunga',
                  coordinates: [{ lat: 60.124, lon: 6.74 }],
                },
              ],
            },
          }),
        ),
    });
    const response = await app.inject({
      url: '/api/place-content?name=Trolltunga&lat=60.124&lon=6.74',
    });
    expect(response.json().content[0]).not.toHaveProperty('image');
    await app.close();
  });

  it('treats missing upstream articles as an empty normal response', async () => {
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl: async () => new Response('{}') });
    const response = await app.inject({
      url: '/api/place-content?name=Nowhere&lat=60&lon=10',
    });
    expect(response.json()).toEqual({ content: [] });
    await app.close();
  });

  it('falls back to English when the device language has no matching article', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (!url.hostname.startsWith('en.')) return new Response('{}');
      return new Response(
        JSON.stringify({
          query: {
            pages: [
              {
                title: 'Trolltunga',
                extract: 'A rock formation above Ringedalsvatnet.',
                fullurl: 'https://en.wikipedia.org/wiki/Trolltunga',
                coordinates: [{ lat: 60.124, lon: 6.74 }],
              },
            ],
          },
        }),
      );
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl });
    const response = await app.inject({
      url: '/api/place-content?name=Trolltunga&lat=60.124&lon=6.74&lang=de',
    });

    expect(response.json().content).toHaveLength(2);
    expect(response.json().content[0].language).toBe('en');
    await app.close();
  });
});

describe('nearby place content', () => {
  const nearbyPages = {
    query: {
      pages: [
        {
          title: 'Asker stasjon',
          extract: 'The station opened in 1872.',
          fullurl: 'https://no.wikipedia.org/wiki/Asker_stasjon',
          coordinates: [{ lat: 59.8337, lon: 10.4345 }],
          thumbnail: { source: 'https://upload.example/station.jpg', width: 160, height: 90 },
        },
        {
          title: 'Asker sentrum',
          extract: 'The centre of Asker.',
          fullurl: 'https://no.wikipedia.org/wiki/Asker_sentrum',
          coordinates: [{ lat: 59.8353, lon: 10.435 }],
        },
        // No extract: a row with nothing to read is not offered.
        {
          title: 'Askerbrua',
          fullurl: 'https://no.wikipedia.org/wiki/Askerbrua',
          coordinates: [{ lat: 59.834, lon: 10.436 }],
        },
      ],
    },
  };

  it('lists described places around a point, nearest first', async () => {
    const asked: URL[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      asked.push(new URL(String(input)));
      return new Response(JSON.stringify(nearbyPages));
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    const response = await app.inject({
      url: '/api/place-content/nearby?lat=59.8336&lon=10.4348&lang=nb&radius=1500',
    });

    expect(response.statusCode).toBe(200);
    const places = response.json().places as { title: string; distanceM: number }[];
    expect(places.map((p) => p.title)).toEqual(['Asker stasjon', 'Asker sentrum']);
    expect(places[0]!.distanceM).toBeLessThan(places[1]!.distanceM);
    // Norwegian Bokmål is `no` on Wikipedia, and the radius rides along.
    expect(asked[0]!.hostname).toBe('no.wikipedia.org');
    expect(asked[0]!.searchParams.get('ggsradius')).toBe('1500');
    expect(asked[0]!.searchParams.get('generator')).toBe('geosearch');
    await app.close();
  });

  it('falls back to English where the local Wikipedia describes nothing', async () => {
    const hosts: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      hosts.push(url.hostname);
      if (url.hostname.startsWith('no.')) return new Response(JSON.stringify({ query: {} }));
      return new Response(JSON.stringify(nearbyPages));
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    const response = await app.inject({
      url: '/api/place-content/nearby?lat=59.8336&lon=10.4348&lang=no',
    });

    expect(hosts).toEqual(['no.wikipedia.org', 'en.wikipedia.org']);
    expect(response.json().places).toHaveLength(2);
    expect(response.json().places[0].language).toBe('en');
    await app.close();
  });

  it('merges the local edition into the reader’s, without listing a place twice', async () => {
    const asked: URL[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      asked.push(url);
      if (url.hostname.startsWith('en.')) {
        return new Response(
          JSON.stringify({
            query: {
              pages: [
                {
                  title: 'Asker Station',
                  extract: 'A railway station.',
                  fullurl: 'https://en.wikipedia.org/wiki/Asker_Station',
                  coordinates: [{ lat: 59.8337, lon: 10.4345 }],
                },
              ],
            },
          }),
        );
      }
      return new Response(
        JSON.stringify({
          query: {
            pages: [
              // The same station under its Norwegian name: one row, not two.
              {
                title: 'Asker stasjon',
                extract: 'Stasjonen ble åpnet i 1872.',
                fullurl: 'https://no.wikipedia.org/wiki/Asker_stasjon',
                coordinates: [{ lat: 59.8337, lon: 10.4345 }],
                langlinks: [{ lang: 'en', title: 'Asker Station' }],
              },
              // Described in Norwegian only — the richness English cannot give.
              {
                title: 'Asker kirke',
                extract: 'Kirke fra 1100-tallet.',
                fullurl: 'https://no.wikipedia.org/wiki/Asker_kirke',
                coordinates: [{ lat: 59.8353, lon: 10.435 }],
              },
            ],
          },
        }),
      );
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    const response = await app.inject({
      url: '/api/place-content/nearby?lat=59.8336&lon=10.4348&lang=en',
    });

    const places = response.json().places as { title: string; language: string }[];
    expect(asked.map((url) => url.hostname)).toEqual(['en.wikipedia.org', 'no.wikipedia.org']);
    // Only the second (merged-in) edition is asked for counterpart titles.
    expect(asked[0]!.searchParams.get('lllang')).toBeNull();
    expect(asked[1]!.searchParams.get('lllang')).toBe('en');
    expect(places.map((p) => p.title)).toEqual(['Asker Station', 'Asker kirke']);
    expect(places.map((p) => p.language)).toEqual(['en', 'no']);
    await app.close();
  });

  it('rejects a request without a position', async () => {
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl: vi.fn<typeof fetch>(), userAgent: 'Atlas test' });
    expect((await app.inject({ url: '/api/place-content/nearby?lat=91&lon=10' })).statusCode).toBe(
      400,
    );
    await app.close();
  });
});

describe('nearby photos', () => {
  it('returns credited Commons thumbnails, nearest first', async () => {
    const asked: URL[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      asked.push(new URL(String(input)));
      return new Response(
        JSON.stringify({
          query: {
            pages: [
              {
                title: 'File:Far away.jpg',
                coordinates: [{ lat: 59.84, lon: 10.44 }],
                imageinfo: [
                  {
                    thumburl: 'https://upload.example/far.jpg',
                    thumbwidth: 480,
                    thumbheight: 320,
                    descriptionurl: 'https://commons.example/far',
                    extmetadata: {
                      Artist: { value: '<a href="x">Ola Nordmann</a>' },
                      LicenseShortName: { value: 'CC BY-SA 4.0' },
                    },
                  },
                ],
              },
              {
                title: 'File:Right here.jpg',
                coordinates: [{ lat: 59.8337, lon: 10.4349 }],
                imageinfo: [
                  {
                    thumburl: 'https://upload.example/here.jpg',
                    thumbwidth: 480,
                    thumbheight: 640,
                    descriptionurl: 'https://commons.example/here',
                  },
                ],
              },
              // No usable thumbnail: dropped rather than rendered broken.
              { title: 'File:Broken.jpg', imageinfo: [{ descriptionurl: 'https://x' }] },
            ],
          },
        }),
      );
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    const response = await app.inject({ url: '/api/place-photos?lat=59.8336&lon=10.4348' });

    expect(response.statusCode).toBe(200);
    const photos = response.json().photos as { title: string; credit?: string }[];
    expect(photos.map((p) => p.title)).toEqual(['Right here', 'Far away']);
    expect(photos[1]!.credit).toBe('Ola Nordmann · CC BY-SA 4.0');
    expect(asked[0]!.hostname).toBe('commons.wikimedia.org');
    expect(asked[0]!.searchParams.get('ggsnamespace')).toBe('6');
    await app.close();
  });

  it('answers with an empty strip when Commons is unreachable', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error('offline');
    });
    const app = Fastify();
    registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
    const response = await app.inject({ url: '/api/place-photos?lat=59.8336&lon=10.4348' });
    expect(response.statusCode).toBe(200);
    expect(response.json().photos).toEqual([]);
    await app.close();
  });

  describe('satellite content', () => {
    /** Wikidata search → entities → one Wikipedia page, as the live chain answers. */
    const wikimedia = (opts: { search?: string[]; failSearch?: number } = {}) =>
      vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input));
        const p = url.searchParams;
        if (url.hostname === 'www.wikidata.org' && p.get('list') === 'search') {
          if (opts.failSearch) return new Response('', { status: opts.failSearch });
          const hit = p.get('srsearch') === 'haswbstatement:P377=25544';
          return Response.json({
            query: {
              search: hit ? (opts.search ?? ['Q331785', 'Q25271']).map((title) => ({ title })) : [],
            },
          });
        }
        if (url.hostname === 'www.wikidata.org' && p.get('action') === 'wbgetentities') {
          return Response.json({
            entities: {
              Q331785: { id: 'Q331785', sitelinks: { enwiki: { title: 'Zarya (ISS module)' } } },
              Q25271: {
                id: 'Q25271',
                sitelinks: {
                  enwiki: { title: 'International Space Station' },
                  nowiki: { title: 'Den internasjonale romstasjonen' },
                  dewiki: { title: 'Internationale Raumstation' },
                },
              },
            },
          });
        }
        return Response.json({
          query: {
            pages: [
              {
                title: p.get('titles'),
                extract: `${p.get('titles')} is in orbit.`,
                fullurl: `https://${url.hostname}/wiki/x`,
              },
            ],
          },
        });
      });

    it('finds the article through the catalogue number, never the name', async () => {
      const fetchImpl = wikimedia();
      const app = Fastify();
      registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
      const response = await app.inject({
        url: '/api/satellite-content?norad=25544&cospar=1998-067A&lang=nb-NO&lat=59.91&lon=10.75',
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().content).toEqual([
        {
          source: 'wikipedia',
          title: 'Den internasjonale romstasjonen',
          extract: 'Den internasjonale romstasjonen is in orbit.',
          url: 'https://no.wikipedia.org/wiki/x',
          language: 'no',
        },
      ]);
      const asked = fetchImpl.mock.calls.map(([input]) => new URL(String(input)));
      expect(asked[0]!.searchParams.get('srsearch')).toBe('haswbstatement:P377=25544');
      expect(asked.some((url) => /ISS|ZARYA/.test(url.search))).toBe(false);

      // Remembered: the second tap costs Wikimedia nothing.
      await app.inject({
        url: '/api/satellite-content?norad=25544&cospar=1998-067A&lang=nb-NO&lat=59.91&lon=10.75',
      });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      await app.close();
    });

    it('answers nothing — and remembers it — for an object with no item', async () => {
      const fetchImpl = wikimedia();
      const app = Fastify();
      registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
      const url = '/api/satellite-content?norad=44713&cospar=2019-074A&lang=en';
      expect((await app.inject({ url })).json()).toEqual({ content: [] });
      await app.inject({ url });
      // One P377 and one P247 search, once.
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await app.close();
    });

    it('does not remember a Wikimedia failure as "no article"', async () => {
      const fetchImpl = wikimedia({ failSearch: 500 });
      const app = Fastify();
      registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test' });
      const url = '/api/satellite-content?norad=25544&lang=en';
      expect((await app.inject({ url })).json()).toEqual({ content: [] });
      await app.inject({ url });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await app.close();
    });

    it('rests Wikidata after a 503 instead of asking again per tap', async () => {
      const fetchImpl = wikimedia({ failSearch: 503 });
      const status = new StatusRegistry();
      const app = Fastify();
      registerPlaceContentApi(app, { fetchImpl, userAgent: 'Atlas test', status });
      const url = '/api/satellite-content?norad=25544&lang=en';
      expect((await app.inject({ url })).json()).toEqual({ content: [] });
      expect((await app.inject({ url })).json()).toEqual({ content: [] });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(status.toStatus()[0]!.message).toMatch(
        /^www\.wikidata\.org: HTTP 503; backing off \d+ s$/,
      );
      await app.close();
    });

    it('rejects a request with no usable catalogue number', async () => {
      const app = Fastify();
      registerPlaceContentApi(app, { fetchImpl: wikimedia(), userAgent: 'Atlas test' });
      expect((await app.inject({ url: '/api/satellite-content?norad=ISS' })).statusCode).toBe(400);
      await app.close();
    });
  });
});
