import { defineSetting, isThemeMode, type ColorScheme, type ThemeMode } from '@atlas/core';
import { useCallback } from 'react';
import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

const THEME_SETTING = defineSetting<ThemeMode>({
  key: 'local.appearance.theme',
  scope: 'local',
  defaultValue: 'system',
  decode: (raw) => (isThemeMode(raw) ? raw : undefined),
  encode: (mode) => mode,
});

export type ThemeModeSettings = SettingsAccess;

export interface ThemeModeController {
  mode: ThemeMode;
  colorScheme: ColorScheme;
  setMode: (mode: ThemeMode) => void;
}

/** Persisted per-device theme preference, resolved against the live OS scheme. */
export function useThemeMode(
  settings: ThemeModeSettings,
  systemColorScheme: ColorScheme,
): ThemeModeController {
  const { value: mode, setValue } = usePersistedSetting(settings, THEME_SETTING);
  const setMode = useCallback((next: ThemeMode) => void setValue(next), [setValue]);

  return {
    mode,
    colorScheme: mode === 'system' ? systemColorScheme : mode,
    setMode,
  };
}
