/** Every species and season that is checked, in the order `collect.mjs` stores the scores. */
export const CASES = ['orret', 'roye', 'sik', 'abbor', 'gjedde', 'gjors', 'lake', 'harr'].flatMap(
  (species) => ['spring', 'summer', 'autumn', 'winter'].map((season) => [species, season]),
);
