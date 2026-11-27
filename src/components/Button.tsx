import type { PropsWithChildren } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';

export function Button({ children, onPress, loading = false, disabled = false, variant = 'primary' }: PropsWithChildren<{
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'quiet' | 'onDark';
}>) {
  const secondary = variant === 'secondary';
  const quiet = variant === 'quiet';
  const onDark = variant === 'onDark';
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [styles.button, secondary && styles.secondary, quiet && styles.quiet, onDark && styles.onDark, (disabled || loading) && styles.disabled, pressed && styles.pressed]}
    >
      {loading ? <ActivityIndicator color={secondary || quiet || onDark ? colors.tealDark : colors.onTeal} /> : <Text style={[styles.label, (secondary || quiet || onDark) && styles.secondaryLabel]}>{children}</Text>}
    </Pressable>
  );
}

export function InlineNotice({ children, tone = 'info' }: PropsWithChildren<{ tone?: 'info' | 'success' | 'error' }>) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const palette = tone === 'success' ? { background: colors.greenSoft, color: colors.green } : tone === 'error' ? { background: colors.redSoft, color: colors.red } : { background: colors.softTeal, color: colors.tealDark };
  return <View style={[styles.notice, { backgroundColor: palette.background }]}><Text style={[styles.noticeText, { color: palette.color }]}>{children}</Text></View>;
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  button: { minHeight: 52, borderRadius: 18, backgroundColor: colors.teal, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Space.xl },
  secondary: { backgroundColor: colors.softTeal, borderColor: colors.line, borderWidth: 1 },
  onDark: { backgroundColor: '#E4F8FB', borderColor: '#BDE9F0', borderWidth: 1 },
  quiet: { backgroundColor: 'transparent' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.78 },
  label: { color: colors.onTeal, fontSize: 15, fontWeight: '800' },
  secondaryLabel: { color: colors.tealDark },
  notice: { padding: Space.md, borderRadius: 12 },
  noticeText: { fontSize: 13, lineHeight: 19, fontWeight: '600' },
}); }
