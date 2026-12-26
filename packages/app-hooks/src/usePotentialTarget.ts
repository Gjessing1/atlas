import {
  FISHING_FROM_OPTION,
  layerIsContextual,
  optionChoiceSections,
  SEASON_AUTOMATIC,
  SEASON_OPTION,
  tr,
  type LayerMeta,
  type LayerOption,
  type OptionChoiceSection,
} from '@atlas/core';
import { seasonAt, SHORE_FISHING_LAYER, type SurfaceVocabulary } from '@atlas/potential';
import { useCallback, useMemo } from 'react';

/**
 * The Fish & Hunt sub-profile: **what are you after?**
 *
 * The derived potential surfaces are one layer per model and one
 * *target* per animal — ørret hold where elg never go, and the target is what
 * selects the row of weights the model runs. Both facts have until now been
 * reachable only from the full layers panel: switch on "Hunt potential", scroll
 * to its option chips, pick "Elg". That is three steps to answer the single
 * question the profile exists for, and it hides the whole idea of the target
 * from anyone who never opens the panel.
 *
 * So this is the profile switch one level down — pick the quarry, and the
 * surface that models it comes on with it. It owns no state of its own: it
 * reads and writes the same per-device layer state the panel does, through the
 * narrow seam below, so the two can never disagree about what is drawn.
 *
 * Shared rather than written twice because it is the arithmetic of "which
 * surface is on and what is it tuned for", which is exactly the shape the
 * parity checklist says belongs in `@atlas/app-hooks`; each client renders the
 * result in its own idiom.
 */

/** The option key every derived surface declares its animal under. */
export const POTENTIAL_TARGET_KEY = 'target';

/**
 * The slice of a client's layer controller this needs — web's `LayerCatalog`
 * and Android's `OverlaysController` both satisfy it structurally. Narrow on
 * purpose: a quarry switch has no business with profile presets.
 */
export interface PotentialLayerAccess {
  /** The whole catalog — every profile offers every layer. */
  readonly catalog: readonly LayerMeta[];
  /**
   * The active profile. The quarry switch is Fish & Hunt's own control, so it
   * offers only the derived surfaces tagged for this profile: the rows stay in
   * every profile's layer list, but a quarry chip over the Drive map would be
   * noise. Outside Fish & Hunt the switch is therefore empty.
   */
  readonly profileId: string;
  isOn: (id: string) => boolean;
  setOn: (id: string, on: boolean) => void;
  optionsFor: (meta: LayerMeta) => Record<string, string>;
  setOption: (meta: LayerMeta, key: string, value: string) => void;
  opacityFor: (id: string) => number;
  setOpacity: (id: string, opacity: number) => void;
}

/** One animal a surface can be tuned for. */
export interface PotentialTargetChoice {
  /** The derived layer that models it, e.g. `hunt`. */
  readonly layer: string;
  /** That layer's title, e.g. `Hunt potential` — the group heading. */
  readonly layerTitle: string;
  /** The stored option value, e.g. `elg`. */
  readonly value: string;
  /** What the user reads, e.g. `Elg`. */
  readonly label: string;
  /** One line on what choosing it changes about the arithmetic. */
  readonly caption?: string;
  /** Picker heading within the surface, e.g. `Forest grouse`. */
  readonly group?: string;
  /** Whether this is the surface and target currently drawn. */
  readonly active: boolean;
}

/** One derived surface and everything it can be tuned for. */
export interface PotentialTargetGroup {
  readonly layer: string;
  readonly title: string;
  /** A fisher casts, a hunter looks — the surface's own vocabulary. */
  readonly vocabulary: SurfaceVocabulary;
  readonly choices: readonly PotentialTargetChoice[];
  /**
   * The same choices under their headings, in catalog order — what a client
   * renders. A surface whose targets carry no group is one untitled section.
   */
  readonly sections: readonly OptionChoiceSection<PotentialTargetChoice>[];
}

/** Automatic, which follows the date, or a season picked to plan for. */
export interface PotentialSeasonChoice {
  readonly value: string;
  readonly choices: readonly { readonly value: string; readonly label: string }[];
  set: (value: string) => void;
}

/** The season choice of one surface, with the season Automatic stands for today spelled out. */
export function potentialSeason(
  meta: LayerMeta,
  layers: Pick<PotentialLayerAccess, 'optionsFor' | 'setOption'>,
): PotentialSeasonChoice | null {
  const option = meta.options?.find((candidate) => candidate.key === SEASON_OPTION);
  if (!option) return null;
  const today = option.choices.find((choice) => choice.value === seasonAt(new Date()));
  return {
    value: layers.optionsFor(meta)[SEASON_OPTION] ?? option.defaultValue,
    choices: option.choices.map(({ value, label }) => ({
      value,
      label:
        value === SEASON_AUTOMATIC && today
          ? tr('Automatic ({season})', { season: today.label.toLowerCase() })
          : label,
    })),
    set: (value) => layers.setOption(meta, SEASON_OPTION, value),
  };
}

/** Where the active surface is fished from; null for a surface that is not asked. */
export function potentialFrom(
  meta: LayerMeta,
  layers: Pick<PotentialLayerAccess, 'optionsFor' | 'setOption'>,
): PotentialSeasonChoice | null {
  const option = meta.options?.find((candidate) => candidate.key === FISHING_FROM_OPTION);
  if (!option) return null;
  return {
    value: layers.optionsFor(meta)[FISHING_FROM_OPTION] ?? option.defaultValue,
    choices: option.choices,
    set: (value) => layers.setOption(meta, FISHING_FROM_OPTION, value),
  };
}

