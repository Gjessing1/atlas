import { ALL_CHART_PARTS } from '@atlas/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ChartQuickSwitches, ChartSwitchRows } from './ChartSwitches.js';
import type { LayerCatalog } from './useLayerCatalog.js';

const catalog = (chart: LayerCatalog['chart'], setChartPart = vi.fn()) =>
  ({ chart, setChartPart }) as unknown as LayerCatalog;

it('shows no switches while the chart is off', () => {
  render(<ChartQuickSwitches layers={catalog(null)} />);
  expect(screen.queryByRole('group')).toBeNull();
});

it('says which parts are drawn and flips just the one pressed', () => {
  const setChartPart = vi.fn();
  const layers = catalog({ ...ALL_CHART_PARTS, layers: false }, setChartPart);
  render(<ChartQuickSwitches layers={layers} />);
  const part = (name: string) => screen.getByRole('switch', { name });
  expect(part('Kartverket official').getAttribute('aria-checked')).toBe('true');
  expect(part('Layers').getAttribute('aria-checked')).toBe('false');
  fireEvent.click(part('Layers'));
  fireEvent.click(part('Atlas explanations'));
  expect(setChartPart.mock.calls).toEqual([
    ['layers', true],
    ['explanations', false],
  ]);
});

it('explains each of the same three in the layer panel', () => {
  const setChartPart = vi.fn();
  render(<ChartSwitchRows layers={catalog(ALL_CHART_PARTS, setChartPart)} />);
  expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Kartverket official' }));
  expect(setChartPart).toHaveBeenCalledWith('official', false);
});
