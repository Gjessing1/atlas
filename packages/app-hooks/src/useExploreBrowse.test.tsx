import type { SearchResult } from '@atlas/core';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { exploreAreaOf, useExploreBrowse } from './useExploreBrowse.js';

const cafe: SearchResult = { name: 'Café', label: '', position: { lat: 60, lng: 10 } };
const pub: SearchResult = { name: 'Pub', label: '', position: { lat: 60.1, lng: 10 } };
type Card = { name?: string; at: { lat: number; lng: number } } | null;
const cardOf = (result: SearchResult): Card => ({ name: result.name, at: result.position });

function setup() {
  const hook = renderHook(
    ({ open, card }: { open: boolean; card: Card }) => useExploreBrowse(open, card),
    { initialProps: { open: true, card: null as Card } },
  );
  act(() => hook.result.current.setResults([cafe, pub]));
  return hook;
}

describe('useExploreBrowse', () => {
  it('keeps the set while the card of a picked result is open', () => {
    const { result, rerender } = setup();
    act(() => {
      result.current.keepFor(cafe);
      rerender({ open: false, card: cardOf(cafe) });
    });
    expect(result.current.results).toHaveLength(2);
    rerender({ open: false, card: cardOf(pub) });
    expect(result.current.results).toEqual([]);
  });

  it('drops the set when the card closes', () => {
    const { result, rerender } = setup();
    act(() => {
      result.current.keepFor(cafe);
      rerender({ open: false, card: cardOf(cafe) });
    });
    rerender({ open: false, card: null });
    expect(result.current.results).toEqual([]);
  });

  it('drops the set when something else replaces the panel', () => {
    const { result, rerender } = setup();
    rerender({ open: false, card: null });
    expect(result.current.results).toEqual([]);
  });

  it('measures the area from the middle of the view', () => {
    expect(exploreAreaOf([10, 59, 11, 60]).center).toEqual({ lat: 59.5, lng: 10.5 });
  });
});
