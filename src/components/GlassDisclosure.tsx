import { useEffect, useState, type PropsWithChildren } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useGlassStyles } from '@/constants/glass';
import { Space, useAppColors } from '@/constants/theme';

type DisclosureProps = PropsWithChildren<{
  title: string;
  summary?: string;
  details?: string;
  expanded: boolean;
  onPress: () => void;
  compact?: boolean;
}>;

type PressState = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

export function GlassDisclosure({ title, summary, details, expanded, onPress, compact, children }: DisclosureProps) {
  const colors = useAppColors();
  const glass = useGlassStyles();

  return (
    <View style={[styles.shell, compact && styles.compactShell, expanded ? glass.highlighted : glass.surface]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onPress}
        style={({ pressed, hovered, focused }: PressState) => [
          styles.trigger,
          compact && styles.compactTrigger,
          (pressed || hovered || focused) && glass.highlighted,
        ]}
      >
        <View style={styles.copy}>
          <Text style={[styles.title, compact && styles.compactTitle, { color: expanded ? colors.tealDark : colors.ink }]}>{title}</Text>
          {summary ? <Text style={[styles.summary, { color: colors.inkMuted }]}>{summary}</Text> : null}
          {expanded && details ? (
            <DisclosureBody>
              <Text style={[styles.details, { color: colors.ink }]}>{details}</Text>
            </DisclosureBody>
          ) : null}
        </View>
        <View style={[styles.indicator, { backgroundColor: colors.softTeal }]} aria-hidden>
          <Text style={[styles.indicatorGlyph, { color: colors.tealDark }]}>{expanded ? '−' : '+'}</Text>
        </View>
      </Pressable>
      {expanded && children ? (
        <DisclosureBody style={[styles.body, { borderTopColor: colors.line }]}>{children}</DisclosureBody>
      ) : null}
    </View>
  );
}

function DisclosureBody({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    let mounted = true;
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (!mounted) return;
      if (reduceMotion) progress.setValue(1);
      else animation.start();
    }, () => { if (mounted) progress.setValue(1); });

    return () => {
      mounted = false;
      animation.stop();
    };
  }, [progress]);

  return (
    <Animated.View
      style={[style, {
        opacity: progress,
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-5, 0] }) }],
      }]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  shell: { borderRadius: 15, borderCurve: 'continuous', borderWidth: 1, overflow: 'hidden' },
  compactShell: { borderRadius: 11 },
  trigger: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.sm, minHeight: 48, paddingHorizontal: Space.md, paddingVertical: Space.sm },
  compactTrigger: { minHeight: 40, paddingHorizontal: Space.sm + 2, paddingVertical: Space.xs },
  copy: { flex: 1, alignSelf: 'center', gap: Space.xs },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '800' },
  compactTitle: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  summary: { fontSize: 12, lineHeight: 17 },
  details: { fontSize: 12, lineHeight: 18, marginTop: Space.xs },
  indicator: { height: 24, width: 24, marginTop: 2, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  indicatorGlyph: { fontSize: 17, lineHeight: 22, fontWeight: '800', includeFontPadding: false },
  body: { borderTopWidth: StyleSheet.hairlineWidth, padding: Space.sm, gap: 6 },
});
