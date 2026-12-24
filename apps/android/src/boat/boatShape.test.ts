import { expect, it } from 'vitest';

import { boatPixels, boatStyleImage } from './boatShape';

it('draws the bow up, edged in white, blue inside', () => {
  const { size, rgba } = boatPixels();
  const at = (x: number, y: number) => {
    const i = (Math.round(y * size) * size + Math.round(x * size)) * 4;
    return [...rgba.slice(i, i + 4)];
  };
  expect(at(0.5, 0.5)).toEqual([0x0b, 0x57, 0xc2, 255]);
  expect(at(0.5, 0.1)).toEqual([255, 255, 255, 255]);
  expect(at(0.05, 0.05)[3]).toBe(0);
  // Narrower at the bow than at the stern: that is what says which way it points.
  const width = (y: number) =>
    Array.from({ length: size }, (_, x) => at(x / size, y)[3]!).filter((a) => a > 127).length;
  expect(width(0.15)).toBeLessThan(width(0.8) / 2);
});

it('is one small image, made once', () => {
  expect(boatStyleImage()).toBe(boatStyleImage());
  expect(Object.values(boatStyleImage())[0]!.source.uri.length).toBeLessThan(20_000);
});
