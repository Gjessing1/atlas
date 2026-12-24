import type { RoutingProfile } from '@atlas/routing';
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useBoatMode } from './useBoatMode.js';

const chosen = (routing: string | null, profile: RoutingProfile, active = false) => {
  const setProfile = vi.fn();
  renderHook(() => useBoatMode({ routing }, { active, profile, setProfile }));
  return setProfile.mock.calls.flat();
};

it('keeps the closed planner in Boat exactly while the profile is', () => {
  expect(chosen('boat', 'car')).toEqual(['boat']);
  expect(chosen(null, 'boat')).toEqual(['car']);
  expect(chosen('hike', 'boat')).toEqual(['hike']);
  // The other modes are only a default, chosen when the profile is picked.
  expect(chosen('hike', 'bike')).toEqual([]);
  expect(chosen('boat', 'boat')).toEqual([]);
});

it('leaves an open plan alone', () => {
  expect(chosen('boat', 'car', true)).toEqual([]);
  expect(chosen(null, 'boat', true)).toEqual([]);
});
