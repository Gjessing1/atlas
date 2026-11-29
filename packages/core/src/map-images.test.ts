import { describe, expect, it } from 'vitest';

import { allAtlasMapImages, ATLAS_IMAGES, atlasMapImage, isAtlasMapImageId } from './map-images.js';

const alphaAt = (id: string, x: number, y: number): number => {
  const image = atlasMapImage(id)!;
  return image.data[(y * image.width + x) * 4 + 3]!;
};

describe('Atlas map images', () => {
  it('renders every declared id at 2x, as straight RGBA of the declared size', () => {
    const images = allAtlasMapImages();
    expect(images.map((image) => image.id).sort()).toEqual(Object.values(ATLAS_IMAGES).sort());
    for (const image of images) {
      expect(image.pixelRatio).toBe(2);
      expect(image.data).toHaveLength(image.width * image.height * 4);
      expect(image.data.some((value, index) => index % 4 === 3 && value > 200)).toBe(true);
    }
  });

  it('knows its own ids and nothing else', () => {
    expect(isAtlasMapImageId(ATLAS_IMAGES.marshLight)).toBe(true);
    expect(isAtlasMapImageId('wetland_bg_11')).toBe(false);
    expect(atlasMapImage('atlas-img:nope')).toBeNull();
  });

  it('caches, so a client re-registering on every style swap pays for each image once', () => {
    expect(atlasMapImage(ATLAS_IMAGES.flowLight)).toBe(atlasMapImage(ATLAS_IMAGES.flowLight));
  });

  it('leaves the marsh tile transparent between tufts so the wetland colour shows', () => {
    const image = atlasMapImage(ATLAS_IMAGES.marshLight)!;
    let clear = 0;
    for (let i = 3; i < image.data.length; i += 4) if (image.data[i] === 0) clear++;
    expect(clear / (image.width * image.height)).toBeGreaterThan(0.8);
    // Midway between the two tufts there is nothing.
    expect(alphaAt(ATLAS_IMAGES.marshLight, 28, 4)).toBe(0);
  });

  it('points the flow chevron along +x, the way a line-placed icon is aligned', () => {
    const image = atlasMapImage(ATLAS_IMAGES.flowLight)!;
    // The tip is on the right at mid-height; the open side on the left is empty.
    const mid = Math.floor(image.height / 2);
    expect(alphaAt(ATLAS_IMAGES.flowLight, 15, mid)).toBeGreaterThan(200);
    expect(alphaAt(ATLAS_IMAGES.flowLight, 4, mid)).toBe(0);
  });
});
