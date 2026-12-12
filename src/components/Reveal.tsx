import { useEffect, useState, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Fades its content in and eases it into place once, when it mounts.
 * The content appears at once when the system asks for reduced motion.
 * Every prop is read at mount, so re-renders never restart the entrance.
 */
export function Reveal({ children, delay = 0, duration = 280, offset = 10, scaleFrom = 1, style }: PropsWithChildren<{
  /** Milliseconds to wait before the entrance starts. */
  delay?: number;
  duration?: number;
  /** Points the content rises while it fades in. */
  offset?: number;
  /** Starting scale. Below 1, the content settles with a slight overshoot. */
  scaleFrom?: number;
  style?: StyleProp<ViewStyle>;
}>) {
  const [motion] = useState(() => {
    const progress = new Animated.Value(0);
    return {
      progress,
      animation: Animated.timing(progress, {
        toValue: 1,
        delay,
        duration,
        easing: scaleFrom < 1 ? Easing.out(Easing.back(1.7)) : Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
        isInteraction: false,
      }),
      style: {
        opacity: progress,
        transform: [
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [offset, 0] }) },
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [scaleFrom, 1] }) },
        ],
      },
    };
  });

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (!mounted) return;
      if (reduceMotion) motion.progress.setValue(1);
      else motion.animation.start();
    }, () => { if (mounted) motion.progress.setValue(1); });
    return () => {
      mounted = false;
      motion.animation.stop();
    };
  }, [motion]);

  return <Animated.View style={[style, motion.style]}>{children}</Animated.View>;
}
