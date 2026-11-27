import { Platform, type ViewStyle } from 'react-native';
import { useThemeStore } from '@/store/theme-store';

function createGlassStyles(dark: boolean) {
  const tint = dark ? 'rgba(23, 35, 52, 0.82)' : 'rgba(221, 247, 250, 0.76)';
  const sheen = dark ? 'rgba(216, 240, 255, 0.16)' : 'rgba(255, 255, 255, 0.84)';
  const haze = dark ? 'rgba(164, 206, 238, 0.04)' : 'rgba(255, 255, 255, 0.12)';
  const shade = dark ? 'rgba(1, 7, 17, 0.3)' : 'rgba(14, 156, 177, 0.12)';
  const rim = dark ? 'rgba(206, 237, 255, 0.24)' : 'rgba(255, 255, 255, 0.92)';
  const rimBottom = dark ? 'rgba(165, 219, 242, 0.08)' : 'rgba(33, 145, 166, 0.1)';
  const inset = `inset 0 1px 1px ${rim}, inset 0 -1px 1px ${rimBottom}`;
  const ambient = dark ? 'rgba(0, 0, 0, 0.34)' : 'rgba(10, 117, 137, 0.14)';

  const frost = Platform.select({
    web: {
      backgroundImage: `radial-gradient(ellipse at top left, ${sheen}, ${haze} 60%, ${shade})`,
      backdropFilter: dark ? 'blur(24px) saturate(155%)' : 'blur(18px) saturate(170%)',
    },
    default: {
      experimental_backgroundImage: `linear-gradient(145deg, ${sheen}, ${haze} 56%, ${shade})`,
    },
  });

  const surface: ViewStyle = {
    ...frost,
    backgroundColor: dark ? 'rgba(24, 37, 55, 0.88)' : 'rgba(243, 252, 253, 0.78)',
    borderColor: dark ? '#364D64' : '#BFE5ED',
    boxShadow: inset,
  };

  const avatar: ViewStyle = {
    ...surface,
    backgroundColor: tint,
    borderWidth: 1,
    boxShadow: `${inset}, 0 4px 12px ${ambient}`,
  };

  const highlighted: ViewStyle = {
    ...surface,
    backgroundColor: dark ? 'rgba(30, 62, 75, 0.94)' : 'rgba(219, 246, 250, 0.92)',
    borderColor: dark ? '#448698' : '#82CED9',
    boxShadow: `${inset}, 0 2px 8px ${ambient}`,
  };

  const reveal: ViewStyle = {
    ...frost,
    boxShadow: `${inset}, 0 16px 44px ${ambient}`,
  };

  return { avatar, surface, highlighted, reveal, tint };
}

const lightGlass = createGlassStyles(false);
const darkGlass = createGlassStyles(true);

export function useGlassStyles() {
  const mode = useThemeStore((state) => state.mode);
  return mode === 'dark' ? darkGlass : lightGlass;
}
