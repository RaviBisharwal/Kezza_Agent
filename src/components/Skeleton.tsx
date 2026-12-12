import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { useAppColors } from '@/constants/theme';

/** Placeholder block that gently pulses while content loads. It holds still when the system asks for reduced motion. */
export function Skeleton({ width = '100%', height = 14, radius = 6, style }: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useAppColors();
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    let mounted = true;
    const pulse = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 0.45, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== 'web', isInteraction: false }),
      Animated.timing(opacity, { toValue: 1, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== 'web', isInteraction: false }),
    ]));
    void AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (mounted && !reduceMotion) pulse.start();
    }, () => {});
    return () => {
      mounted = false;
      pulse.stop();
    };
  }, [opacity]);

  return <Animated.View aria-hidden style={[{ width, height, borderRadius: radius, backgroundColor: colors.subtle, opacity }, style]} />;
}
