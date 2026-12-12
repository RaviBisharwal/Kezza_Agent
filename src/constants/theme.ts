import { useThemeStore } from '@/store/theme-store';

export const LightColors = {
  ink: '#123044',
  inkMuted: '#476475',
  teal: '#007680',
  tealDark: '#005B63',
  brand: '#00ABBA',
  gold: '#D6B46A',
  onTeal: '#FFFFFF',
  canvas: '#F7FAFA',
  surface: '#FFFFFF',
  subtle: '#F2F8F8',
  line: '#D9E7E9',
  inputLine: '#789398',
  focus: '#008C99',
  scrim: 'rgba(10, 35, 49, 0.50)',
  softTeal: '#DDF5F5',
  green: '#146745',
  greenSoft: '#E2F6ED',
  amber: '#7C5014',
  amberSoft: '#FBF1DB',
  red: '#A43639',
  redSoft: '#FCEBEC',
  redFill: '#A43639',
  onRed: '#FFFFFF',
  white: '#FFFFFF',
  sidebar: '#073942',
  sidebarInk: '#F3FCFC',
  sidebarMuted: '#B4D9DC',
  sidebarLine: '#25606A',
  sidebarActive: '#087781',
  sidebarActiveInk: '#FFFFFF',
  sidebarHover: '#0C4C56',
};

export const DarkColors = {
  ink: '#F0F8FB',
  inkMuted: '#B5D0D5',
  teal: '#7DE1E4',
  tealDark: '#9BEBED',
  brand: '#52D1D4',
  gold: '#E1C07D',
  onTeal: '#073740',
  canvas: '#0C1E27',
  surface: '#152E38',
  subtle: '#1B3942',
  line: '#36535C',
  inputLine: '#76949B',
  focus: '#7DE1E4',
  scrim: 'rgba(4, 16, 22, 0.68)',
  softTeal: '#214954',
  green: '#B7D9C5',
  greenSoft: '#253F36',
  amber: '#E9C78B',
  amberSoft: '#413421',
  red: '#F3B3AA',
  redSoft: '#4A2E31',
  redFill: '#A4403A',
  onRed: '#FFFFFF',
  white: '#FFFFFF',
  sidebar: '#082831',
  sidebarInk: '#F0F8FB',
  sidebarMuted: '#B5D0D5',
  sidebarLine: '#2D5059',
  sidebarActive: '#1A5862',
  sidebarActiveInk: '#F0F8FB',
  sidebarHover: '#17414B',
};

export type ThemeColors = typeof LightColors;

/** Compatibility default for modules that do not need a live theme. */
export const Colors = LightColors;

export function useAppColors(): ThemeColors {
  const mode = useThemeStore((state) => state.mode);
  return mode === 'dark' ? DarkColors : LightColors;
}

export const Space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 };
export const Radius = { control: 10, panel: 14 };
