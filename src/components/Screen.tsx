import type { PropsWithChildren, ReactElement, ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type RefreshControlProps, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Radius, useAppColors, Space, type ThemeColors } from '@/constants/theme';

/**
 * Safe back navigation: dismisses a modal if possible,
 * goes back in stack if there's history, or replaces to fallback.
 */
export function goBack(fallback: string = '/(auth)/login') {
  if (router.canDismiss()) {
    router.dismiss();
  } else if (router.canGoBack()) {
    router.back();
  } else {
    router.replace(fallback as Parameters<typeof router.replace>[0]);
  }
}

/** Slim sticky back-navigation bar rendered above the scroll content. */
export function BackBar({ onPress, label = 'Back' }: { onPress?: () => void; label?: string }) {
  const colors = useAppColors();
  const styles = createBarStyles(colors);
  const handlePress = onPress ?? (() => goBack());
  return (
    <View style={styles.bar}>
      <Pressable
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={`Go back: ${label}`}
        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
      >
        <View style={styles.arrowBadge}>
          <Text style={styles.arrowText} aria-hidden>‹</Text>
        </View>
        <Text style={styles.label} numberOfLines={1}>{label}</Text>
      </Pressable>
    </View>
  );
}

export function Screen({ children, scroll = true, bottom, header, refreshControl, wide = false }: PropsWithChildren<{ scroll?: boolean; bottom?: ReactNode; header?: ReactNode; refreshControl?: ReactElement<RefreshControlProps> | null; wide?: boolean }>) {
  const colors = useAppColors();
  const styles = createScreenStyles(colors);
  return (
    <SafeAreaView style={[styles.safe, wide && styles.wideSafe]} edges={['top', 'left', 'right']}>
      {header ?? null}
      {scroll ? <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets refreshControl={refreshControl ?? undefined}>{children}</ScrollView> : <View style={styles.content}>{children}</View>}
      {bottom}
    </SafeAreaView>
  );
}

export function PageHeading({ eyebrow, title, subtitle, centered, inverse }: { eyebrow?: string; title: string; subtitle?: string; centered?: boolean; inverse?: boolean }) {
  const colors = useAppColors();
  const styles = createScreenStyles(colors);
  return (
    <View style={[styles.heading, centered && { alignItems: 'center' }]}>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text accessibilityRole="header" style={[styles.title, centered && { textAlign: 'center' }, inverse && { color: colors.sidebarInk }]}>{title}</Text>
      {subtitle ? <Text style={[styles.subtitle, centered && { textAlign: 'center' }, inverse && { color: colors.sidebarMuted }]}>{subtitle}</Text> : null}
    </View>
  );
}

export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const colors = useAppColors();
  const styles = createScreenStyles(colors);
  return <View style={[styles.card, style]}>{children}</View>;
}

function createBarStyles(colors: ThemeColors) { return StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Space.lg,
    paddingVertical: Space.xs + 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.surface,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space.xs,
    paddingVertical: Space.xs,
    paddingHorizontal: Space.xs,
    borderRadius: Radius.control,
  },
  pressed: { opacity: 0.5 },
  arrowBadge: {
    width: 32,
    height: 32,
    borderRadius: Radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowText: {
    color: colors.tealDark,
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 26,
    includeFontPadding: false,
    textAlignVertical: 'center',
    marginTop: -1,
  },
  label: {
    color: colors.tealDark,
    fontSize: 15,
    fontWeight: '700',
  },
}); }

function createScreenStyles(colors: ThemeColors) { return StyleSheet.create({
  safe: { flex: 1, width: '100%', maxWidth: 480, alignSelf: 'center', backgroundColor: colors.canvas },
  wideSafe: { maxWidth: 1440 },
  content: { padding: Space.xl, paddingBottom: Space.xxl, gap: Space.lg, flexGrow: 1 },
  heading: { gap: Space.xs, marginBottom: Space.xs },
  eyebrow: { color: colors.inkMuted, fontSize: 12, fontWeight: '600' },
  title: { color: colors.ink, fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.5 },
  subtitle: { color: colors.inkMuted, fontSize: 14, lineHeight: 21, marginTop: 2 },
  card: { backgroundColor: colors.surface, borderRadius: Radius.panel, borderColor: colors.line, borderWidth: 1, padding: Space.xl, gap: Space.md },
}); }
