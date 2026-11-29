import { describe, expect, it } from 'vitest';

import {
  normalizePlate,
  parseVehicleRegistry,
  vehicleFromRegistry,
  type VehicleRegistryRecord,
} from './vehicleRegistry.js';

/** The shape the register returned on 2026-11-29, trimmed to what the parser reads. */
function body(over: {
  dims?: Record<string, number>;
  weight?: number;
  euClass?: string;
  fuels?: string[];
  speed?: number[];
  status?: string;
}) {
  return {
    kjoretoydataListe: [
      {
        kjoretoyId: { kjennemerke: 'EV 12345' },
        registrering: { registreringsstatus: { kodeVerdi: over.status ?? 'REGISTRERT' } },
        godkjenning: {
          tekniskGodkjenning: {
            tekniskeData: {
              dimensjoner: over.dims ?? { bredde: 1799, hoyde: 1450, lengde: 4270 },
              vekter: { tillattTotalvekt: over.weight ?? 2020 },
              generelt: {
                merke: [{ merke: 'VOLKSWAGEN' }],
                handelsbetegnelse: ['GOLF'],
                tekniskKode: { kodeVerdi: over.euClass ?? 'M1' },
              },
              miljodata: {
                miljoOgdrivstoffGruppe: (over.fuels ?? ['Elektrisk']).map((kodeNavn) => ({
                  drivstoffKodeMiljodata: { kodeNavn },
                })),
              },
              motorOgDrivverk: { maksimumHastighet: over.speed ?? [150] },
            },
          },
        },
      },
    ],
  };
}

describe('parseVehicleRegistry', () => {
  it('reads an electric passenger car', () => {
    const r = parseVehicleRegistry(body({}))!;
    expect(r).toMatchObject({
      plate: 'EV 12345',
      name: 'VOLKSWAGEN GOLF',
      euClass: 'M1',
      fuelLabel: 'Elektrisk',
      heightM: 1.45,
      widthM: 1.799,
      lengthM: 4.27,
      totalWeightKg: 2020,
      maxSpeedKph: 150,
      deregistered: false,
      toll: { size: 'small', fuel: 'electric', autopass: true },
    });
  });

  it('treats a plug-in hybrid as petrol at the toll', () => {
    expect(parseVehicleRegistry(body({ fuels: ['Bensin', 'Elektrisk'] }))!.toll.fuel).toBe(
      'fossil',
    );
  });

  it('puts a heavy van in the large class and a heavy M1 motorhome in small', () => {
    expect(parseVehicleRegistry(body({ weight: 4200, euClass: 'N2' }))!.toll.size).toBe('large');
    const motorhome = parseVehicleRegistry(
      body({ weight: 4200, euClass: 'M1', fuels: ['Diesel'] }),
    )!;
    expect(motorhome.toll).toEqual({
      size: 'small',
      fuel: 'fossil',
      autopass: true,
      heavyM1: true,
    });
  });

  it('leaves a missing height missing', () => {
    const r = parseVehicleRegistry(body({ dims: { bredde: 1430, lengde: 2440 } }))!;
    expect(r.heightM).toBeNull();
    expect(r.widthM).toBe(1.43);
  });

  it('flags a deregistered vehicle', () => {
    expect(parseVehicleRegistry(body({ status: 'AVREGISTRERT' }))!.deregistered).toBe(true);
  });

  it('returns null for an empty or foreign body', () => {
    expect(parseVehicleRegistry({ kjoretoydataListe: [] })).toBeNull();
    expect(parseVehicleRegistry('nope')).toBeNull();
  });
});

describe('normalizePlate', () => {
  it('strips spaces and upper-cases', () => {
    expect(normalizePlate(' ev 12345 ')).toBe('EV12345');
    expect(normalizePlate('ab-1234')).toBe('AB1234');
  });

  it('rejects anything that is not a plate', () => {
    expect(normalizePlate('')).toBeNull();
    expect(normalizePlate('EV12345;DROP')).toBeNull();
    expect(normalizePlate('ABCDEFGHIJ')).toBeNull();
  });
});

describe('vehicleFromRegistry', () => {
  const record = (over: Partial<VehicleRegistryRecord>) =>
    ({ ...parseVehicleRegistry(body({}))!, ...over }) as VehicleRegistryRecord;

  it('leaves an ordinary car as an ordinary car', () => {
    expect(vehicleFromRegistry(record({}), null)).toBeNull();
  });

  it('switches on a profile for something tall', () => {
    const v = vehicleFromRegistry(record({ heightM: 2.95, widthM: 2.3, maxSpeedKph: 130 }), null);
    expect(v).toEqual({ heightM: 2.95, widthM: 2.3, topSpeedKph: 80 });
  });

  it('fills the dimensions of an existing profile and keeps a lower cruising speed', () => {
    const current = { heightM: 3.2, widthM: 2.4, topSpeedKph: 90 };
    expect(
      vehicleFromRegistry(record({ heightM: 3.05, widthM: null, maxSpeedKph: 100 }), current),
    ).toEqual({ heightM: 3.05, widthM: 2.4, topSpeedKph: 90 });
    expect(
      vehicleFromRegistry(record({ heightM: 3.05, maxSpeedKph: 80 }), current)!.topSpeedKph,
    ).toBe(80);
  });
});
