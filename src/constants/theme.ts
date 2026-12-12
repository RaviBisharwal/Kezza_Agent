import type { TextStyle } from 'react-native';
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
  // Brand accents from the design reference. Fills and icons only: body text keeps the AA-contrast inks above.
  success: '#16A36A',
  danger: '#DC5353',
  goldSoft: '#FBF3DF',
  coin: '#E7BE5C',
  coinRim: '#F5DB8A',
  coinInk: '#432A0B',
  // Wallet cards and the admin access screen. Their text is white, so each gradient stays dark enough for it.
  cardGradient: ['#006D76', '#0A929E'] as const,
  heroGradient: ['#0B5560', '#062E35'] as const,
  onCard: '#FFFFFF',
  onCardMuted: '#D3F1F3',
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
  success: '#5BD19A',
  danger: '#F08A8A',
  goldSoft: '#3D3424',
  coin: '#E7BE5C',
  coinRim: '#F5DB8A',
  coinInk: '#432A0B',
  cardGradient: ['#0E5560', '#137A85'] as const,
  heroGradient: ['#0A3B43', '#04222A'] as const,
  onCard: '#FFFFFF',
  onCardMuted: '#CBE9EC',
};

export type ThemeColors = { [Key in keyof typeof LightColors]: (typeof LightColors)[Key] extends readonly string[] ? readonly [string, string] : string };

/** Compatibility default for modules that do not need a live theme. */
export const Colors = LightColors;

export function useAppColors(): ThemeColors {
  const mode = useThemeStore((state) => state.mode);
  return mode === 'dark' ? DarkColors : LightColors;
}

export const Space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 };
export const Radius = { control: 10, panel: 14 };

/** Shared type scale, so screens keep the same hierarchy as the design reference. */
export const Type = {
  display: { fontSize: 30, lineHeight: 36, fontWeight: '800', letterSpacing: -0.6 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '800', letterSpacing: -0.4 },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  body: { fontSize: 14, lineHeight: 20 },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  figure: { fontSize: 20, lineHeight: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
} satisfies Record<string, TextStyle>;
