import { describe, expect, it } from 'vitest';

import { parkingAreaFeatureCollection, parkingAreaRows, parkingAreasNear } from './parking.js';

describe('parking register', () => {
  const list = [
    {
      id: 1,
      breddegrad: 66.312345678,
      lengdegrad: 14.1423456,
      deaktivert: null,
      navn: 'Jernbanegata',
      adresse: 'Jernbanegata 2',
      postnummer: '8622',
      poststed: 'MO I RANA',
      parkeringstilbyderNavn: 'RANA KOMMUNE',
    },
    { id: 2, breddegrad: 66.3124, lengdegrad: 14.1424, deaktivert: '2025-01-01', navn: 'Closed' },
    { id: 3, breddegrad: 200, lengdegrad: 14, deaktivert: null },
    null,
  ];

  it('keeps active areas with a position, and writes the town as a town', () => {
    const collection = parkingAreaFeatureCollection(list);
    expect(collection.features).toEqual([
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [14.14235, 66.31235] },
        properties: {
          id: 1,
          name: 'Jernbanegata',
          address: 'Jernbanegata 2, 8622 Mo I Rana',
          operator: 'RANA KOMMUNE',
        },
      },
    ]);
    expect(() => parkingAreaFeatureCollection({ error: 'x' })).toThrow();
    expect(parkingAreasNear(collection, { lat: 66.3124, lng: 14.1424 }, 20)).toHaveLength(1);
    expect(parkingAreasNear(collection, { lat: 66.32, lng: 14.1424 }, 20)).toHaveLength(0);
  });

  it('says what a driver asks, and leaves out the zeros that say nothing', () => {
    const area = { id: 1, name: 'Torget', operator: 'ONEPARK AS' };
    expect(
      parkingAreaRows(area, {
        aktivVersjon: {
          typeParkeringsomrade: 'AVGRENSET_OMRADE',
          antallAvgiftsbelagtePlasser: 0,
          antallAvgiftsfriePlasser: 40,
          antallLadeplasser: 0,
          antallForflytningshemmede: 2,
          innfartsparkering: 'NEI',
        },
      }),
    ).toEqual({
      Name: 'Torget',
      Type: 'Car park',
      Spaces: '0 paid, 40 free',
      Accessible: '2 spaces',
      Operator: 'ONEPARK AS',
    });
    expect(parkingAreaRows(area, null)).toEqual({ Name: 'Torget', Operator: 'ONEPARK AS' });
  });
});
