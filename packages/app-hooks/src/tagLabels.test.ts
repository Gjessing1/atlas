import { describe, expect, it } from 'vitest';
import { parseCollectionQuery, recordMatchesQuery, tagQuery } from './collectionFilter.js';
import { searchTagOptions, tagLabeller, tagOptions } from './tagLabels.js';

const record = (...tags: string[]) => ({ name: 'x', tags });

describe('tagLabeller', () => {
  it('names a Garmin type and leaves the words around it alone', () => {
    const label = tagLabeller([
      record('garmin:1', 'kayaking_v2', 'my_trip'),
      record('garmin-course:2', 'skating_ws'),
      record('garmin:3', 'trail_running'),
    ]);
    expect(label('kayaking_v2')).toBe('Kayaking');
    expect(label('skating_ws')).toBe('Ice skating');
    expect(label('trail_running')).toBe('Trail running');
    expect(label('my_trip')).toBe('my_trip');
  });

  it('shows a word the user typed as typed, even when Garmin has the same one', () => {
    expect(tagLabeller([record('garmin:1', 'hiking')])('hiking')).toBe('Hiking');
    expect(tagLabeller([record('garmin:1', 'hiking'), record('hiking')])('hiking')).toBe('hiking');
    expect(tagLabeller([record('trail_running')])('trail_running')).toBe('trail_running');
  });

  it('still names a type picked for a place that never came from Garmin', () => {
    expect(tagLabeller([record('skating_ws')])('skating_ws')).toBe('Ice skating');
  });
});

describe('tagOptions', () => {
  it('builds one sorted, reusable vocabulary across saved records', () => {
    expect(
      tagOptions([record(' family ', 'Hike'), record('hike', 'permit', '', 'quick-access')]),
    ).toEqual([
      { tag: 'family', label: 'family' },
      { tag: 'Hike', label: 'Hike' },
      { tag: 'permit', label: 'permit' },
    ]);
  });

  it('lists a Garmin type once, under its name, with the stored tag behind it', () => {
    expect(tagOptions([record('garmin:1', 'skating_ws'), record('ice skating')])).toEqual([
      { tag: 'skating_ws', label: 'Ice skating' },
    ]);
  });
});

describe('searchTagOptions', () => {
  const options = tagOptions([record('family', 'Hike'), record('garmin:1', 'skating_ws')]);

  it('lists everything until something is typed, then what contains it', () => {
    expect(searchTagOptions(options, ' ')).toMatchObject({ matches: options, create: [] });
    expect(searchTagOptions(options, 'ska')).toMatchObject({
      matches: [{ tag: 'skating_ws', label: 'Ice skating' }],
      create: ['ska'],
    });
  });

  it('offers to create only what does not exist, in any case or spelling', () => {
    expect(searchTagOptions(options, 'hike').create).toEqual([]);
    expect(searchTagOptions(options, 'ice skating').create).toEqual([]);
    expect(searchTagOptions(options, '#cabin, family, Winter').create).toEqual(['cabin', 'Winter']);
    // What Enter assigns is the stored tag, not the name typed for it.
    expect(searchTagOptions(options, 'ice skating, Winter').named).toEqual([
      'skating_ws',
      'Winter',
    ]);
    // Bookkeeping tags are not the user's to write.
    expect(searchTagOptions(options, 'quick-access').create).toEqual([]);
  });
});

it('a chip filters by the name it shows', () => {
  const query = parseCollectionQuery(tagQuery('Ice skating'));
  expect(recordMatchesQuery(record('garmin:1', 'skating_ws'), query)).toBe(true);
  expect(recordMatchesQuery(record('garmin:1', 'running'), query)).toBe(false);
});
