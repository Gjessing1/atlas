import { tr } from '@atlas/core';
import { SaxesParser } from 'saxes';

/**
 * NPRA's road cameras, from two DATEX publications on the same credentials as
 * the situation feed: `GetCCTVSiteTable` (where each camera is and which way it
 * looks; 923 cameras on 2026-12-02, 2.2 MB) and `GetCCTVStatus` (whether each
 * one is delivering stills, and when the last arrived; 2.6 MB).
 *
 * Only stills are used. 145 cameras also publish an HLS video manifest, but a
 * stream is a different product (data cost, a player on both clients) and the
 * question a driver asks — "what does the pass look like right now?" — is
 * answered by the still.
 */
export interface RoadCamera {
  /** `<site>_<n>`; several cameras share one site and its coordinates. */
  id: string;
  name: string;
  /** Where the camera points, in Vegvesen's words ("Røldal"). */
  towards: string;
  roadNumber: string;
  position: { lat: number; lng: number };
  /** Seconds between stills, as published. */
  updateS?: number;
}

export interface RoadCameraStatus {
  available: boolean;
  /** When the camera last reported, which is when its current still was taken. */
  at?: string;
}

export interface RoadCameraFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: {
      id: string;
      name: string;
      towards?: string;
      roadNumber?: string;
      available: boolean;
      imageAt?: string;
    };
  }>;
}

/** The only host stills are proxied from; anything else in the table is not fetched. */
export const ROAD_CAMERA_IMAGE_HOST = 'kamera.atlas.vegvesen.no';

const local = (name: string): string => name.replace(/^.*:/, '');
const finite = (raw: string): number | undefined => {
  const value = Number(raw);
  return raw.trim() !== '' && Number.isFinite(value) ? value : undefined;
};

/**
 * Parse `GetCCTVSiteTable`. A camera without coordinates, or whose still is
 * not on {@link ROAD_CAMERA_IMAGE_HOST}, is left out: the layer exists to show
 * a picture, and the proxy will not fetch from anywhere else.
 */
export function parseRoadCameraSites(xml: string): { publishedAt: string; cameras: RoadCamera[] } {
  let publishedAt = '';
  const cameras: RoadCamera[] = [];
  const path: string[] = [];
  let current: {
    id: string;
    name: string;
    towards: string;
    roadNumber: string;
    lat?: number;
    lng?: number;
    updateS?: number;
    imageUrl: string;
  } | null = null;
  let captureTag = '';
  let captureText = '';

  const parser = new SaxesParser();
  parser.on('opentag', (tag) => {
    const name = local(tag.name);
    path.push(name);
    if (name === 'cctvCameraMetadataRecord') {
      const id = tag.attributes['id'];
      current = {
        id: typeof id === 'string' ? id : '',
        name: '',
        towards: '',
        roadNumber: '',
        imageUrl: '',
      };
    }
    const wanted =
      name === 'publicationTime' ||
      name === 'latitude' ||
      name === 'longitude' ||
      name === 'roadNumber' ||
      name === 'cctvCameraIdentification' ||
      name === 'cctvCameraOrientationDescription' ||
      name === 'cctvStillImageUpdateFrequency' ||
      (name === 'urlLinkAddress' && path.includes('stillImageUrl')) ||
      (name === 'value' && path.includes('cctvCameraSiteLocalDescription'));
    if (wanted) {
      captureTag = name;
      captureText = '';
    }
  });
  parser.on('text', (chunk) => {
    if (captureTag) captureText += chunk;
  });
  parser.on('closetag', (tag) => {
    const name = local(tag.name);
    if (captureTag === name) {
      const value = captureText.trim();
      if (name === 'publicationTime' && !current) publishedAt ||= value;
      else if (current) {
        if (name === 'cctvCameraIdentification' && value) current.id = value;
        else if (name === 'value' && !current.name) current.name = value;
        else if (name === 'cctvCameraOrientationDescription') current.towards = value;
        else if (name === 'roadNumber' && !current.roadNumber) current.roadNumber = value;
        else if (name === 'latitude') current.lat = finite(value);
        else if (name === 'longitude') current.lng = finite(value);
        else if (name === 'cctvStillImageUpdateFrequency') current.updateS = finite(value);
        else if (name === 'urlLinkAddress') current.imageUrl = value;
      }
      captureTag = '';
      captureText = '';
    }
    if (current && name === 'cctvCameraMetadataRecord') {
      const { id, lat, lng } = current;
      let host = '';
      try {
        host = new URL(current.imageUrl).host;
      } catch {
        // No usable still URL: the camera is left out below.
      }
      if (
        /^[\w-]{1,64}$/.test(id) &&
        host === ROAD_CAMERA_IMAGE_HOST &&
        lat !== undefined &&
        lng !== undefined &&
        Math.abs(lat) <= 90 &&
        Math.abs(lng) <= 180
      ) {
        cameras.push({
          id,
          name: current.name || current.roadNumber || tr('Road camera'),
          towards: current.towards,
          roadNumber: current.roadNumber,
          position: { lat, lng },
          ...(current.updateS !== undefined ? { updateS: current.updateS } : {}),
        });
      }
      current = null;
    }
    path.pop();
  });
  parser.write(xml).close();
  if (!publishedAt) throw new Error('DATEX camera table has no publicationTime');
  return { publishedAt, cameras };
}

