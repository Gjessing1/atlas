import { tr } from '@atlas/core';
import { fishSpecies, speciesName, splitTarget } from './species.js';

/**
 * Where the depth judged from the bank did little or no better than chance, whatever the season.
 *
 * From `scripts/lake-validation`, on 248 surveyed lakes the model was not tuned on, with the survey
 * hidden: the gain over water at the same distance from the bank was 0 to 2 points, against 3 to
 * 11 for the other species. Both keep to shallow water, which most banks have. Run it again after
 * any change to the lake weights, `bankGrade` or a depth band, and correct this list.
 */
const UNPROVEN: ReadonlySet<string> = new Set(['gjedde', 'harr']);

/** What to say before anyone relies on such an estimate, or null where it has shown its worth. */
export function depthCaution(target: string): string | null {
  const species = fishSpecies(splitTarget(target).id);
  if (!species || !UNPROVEN.has(species.id)) return null;
  return tr(
    'Weak estimate: in lakes without a depth survey, our check found the right depth for {name} hardly more often than chance.',
    { name: speciesName(species) },
  );
}
