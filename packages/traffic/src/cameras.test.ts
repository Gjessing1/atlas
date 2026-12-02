import { describe, expect, it } from 'vitest';

import {
  parseRoadCameraSites,
  parseRoadCameraStatus,
  roadCameraFeatureCollection,
  roadCameraUpstreamUrl,
} from './cameras.js';

const record = (id: string, name: string, towards: string, url: string, lat = '62.76578') => `
<ns8:cctvCameraMetadataRecord id="${id}" version="1"><ns8:cctvCameraIdentification>${id}</ns8:cctvCameraIdentification>
<ns8:cctvCameraSiteLocalDescription><values><value lang="nob">${name}</value></values></ns8:cctvCameraSiteLocalDescription>
<ns8:cctvCameraOrientationDescription>${towards}</ns8:cctvCameraOrientationDescription>
<ns8:cctvCameraLocation><ns9:supplementaryPositionalDescription><ns9:roadInformation><ns9:roadNumber>F64</ns9:roadNumber>
</ns9:roadInformation></ns9:supplementaryPositionalDescription><ns9:pointByCoordinates><ns9:pointCoordinates>
<ns9:latitude>${lat}</ns9:latitude><ns9:longitude>7.2762046</ns9:longitude></ns9:pointCoordinates></ns9:pointByCoordinates>
</ns8:cctvCameraLocation><ns8:cctvStillImageService><ns8:cctvStillImageUpdateFrequency>60</ns8:cctvStillImageUpdateFrequency>
<ns8:stillImageUrl><urlLinkAddress>${url}</urlLinkAddress></ns8:stillImageUrl></ns8:cctvStillImageService>
<ns8:cctvVideoService><ns8:videoUrl><urlLinkAddress>https://kamera.vegvesen.no/public/${id}/manifest.m3u8</urlLinkAddress>
</ns8:videoUrl></ns8:cctvVideoService></ns8:cctvCameraMetadataRecord>`;

const sites = (body: string) => `
<ns2:messageContainer xmlns="http://datex2.eu/schema/3/common" xmlns:ns2="m" xmlns:ns8="c" xmlns:ns9="l">
<ns2:payload><publicationTime>2026-12-02T09:33:40+01:00</publicationTime><ns8:cctvCameraList>${body}
</ns8:cctvCameraList></ns2:payload></ns2:messageContainer>`;

describe('road cameras', () => {
  it('reads each camera of a shared site, and only stills from the image host', () => {
    const parsed = parseRoadCameraSites(
      sites(
        record(
          '3001049_1',
          'Aureosen',
          'Skaret',
          'https://kamera.atlas.vegvesen.no/api/images/3001049_1',
        ) +
          record(
            '3001049_2',
            'Aureosen',
            'Eikrem',
            'https://kamera.atlas.vegvesen.no/api/images/3001049_2',
          ) +
          record('9_1', 'Elsewhere', 'Nowhere', 'https://example.com/api/images/9_1') +
          record(
            '9_2',
            'No place',
            'Nowhere',
            'https://kamera.atlas.vegvesen.no/api/images/9_2',
            '',
          ),
      ),
    );
    expect(parsed.publishedAt).toBe('2026-12-02T09:33:40+01:00');
    // The video manifest's URL is not mistaken for the still's.
    expect(parsed.cameras).toEqual([
      {
        id: '3001049_1',
        name: 'Aureosen',
        towards: 'Skaret',
        roadNumber: 'F64',
        position: { lat: 62.76578, lng: 7.2762046 },
        updateS: 60,
      },
      {
        id: '3001049_2',
        name: 'Aureosen',
        towards: 'Eikrem',
        roadNumber: 'F64',
        position: { lat: 62.76578, lng: 7.2762046 },
        updateS: 60,
      },
    ]);
    expect(roadCameraUpstreamUrl('3001049_2')).toBe(
      'https://kamera.atlas.vegvesen.no/api/images/3001049_2',
    );
  });

  it('marks faulted cameras, and draws unknown ones as working', () => {
    const statuses = parseRoadCameraStatus(`<c xmlns:ns8="c"><cctvStatusPublication>
      <ns8:cctvCameraStatus><ns8:cctvCameraReference id="a_1"/><ns8:cctvCameraStatusTime>2026-12-02T09:32:58+01:00</ns8:cctvCameraStatusTime>
      <ns8:cctvStillImageServiceStatus><ns8:cctvStillImageAvailability>videoOrImagesAvailable</ns8:cctvStillImageAvailability></ns8:cctvStillImageServiceStatus></ns8:cctvCameraStatus>
      <ns8:cctvCameraStatus><ns8:cctvCameraReference id="b_1"/><ns8:cctvCameraStatusTime>2026-11-30T01:00:00+01:00</ns8:cctvCameraStatusTime>
      <ns8:cctvStillImageServiceStatus><ns8:cctvStillImageAvailability>videoOrImagesUnavailableDueToCameraFault</ns8:cctvStillImageAvailability></ns8:cctvStillImageServiceStatus></ns8:cctvCameraStatus>
      </cctvStatusPublication></c>`);
    expect(statuses.get('a_1')).toEqual({ available: true, at: '2026-12-02T09:32:58+01:00' });
    expect(statuses.get('b_1')).toEqual({ available: false, at: '2026-11-30T01:00:00+01:00' });
    const camera = (id: string) => ({
      id,
      name: 'Site',
      towards: '',
      roadNumber: '',
      position: { lat: 60, lng: 10 },
    });
    const fc = roadCameraFeatureCollection([camera('a_1'), camera('b_1'), camera('c_1')], statuses);
    expect(fc.features.map((f) => [f.properties.id, f.properties.available])).toEqual([
      ['a_1', true],
      ['b_1', false],
      ['c_1', true],
    ]);
    expect(fc.features[2]!.properties).not.toHaveProperty('imageAt');
  });

  it('refuses a document that is not a status publication', () => {
    expect(() => parseRoadCameraStatus('<html/>')).toThrow(/cctvStatusPublication/);
  });
});
