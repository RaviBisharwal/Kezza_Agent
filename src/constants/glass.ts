import type { ViewStyle } from 'react-native';
import { DarkColors, LightColors, useAppColors, type ThemeColors } from './theme';

function createSurfaceStyles(colors: ThemeColors) {
  const surface: ViewStyle = { backgroundColor: colors.surface, borderColor: colors.line };
  const highlighted: ViewStyle = { backgroundColor: colors.softTeal, borderColor: colors.line };
  const avatar: ViewStyle = { ...highlighted, borderWidth: 1 };
  const reveal: ViewStyle = { boxShadow: '0 10px 28px rgba(16, 32, 53, 0.16)' };
  return { avatar, surface, highlighted, reveal, tint: colors.surface };
}

const light = createSurfaceStyles(LightColors);
const dark = createSurfaceStyles(DarkColors);

export function useGlassStyles() {
  return useAppColors() === DarkColors ? dark : light;
}