/**
 * Parse `GetCCTVStatus`, keyed by camera id. `videoOrImagesAvailable` is the
 * only value that counts as working; every fault value (`…DueToCameraFault`,
 * `…DueToMaintenance`, …) and an unknown one mean no current picture.
 */
export function parseRoadCameraStatus(xml: string): Map<string, RoadCameraStatus> {
  const statuses = new Map<string, RoadCameraStatus>();
  const path: string[] = [];
  let current: { id: string; at?: string; availability?: string } | null = null;
  let captureTag = '';
  let captureText = '';
  let sawPublication = false;

  const parser = new SaxesParser();
  parser.on('opentag', (tag) => {
    const name = local(tag.name);
    path.push(name);
    if (name === 'cctvStatusPublication') sawPublication = true;
    if (name === 'cctvCameraStatus') current = { id: '' };
    else if (current && name === 'cctvCameraReference') {
      const id = tag.attributes['id'];
      current.id = typeof id === 'string' ? id : '';
    }
    if (
      current &&
      (name === 'cctvCameraStatusTime' ||
        (name === 'cctvStillImageAvailability' && path.includes('cctvStillImageServiceStatus')))
    ) {
      captureTag = name;
      captureText = '';
    }
  });
  parser.on('text', (chunk) => {
    if (captureTag) captureText += chunk;
  });
  parser.on('closetag', (tag) => {
    const name = local(tag.name);
    if (captureTag === name && current) {
      const value = captureText.trim();
      if (name === 'cctvCameraStatusTime') current.at = value;
      else current.availability = value;
      captureTag = '';
      captureText = '';
    }
    if (current && name === 'cctvCameraStatus') {
      if (current.id) {
        statuses.set(current.id, {
          available: current.availability === 'videoOrImagesAvailable',
          ...(current.at ? { at: current.at } : {}),
        });
      }
      current = null;
    }
    path.pop();
  });
  parser.write(xml).close();
  if (!sawPublication) throw new Error('DATEX camera status has no cctvStatusPublication');
  return statuses;
}

/**
 * Cameras as map points. A camera the status feed does not mention is drawn as
 * available without a time: the two publications are refreshed separately, and
 * a camera added since the last status pull is far more likely working than not.
 */
export function roadCameraFeatureCollection(
  cameras: readonly RoadCamera[],
  statuses: ReadonlyMap<string, RoadCameraStatus>,
): RoadCameraFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: cameras.map((camera) => {
      const status = statuses.get(camera.id);
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [camera.position.lng, camera.position.lat] },
        properties: {
          id: camera.id,
          name: camera.name,
          ...(camera.towards ? { towards: camera.towards } : {}),
          ...(camera.roadNumber ? { roadNumber: camera.roadNumber } : {}),
          available: status?.available ?? true,
          ...(status?.at ? { imageAt: status.at } : {}),
        },
      };
    }),
  };
}

/** The still's upstream URL for a camera id the site table listed. */
export function roadCameraUpstreamUrl(id: string): string {
  return `https://${ROAD_CAMERA_IMAGE_HOST}/api/images/${encodeURIComponent(id)}`;
}
