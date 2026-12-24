import { describe, expect, it } from 'vitest';
import { SKARV_RULES_END, skarvRule } from './skarvRules.js';
import { SKARV_SPECIES } from './species.js';

const NOW = Date.UTC(2026, 9, 10);
const rule = (id: 'storskarv' | 'toppskarv', kommune: string | null, now = NOW) =>
  skarvRule({ id }, kommune, now);

/** Forskrift 2022-01-21-128 § 2, county by county. */
describe('skarv seasons', () => {
  it('gives storskarv its two seasons, and says that only young birds may be shot', () => {
    for (const county of ['03', '31', '32', '33', '39', '40', '42']) {
      expect(rule('storskarv', `${county}01`)!.text).toContain('10 September to 9 November');
    }
    for (const county of ['11', '46', '15', '50', '18', '55', '56']) {
      expect(rule('storskarv', `${county}01`)!.text).toContain('1 October to 30 November');
    }
    expect(rule('storskarv', '3110')!.text).toMatch(/only young storskarv with a white belly/);
  });

  it('closes toppskarv everywhere but the north, and warns of the likeness where it is closed', () => {
    for (const county of ['03', '31', '32', '33', '39', '40', '42', '11', '46', '15']) {
      expect(rule('toppskarv', `${county}01`)).toMatchObject({ open: false });
      expect(rule('storskarv', `${county}01`)!.text).toContain('Toppskarv looks much the same');
    }
    for (const county of ['18', '55', '56']) {
      expect(rule('toppskarv', `${county}01`)).toMatchObject({ open: true });
    }
    expect(rule('toppskarv', '5014')!.text).toContain('only north of Trondheimsfjorden');
  });

  it('gives no season outside its counties, or after the regulation has run out', () => {
    for (const species of SKARV_SPECIES) {
      expect(rule(species.id, null)).toBeNull();
      expect(rule(species.id, '3401')).toBeNull();
      expect(rule(species.id, '1815', SKARV_RULES_END)).toBeNull();
      expect(rule(species.id, '1815', SKARV_RULES_END - 1)).not.toBeNull();
    }
  });
});
