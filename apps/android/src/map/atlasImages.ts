import { allAtlasMapImages } from '@atlas/core';

import { base64Encode, encodePng } from './pinImages';

/** What `<Images>` takes for one style image. */
export interface StyleImageSource {
  source: { uri: string; scale: number };
}

let cached: Record<string, StyleImageSource> | null = null;

/**
 * The images Atlas draws itself (marsh tufts, flow arrows, the shooting-range
 * target — @atlas/core map-images), as PNG data URIs for `<Images>`.
 *
 * Registered up front rather than on a missing-image event like the web does:
 * the whole set is five small images, encoded once per process, and a style
 * that does not reference one simply never draws it. MapLibre Native reads
 * the same ids the shared style pass writes, so both clients draw the same
 * pixels.
 */
export function atlasStyleImages(): Record<string, StyleImageSource> {
  if (!cached) {
    cached = {};
    for (const image of allAtlasMapImages()) {
      cached[image.id] = {
        source: {
          uri: `data:image/png;base64,${base64Encode(encodePng(image.width, image.height, image.data))}`,
          scale: image.pixelRatio,
        },
      };
    }
  }
  return cached;
}
