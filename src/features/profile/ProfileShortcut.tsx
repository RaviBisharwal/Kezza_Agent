import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutRectangle,
  type ViewInstance,
} from 'react-native';
import { useGlassStyles } from '@/constants/glass';
import { Radius, useAppColors } from '@/constants/theme';
import ProfileScreen from './ProfileScreen';

const DRAG_SLOP = 7;
const OPEN_DISTANCE = 64;
const PREVIEW_DISTANCE = 190;
const MEASURE_TIMEOUT = 280;
const REVEAL_TIMEOUT = 450;
const SPRING = {
  damping: 34,
  stiffness: 390,
  overshootClamping: true,
  restDisplacementThreshold: 0.0015,
  restSpeedThreshold: 0.025,
  isInteraction: false,
  useNativeDriver: Platform.OS !== 'web',
};

type RevealGeometry = {
  avatar: LayoutRectangle;
  frame: Pick<LayoutRectangle, 'width' | 'height'>;
};

type RevealRequest = {
  animate: boolean;
  measured: boolean;
  openVelocity: number | null;
  measureTimer?: ReturnType<typeof setTimeout>;
  revealTimer?: ReturnType<typeof setTimeout>;
};

function dragProgress(distance: number) {
  return Math.max(0, Math.min(distance / PREVIEW_DISTANCE, 0.76));
}

export function ProfileShortcut({ initial, children }: { initial: string; children: (button: ReactNode) => ReactNode }) {
  const colors = useAppColors();
  const glass = useGlassStyles();
  const frame = useRef<ViewInstance>(null);
  const avatar = useRef<ViewInstance>(null);
  const frameSize = useRef({ width: 0, height: 0 });
  const reducedMotion = useRef(false);
  const activeRequest = useRef<RevealRequest | null>(null);
  const dragOffset = useRef(0);
  const [progress] = useState(() => new Animated.Value(0));
  const [geometry, setGeometry] = useState<RevealGeometry | null>(null);

  useEffect(() => {
    let mounted = true;
    const update = (enabled: boolean) => { if (mounted) reducedMotion.current = enabled; };
    void AccessibilityInfo.isReduceMotionEnabled().then(update, () => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    return () => {
      mounted = false;
      subscription?.remove();
    };
  }, []);

  useFocusEffect(useCallback(() => () => {
    clearTimeout(activeRequest.current?.measureTimer);
    clearTimeout(activeRequest.current?.revealTimer);
    activeRequest.current = null;
    progress.setValue(0);
    setGeometry(null);
  }, [progress]));

  const open = useCallback((request: RevealRequest) => {
    if (activeRequest.current !== request || request.openVelocity === null) return;
    function navigateToProfile() {
      if (activeRequest.current !== request) return;
      clearTimeout(request.revealTimer);
      activeRequest.current = null;
      router.push('/profile');
    }

    if (!request.animate) {
      navigateToProfile();
    } else if (request.measured) {
      const velocity = request.openVelocity;
      request.revealTimer = setTimeout(navigateToProfile, REVEAL_TIMEOUT);
      requestAnimationFrame(() => {
        if (activeRequest.current !== request) return;
        Animated.spring(progress, { ...SPRING, toValue: 1, velocity }).start(navigateToProfile);
      });
    }
  }, [progress]);

  const begin = useCallback((distance: number, openOnMeasure: boolean) => {
    if (activeRequest.current?.openVelocity != null) return;
    clearTimeout(activeRequest.current?.measureTimer);

    const button = avatar.current;
    const container = frame.current;
    const size = frameSize.current;
    const request: RevealRequest = {
      animate: !reducedMotion.current && size.width > 0 && size.height > 0,
      measured: false,
      openVelocity: openOnMeasure ? 0 : null,
    };
    activeRequest.current = request;
    setGeometry(null);
    progress.setValue(dragProgress(distance));

    function skipAnimation() {
      if (activeRequest.current !== request || request.measured || !request.animate) return;
      clearTimeout(request.measureTimer);
      request.animate = false;
      open(request);
    }

    if (!request.animate || !button || !container) {
      request.animate = false;
      open(request);
      return;
    }

    request.measureTimer = setTimeout(skipAnimation, MEASURE_TIMEOUT);
    try {
      button.measureLayout(container, (x, y, width, height) => {
        if (activeRequest.current !== request || !request.animate || request.measured) return;
        if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
          skipAnimation();
          return;
        }

        clearTimeout(request.measureTimer);
        setGeometry({ avatar: { x, y, width, height }, frame: size });
        request.measured = true;
        open(request);
      }, skipAnimation);
    } catch {
      skipAnimation();
    }
  }, [open, progress]);

  const cancel = useCallback(() => {
    const request = activeRequest.current;
    if (!request || request.openVelocity !== null) return;
    clearTimeout(request.measureTimer);
    activeRequest.current = null;
    if (request.measured) {
      Animated.spring(progress, { ...SPRING, toValue: 0 }).start(({ finished }) => {
        if (finished && !activeRequest.current) setGeometry(null);
      });
    }
  }, [progress]);

  // PanResponder only invokes the callbacks after receiving touch events.
  // eslint-disable-next-line react-hooks/refs
  const { panHandlers } = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy, numberActiveTouches }) => {
      const horizontal = Math.abs(dx) > DRAG_SLOP && Math.abs(dx) > Math.abs(dy);
      if (!horizontal || numberActiveTouches !== 1 || activeRequest.current?.openVelocity != null) return false;
      // PanResponder zeroes dx when it takes over from Pressable.
      dragOffset.current = -dx;
      return true;
    },
    onPanResponderGrant: () => begin(dragOffset.current, false),
    onPanResponderStart: (_, { numberActiveTouches }) => {
      if (numberActiveTouches > 1) cancel();
    },
    onPanResponderMove: (_, { dx, numberActiveTouches }) => {
      if (numberActiveTouches !== 1) cancel();
      else if (activeRequest.current?.animate) progress.setValue(dragProgress(dragOffset.current - dx));
    },
    onPanResponderRelease: (_, { dx, vx }) => {
      const request = activeRequest.current;
      if (!request || request.openVelocity !== null) return;
      const distance = dragOffset.current - dx;
      const flickedInward = distance >= 26 && vx < -0.5;
      if (distance < OPEN_DISTANCE && !flickedInward) {
        cancel();
        return;
      }
      request.openVelocity = Math.max(0, Math.min(-vx * 1000 / PREVIEW_DISTANCE, 4));
      open(request);
    },
    onPanResponderTerminate: cancel,
  }), [begin, cancel, open, progress]);

  return (
    <View
      ref={frame}
      collapsable={false}
      style={styles.frame}
      onLayout={({ nativeEvent: { layout } }) => { frameSize.current = layout; }}
    >
      {children(
        <View {...panHandlers} ref={avatar} collapsable={false} style={styles.anchor}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open profile"
            accessibilityHint="Swipe left or tap to open your profile"
            onPress={() => begin(0, true)}
            style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [
              styles.avatar,
              glass.avatar,
              (hovered || pressed) && glass.highlighted,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.initial, { color: colors.tealDark }]}>{initial}</Text>
          </Pressable>
        </View>,
      )}
      {geometry ? <ProfileReveal geometry={geometry} initial={initial} progress={progress} /> : null}
    </View>
  );
}

