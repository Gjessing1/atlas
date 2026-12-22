import {
  DEFAULT_MAP_STYLE_OVERRIDES,
  jsonSetting,
  sanitizeMapStyleOverrides,
  type MapStyleOverrides,
} from '@atlas/core';
import { useCallback } from 'react';
import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

const STYLE_SETTING = jsonSetting<MapStyleOverrides>({
  key: 'local.map.style-overrides',
  scope: 'local',
  defaultValue: DEFAULT_MAP_STYLE_OVERRIDES,
  parse: sanitizeMapStyleOverrides,
});

export type MapStyleSettings = SettingsAccess;

export interface MapStyleEditorController {
  value: MapStyleOverrides;
  setColor: (
    key: 'landColor' | 'waterColor' | 'roadColor' | 'pathColor',
    value: string | null,
  ) => void;
  setLabelScale: (value: number) => void;
  setPoiScale: (value: number) => void;
  reset: () => void;
}

/** Persisted, per-device map-style edits shared by the web and Android adapters. */
export function useMapStyleEditor(settings: MapStyleSettings): MapStyleEditorController {
  const { value, setValue } = usePersistedSetting(settings, STYLE_SETTING);

  const update = useCallback(
    (mutate: (current: MapStyleOverrides) => MapStyleOverrides) =>
      void setValue((current) => sanitizeMapStyleOverrides(mutate(current))),
    [setValue],
  );

  const setColor = useCallback(
    (key: 'landColor' | 'waterColor' | 'roadColor' | 'pathColor', color: string | null) =>
      update((current) => {
        const next = { ...current };
        if (color) next[key] = color;
        else delete next[key];
        return next;
      }),
    [update],
  );

  const setLabelScale = useCallback(
    (labelScale: number) => update((current) => ({ ...current, labelScale })),
    [update],
  );
  const setPoiScale = useCallback(
    (poiScale: number) => update((current) => ({ ...current, poiScale })),
    [update],
  );
  const reset = useCallback(() => void setValue({ ...DEFAULT_MAP_STYLE_OVERRIDES }), [setValue]);

  return { value, setColor, setLabelScale, setPoiScale, reset };
}
