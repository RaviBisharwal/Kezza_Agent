import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { useAppColors } from '@/constants/theme';
import ProfileScreen from '@/features/profile/ProfileScreen';

function dismissProfile() {
  if (router.canDismiss()) router.dismiss();
  else router.replace('/(tabs)');
}

export default function ProfileRoute() {
  const colors = useAppColors();
  const reduceMotion = useRef(true);
  const exitAnimation = useRef<Animated.CompositeAnimation | null>(null);
  const [progress] = useState(() => new Animated.Value(0));
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    let mounted = true;
    function update(enabled: boolean) {
      if (mounted) reduceMotion.current = enabled;
    }
    void AccessibilityInfo.isReduceMotionEnabled().then(update, () => update(true));
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    return () => {
      mounted = false;
      subscription?.remove();
      exitAnimation.current?.stop();
    };
  }, []);

  function close() {
    if (exitAnimation.current || closing) return;
    setClosing(true);
    if (reduceMotion.current) {
      dismissProfile();
      return;
    }

    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 150,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    exitAnimation.current = animation;
    animation.start(({ finished }) => {
      if (finished) dismissProfile();
    });
  }

  return (
    <View style={styles.screen}>
      <Animated.View
        pointerEvents={closing ? 'none' : 'auto'}
        style={[styles.screen, {
          backgroundColor: colors.canvas,
          opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 8] }) }],
        }]}
      >
        <ProfileScreen onClose={close} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
});
