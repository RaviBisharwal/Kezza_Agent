import * as SecureStore from 'expo-secure-store';
import { Appearance, Platform } from 'react-native';
import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark';

type ThemeState = {
  mode: ThemeMode;
  isHydrated: boolean;
  hydrate: () => Promise<void>;
  setMode: (mode: ThemeMode) => Promise<void>;
};

const THEME_KEY = 'kezza_agent_theme_mode';

async function readMode(): Promise<ThemeMode | null> {
  try {
    const value = Platform.OS === 'web'
      ? localStorage.getItem(THEME_KEY)
      : await SecureStore.getItemAsync(THEME_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}

async function saveMode(mode: ThemeMode) {
  try {
    if (Platform.OS === 'web') localStorage.setItem(THEME_KEY, mode);
    else await SecureStore.setItemAsync(THEME_KEY, mode);
  } catch {
    // The current session still changes even if device storage is unavailable.
  }
}

function applyNativeAppearance(mode: ThemeMode) {
  if (Platform.OS !== 'web') Appearance.setColorScheme(mode);
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: 'light',
  isHydrated: false,
  hydrate: async () => {
    const mode = await readMode();
    const resolvedMode = mode ?? 'light';
    applyNativeAppearance(resolvedMode);
    set({ mode: resolvedMode, isHydrated: true });
  },
  setMode: async (mode) => {
    set({ mode });
    applyNativeAppearance(mode);
    await saveMode(mode);
  },
}));
