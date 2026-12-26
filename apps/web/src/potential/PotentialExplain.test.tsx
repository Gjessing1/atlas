import type { PotentialExplainResponse } from '@atlas/potential';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { PotentialExplain } from './PotentialExplain.js';

const AT = { lat: 59.808, lng: 10.363 };

const answer: PotentialExplainResponse = {
  score: 40,
  band: 'quiet',
  bandLabel: 'Quiet',
  factors: [
    {
      key: 'bank-depth',
      label: 'Likely depth',
      score: 0.1,
      weight: 0.5,
      rating: 'poor',
      detail: 'x',
    },
    { key: 'inlet', label: 'Inflow mouth', score: 0.6, weight: 0.2, rating: 'fair', detail: 'x' },
  ],
  missing: [],
  summary: 'x',
  cell: '11/1082/596',
  layer: 'lake-fishing',
  target: 'orret',
  vocabulary: 'fishing',
  tier: 'Ordinary',
  standout: true,
  contrast: '',
  lake: { name: 'Verkensvannet', tier: 'Ordinary', basis: 'shore', standout: true },
  season: 'summer',
  bankGrade: 0.02,
  better: { lat: 59.81, lng: 10.363 },
  notes: [],
  inputs: [{ id: 'dtm', label: 'Elevation', ok: true, detail: 'DTM' }] as never,
};

it('answers a tap on a lake with why, where, how deep and when, and leads on', () => {
  const onBetter = vi.fn();
  const onLakeSpots = vi.fn();
  const peakMs = new Date(2026, 8, 1, 6).getTime();
  render(
    <PotentialExplain
      data={answer}
      targetLabel="Brown trout"
      at={AT}
      bite={{
        day: 'today',
        window: {
          startMs: peakMs - 3600_000,
          endMs: peakMs + 3600_000,
          peakMs,
          coreStartMs: peakMs - 3600_000,
          coreEndMs: peakMs + 3600_000,
          light: null,
          even: false,
          score: 80,
          rating: 'prime',
          summary: '',
          windFromDeg: null,
        },
      }}
      onBetter={onBetter}
      onLakeSpots={onLakeSpots}
    />,
  );
  expect(screen.getByText(/^Little of the water within a cast/)).toBeTruthy();
  expect(screen.getByText(/^It may take a boat/)).toBeTruthy();
  expect(screen.getByText(/^Estimated: shallow a long way out/)).toBeTruthy();
  expect(screen.getByText(/^Today: best estimated conditions around .*–/)).toBeTruthy();
  expect(screen.getByText(/^Not known. We have no record of/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /220 m north$/ }));
  expect(onBetter).toHaveBeenCalledWith(answer.better);
  fireEvent.click(screen.getByRole('button', { name: 'Best spots in this lake' }));
  expect(onLakeSpots).toHaveBeenCalled();

  // The reasoning behind it stays folded away until it is asked for.
  expect(screen.queryByText(/No depth survey here/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'How this was worked out' }));
  expect(screen.getByText(/No depth survey here/)).toBeTruthy();
  expect(screen.getByText('Inflow mouth')).toBeTruthy();
});