function ProfileReveal({ geometry, initial, progress }: { geometry: RevealGeometry; initial: string; progress: Animated.Value }) {
  const colors = useAppColors();
  const glass = useGlassStyles();
  const { avatar, frame } = geometry;
  const offsetX = avatar.x + (avatar.width - frame.width) / 2;
  const offsetY = avatar.y + (avatar.height - frame.height) / 2;
  const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [offsetX, 0] });
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [offsetY, 0] });
  const sheet = {
    backgroundColor: progress.interpolate({ inputRange: [0, 0.85], outputRange: [glass.tint, colors.canvas], extrapolate: 'clamp' }),
    borderRadius: progress.interpolate({ inputRange: [0, 1], outputRange: [Radius.control, 0] }),
    transform: [
      { translateX },
      { translateY },
      { scaleX: progress.interpolate({ inputRange: [0, 1], outputRange: [avatar.width / frame.width, 1] }) },
      { scaleY: progress.interpolate({ inputRange: [0, 1], outputRange: [avatar.height / frame.height, 1] }) },
    ],
  };

  return (
    <View
      {...Platform.select({ web: { inert: true } })}
      style={styles.overlay}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: colors.sidebar },
          { opacity: progress.interpolate({ inputRange: [0, 0.78], outputRange: [0, 0.24], extrapolate: 'clamp' }) },
        ]}
      />
      <Animated.View style={[StyleSheet.absoluteFill, styles.sheet, sheet]}>
        <Animated.View style={{ flex: 1, opacity: progress.interpolate({ inputRange: [0.18, 0.59], outputRange: [0, 1], extrapolate: 'clamp' }) }}>
          <ProfileScreen />
        </Animated.View>
      </Animated.View>
      <Animated.View
        style={[
          styles.avatar,
          glass.avatar,
          styles.floatingAvatar,
          {
            left: avatar.x,
            top: avatar.y,
            opacity: progress.interpolate({ inputRange: [0, 0.06, 0.3], outputRange: [1, 1, 0], extrapolate: 'clamp' }),
            transform: [
              { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -offsetX] }) },
              { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -offsetY] }) },
            ],
          },
        ]}
      >
        <Text style={[styles.initial, { color: colors.tealDark }]}>{initial}</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1 },
  anchor: { flexShrink: 0 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: Radius.control,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({ web: { touchAction: 'pan-y' } }),
  },
  pressed: { opacity: 0.8 },
  initial: { fontSize: 16, fontWeight: '700', userSelect: 'none' },
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1, pointerEvents: 'none' },
  sheet: { overflow: 'hidden', borderCurve: 'continuous' },
  floatingAvatar: { position: 'absolute' },
});
