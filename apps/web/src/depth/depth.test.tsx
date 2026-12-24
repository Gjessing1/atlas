import type { RouteDepths as RouteDepthState } from '@atlas/app-hooks';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { makeDepth } from '../testing/boat.js';
import { DepthQuickDetails, DraftFields } from './DepthControls.js';
import { RouteDepths } from './RouteDepths.js';

const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const type = (name: string, value: string) => {
  fireEvent.change(field(name), { target: { value } });
  fireEvent.keyDown(field(name), { key: 'Enter' });
};

it('takes a draft with a comma, and refuses one that cannot be right', () => {
  const depth = makeDepth({ draftM: null, safeM: null });
  render(<DraftFields depth={depth} />);
  expect(field('Draft').value).toBe('');
  type('Draft', '0,85');
  expect(depth.setDraftM).toHaveBeenLastCalledWith(0.85);
  type('Draft', '85');
  expect(depth.setDraftM).toHaveBeenCalledOnce();
  expect(field('Draft').getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByText('Give metres from 0.1 to 10')).toBeTruthy();
});

it('forgets a draft that is emptied, but not a margin', () => {
  const depth = makeDepth();
  render(<DraftFields depth={depth} />);
  type('Draft', '');
  expect(depth.setDraftM).toHaveBeenLastCalledWith(null);
  type('Margin', '');
  expect(depth.setMarginM).not.toHaveBeenCalled();
});

it('explains the colours, their age and what is left out', () => {
  const meta = {
    vectorTiles: { archive: 'depth', minzoom: 8, maxzoom: 13, dataDate: '2026-12-21' },
  } as Parameters<typeof DepthQuickDetails>[0]['meta'];
  const { container } = render(<DepthQuickDetails depth={makeDepth()} meta={meta} />);
  expect(container.textContent).toContain('Can be under 1.9 m');
  expect(container.textContent).toContain('Not surveyed or no data');
  expect(container.textContent).toContain('Tide not included. Depths from 21 Dec 2026.');
});

const show = (depths: RouteDepthState) => {
  const onShowPlace = vi.fn();
  render(<RouteDepths depths={depths} depth={makeDepth()} onShowPlace={onShowPlace} />);
  return onShowPlace;
};

it('lists the places along a route and shows one on the map', () => {
  const lines = Array.from({ length: 6 }, (_, i) => ({
    key: String(i),
    at: { lat: 59 + i, lng: 10 },
    text: `Shallow ${i}`,
    where: `Leg ${i + 1}`,
    level: 'danger' as const,
  }));
  const onShowPlace = show({
    state: 'done',
    report: { state: 'found', title: '6 places to look at', lines, notes: [] },
  });
  expect(screen.queryByText('Shallow 5')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show all 6' }));
  fireEvent.click(screen.getByText('Shallow 5'));
  expect(onShowPlace).toHaveBeenCalledWith({ lat: 64, lng: 10 });
});

it('never leaves a route without an answer', () => {
  show({ state: 'no-draft' });
  expect(screen.getByRole('heading').textContent).toMatch(/^Not checked for shallow water/);
  expect(field('Draft')).toBeTruthy();
});
