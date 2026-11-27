import { useThemeStore } from '@/store/theme-store';

export const LightColors = {
  ink: '#111A34',
  inkMuted: '#566783',
  teal: '#05AABD',
  tealDark: '#007D90',
  onTeal: '#FFFFFF',
  canvas: '#F1FCFE',
  surface: '#FFFFFF',
  line: '#CBEAF0',
  softTeal: '#E7F8FA',
  green: '#16865B',
  greenSoft: '#E8F8F0',
  amber: '#98680D',
  amberSoft: '#FFF5DE',
  red: '#B5444C',
  redSoft: '#FCEBED',
  redFill: '#B5444C',
  onRed: '#FFFFFF',
  white: '#FFFFFF',
};

export const DarkColors = {
  ink: '#F3F7FC',
  inkMuted: '#A8B6CC',
  teal: '#32C2D0',
  tealDark: '#70D7E1',
  onTeal: '#07131E',
  canvas: '#0B1220',
  surface: '#121D2D',
  line: '#2A3A50',
  softTeal: '#17323D',
  green: '#62D6A0',
  greenSoft: '#17372D',
  amber: '#F2C56C',
  amberSoft: '#3A301D',
  red: '#F08B95',
  redSoft: '#3B222A',
  redFill: '#8E2937',
  onRed: '#FFFFFF',
  white: '#FFFFFF',
};

export type ThemeColors = typeof LightColors;

/** Compatibility default for modules that do not need a live theme. */
export const Colors = LightColors;

export function useAppColors(): ThemeColors {
  const mode = useThemeStore((state) => state.mode);
  return mode === 'dark' ? DarkColors : LightColors;
}

export const Space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 };
