import { NB } from '@atlas/core/i18n/nb';
import { describe, expect, it } from 'vitest';

import { norwegianLayers } from './catalog.js';

/**
 * The apps translate the catalog as it arrives (`localizeCatalog`), so a text that is not in the
 * dictionary would stand in English in the middle of a Norwegian layer list.
 */
describe('the layer catalog in Norwegian', () => {
  const layers = norwegianLayers();
  const untranslated = (texts: readonly (string | undefined)[]) => [
    ...new Set(texts.filter((text): text is string => text !== undefined && !(text in NB))),
  ];

  it('has every name, description, note and choice', () => {
    expect(
      untranslated(
        layers.flatMap(({ meta }) => [
          meta.title,
          meta.description,
          meta.coverageNote,
          meta.group,
          ...(meta.options ?? []).flatMap((option) => [
            option.label,
            ...option.choices.flatMap((choice) => [choice.label, choice.caption, choice.group]),
          ]),
          ...(meta.derived?.legend ?? []).map((band) => band.label),
        ]),
      ),
    ).toEqual([]);
  });

  it('has every heading a tapped layer answers with', () => {
    expect(
      untranslated(
        layers.flatMap(({ upstream }) =>
          upstream && 'identifyLabels' in upstream
            ? Object.values(upstream.identifyLabels ?? {})
            : [],
        ),
      ),
    ).toEqual([]);
  });
});
