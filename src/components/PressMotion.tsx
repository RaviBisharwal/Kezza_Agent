import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';

export function useMobileControls() {
  const { width } = useWindowDimensions();
  return Platform.OS !== 'web' || width < 760;
}

export function PressMotion({ pressed, children, scale = 0.97, style }: {
  pressed: boolean;
  children: ReactNode;
  scale?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const mobile = useMobileControls();
  const [reduceMotion, setReduceMotion] = useState(true);
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!mobile) return;
    let active = true;
    function update(preference: boolean) {
      if (active) setReduceMotion(preference);
    }
    void AccessibilityInfo.isReduceMotionEnabled().then(update, () => update(true));
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    return () => {
      active = false;
      subscription?.remove();
    };
  }, [mobile]);

  useEffect(() => {
    if (!mobile || reduceMotion) {
      progress.setValue(0);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: pressed ? 1 : 0,
      duration: pressed ? 90 : 150,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [mobile, pressed, progress, reduceMotion]);

  return (
    <Animated.View style={[style, mobile && !reduceMotion && {
      transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, scale] }) }],
    }]}>
      {children}
    </Animated.View>
  );
}
