import { expect, it } from 'vitest';
import { parseLakeFish, surveyedFish } from './lakeFish.js';

it('reads what the surveys say about a species', () => {
  expect(parseLakeFish('+2019')).toEqual({ status: 'found', year: 2019 });
  expect(parseLakeFish('+1996s-2019')).toEqual({
    status: 'found',
    year: 1996,
    stocked: true,
    notMentioned: 2019,
  });
  expect(parseLakeFish('x1996')).toEqual({ status: 'lost', year: 1996 });
  expect(parseLakeFish('-2019')).toEqual({ status: 'not-mentioned', year: 2019 });
  expect(parseLakeFish('nonsense')).toBeNull();
});

it('looks a lake up by its register number', () => {
  // Mjøsa and Femunden.
  expect(surveyedFish(118, 'orret')).toEqual({ status: 'found', year: 2018 });
  expect(surveyedFish(1348, 'sik')?.status).toBe('found');
  expect(surveyedFish(1348, 'gjors')).toBeNull();
  expect(surveyedFish(null, 'orret')).toBeNull();
});