export interface PotentialTargetSwitch {
  /**
   * Every derived surface in the active profile's catalog, with its targets.
   * Empty outside Fish & Hunt — and on a server with no derive service — which
   * is what a client should hide the control on, rather than testing the
   * profile id itself.
   */
  readonly groups: readonly PotentialTargetGroup[];
  /** The animal currently drawn, or null when no derived surface is on. */
  readonly active: PotentialTargetChoice | null;
  /** Draw this surface tuned for this animal, and no other derived surface. */
  select: (layer: string, value: string) => void;
  /** Switch to shore fishing; null when it is already drawn or not on offer. */
  selectShore: (() => void) | null;
  /** What the map's button says: the species, and a season picked instead of today's. */
  readonly summary: string | null;
  /** The season the active surface is read for; null when it reads the same all year. */
  readonly season: PotentialSeasonChoice | null;
  /** The bank or a boat, for the list of best spots; null where it makes no difference. */
  readonly from: PotentialSeasonChoice | null;
  /** How strongly the active surface is drawn, 0..1; null when none is on. */
  readonly opacity: number | null;
  setOpacity: (opacity: number) => void;
  /** The active surface's catalog row, for its legend and its texts. */
  readonly surface: LayerMeta | null;
  /** Stop drawing the active surface, leaving the raw overlays alone. */
  clear: () => void;
}

function targetOption(meta: LayerMeta): LayerOption | undefined {
  return meta.options?.find((option) => option.key === POTENTIAL_TARGET_KEY);
}

export function usePotentialTarget(layers: PotentialLayerAccess): PotentialTargetSwitch {
  const { catalog, profileId, isOn, setOn, optionsFor, setOption, opacityFor, setOpacity } = layers;

  // A derived row with no target option would be a surface tuned for nothing,
  // which the engine treats as meaningless (D4); skipping it here keeps the
  // control honest instead of rendering an empty group.
  const surfaces = useMemo(
    () =>
      catalog.filter(
        (meta) =>
          meta.derived !== undefined &&
          targetOption(meta) !== undefined &&
          layerIsContextual(meta, profileId),
      ),
    [catalog, profileId],
  );

  // At most one, and in catalog order — the same rule and the same tie-break
  // the clients' `derived` already use, because this must name the surface the
  // preparation pill and the explain card are speaking for.
  const activeSurface = useMemo(
    () => surfaces.find((meta) => isOn(meta.id)) ?? null,
    [surfaces, isOn],
  );
  const activeValue = activeSurface ? optionsFor(activeSurface)[POTENTIAL_TARGET_KEY] : undefined;

  const groups = useMemo<readonly PotentialTargetGroup[]>(
    () =>
      surfaces.map((meta) => {
        const choices = targetOption(meta)!.choices.map((choice): PotentialTargetChoice => ({
          layer: meta.id,
          layerTitle: meta.title,
          value: choice.value,
          label: choice.label,
          ...(choice.caption === undefined ? {} : { caption: choice.caption }),
          ...(choice.group === undefined ? {} : { group: choice.group }),
          active: meta.id === activeSurface?.id && choice.value === activeValue,
        }));
        return {
          layer: meta.id,
          title: meta.title,
          vocabulary: meta.derived!.vocabulary,
          choices,
          sections: optionChoiceSections(choices),
        };
      }),
    [surfaces, activeSurface, activeValue],
  );

  const active = useMemo(
    () => groups.flatMap((group) => group.choices).find((choice) => choice.active) ?? null,
    [groups],
  );

  const select = useCallback(
    (layer: string, value: string) => {
      const meta = surfaces.find((surface) => surface.id === layer);
      if (!meta) return;
      setOption(meta, POTENTIAL_TARGET_KEY, value);
      // The surfaces are opinions about the same ground, so exactly one is on:
      // stacked, two ramps render a colour nobody can read. The others are
      // switched off *explicitly* rather than skipped when already off — one may
      // be on only by the profile's default, which needs overriding to stick.
      for (const other of surfaces) setOn(other.id, other.id === layer);
    },
    [surfaces, setOption, setOn],
  );

  const clear = useCallback(() => {
    if (activeSurface) setOn(activeSurface.id, false);
  }, [activeSurface, setOn]);

  const shore = groups.find((group) => group.layer === SHORE_FISHING_LAYER);
  const shoreDefault = shore?.choices[0]?.value;
  const selectShore = useMemo(
    () =>
      shoreDefault === undefined || activeSurface?.id === SHORE_FISHING_LAYER
        ? null
        : () => select(SHORE_FISHING_LAYER, shoreDefault),
    [shoreDefault, activeSurface, select],
  );

  const season = useMemo(
    () => (activeSurface ? potentialSeason(activeSurface, { optionsFor, setOption }) : null),
    [activeSurface, optionsFor, setOption],
  );
  const pickedSeason =
    season && season.value !== SEASON_AUTOMATIC
      ? season.choices.find((choice) => choice.value === season.value)?.label
      : undefined;
  const from = useMemo(
    () => (activeSurface ? potentialFrom(activeSurface, { optionsFor, setOption }) : null),
    [activeSurface, optionsFor, setOption],
  );
  const setActiveOpacity = useCallback(
    (opacity: number) => {
      if (activeSurface) setOpacity(activeSurface.id, opacity);
    },
    [activeSurface, setOpacity],
  );

  return {
    groups,
    active,
    select,
    selectShore,
    summary: active && [active.label, pickedSeason].filter(Boolean).join(' · '),
    season,
    from,
    opacity: activeSurface ? opacityFor(activeSurface.id) : null,
    setOpacity: setActiveOpacity,
    surface: activeSurface,
    clear,
  };
}
