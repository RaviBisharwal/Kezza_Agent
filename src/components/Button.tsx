import type { PropsWithChildren } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type PressableStateCallbackType } from 'react-native';
import { Icon } from '@/components/Icon';
import { PressMotion, useMobileControls } from '@/components/PressMotion';
import { Radius, useAppColors, Space, type ThemeColors } from '@/constants/theme';

type ButtonState = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

export function Button({ children, onPress, loading = false, disabled = false, variant = 'primary', icon }: PropsWithChildren<{
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  /** `inverse` is a quiet button with light text, for dark backgrounds such as the admin access screen. */
  variant?: 'primary' | 'secondary' | 'quiet' | 'soft' | 'inverse';
  icon?: 'add' | 'forward';
}>) {
  const mobile = useMobileControls();
  const secondary = variant === 'secondary';
  const quiet = variant === 'quiet';
  const soft = variant === 'soft';
  const inverse = variant === 'inverse';
  const accentLabel = variant !== 'primary';
  const inactive = disabled || loading;
  const colors = useAppColors();
  const foreground = inverse ? colors.onCard : accentLabel ? colors.tealDark : colors.onTeal;
  const styles = createStyles(colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ focused }: ButtonState) => [
        styles.hitTarget,
        mobile && styles.mobileHitTarget,
        inactive && styles.disabled,
        focused && styles.focused,
      ]}
    >
      {({ pressed, hovered }: ButtonState) => (
        <PressMotion pressed={pressed && !inactive} style={[
          styles.button,
          secondary && styles.secondary,
          (quiet || inverse) && styles.quiet,
          soft && styles.soft,
          mobile && styles.mobileButton,
          mobile && (quiet || soft || inverse) && styles.mobileTextButton,
          hovered && accentLabel && !inactive && (inverse ? styles.inverseHovered : styles.hovered),
          pressed && (inverse ? styles.inversePressed : mobile && accentLabel ? styles.mobilePressed : styles.pressed),
        ]}>
          {loading ? <ActivityIndicator color={foreground} /> : (
            <>
              {icon === 'add' ? <Icon name="plus" size={18} color={foreground} /> : null}
              <Text style={[styles.label, { color: foreground }]}>{children}</Text>
              {icon === 'forward' ? <Icon name="arrow-right" size={18} color={foreground} /> : null}
            </>
          )}
        </PressMotion>
      )}
    </Pressable>
  );
}

export function InlineNotice({ children, tone = 'info' }: PropsWithChildren<{ tone?: 'info' | 'success' | 'error' }>) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const palette = tone === 'success' ? { background: colors.greenSoft, color: colors.green } : tone === 'error' ? { background: colors.redSoft, color: colors.red } : { background: colors.softTeal, color: colors.tealDark };
  return <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: palette.background, borderStartColor: palette.color }]}><Text style={[styles.noticeText, { color: palette.color }]}>{children}</Text></View>;
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  hitTarget: { borderRadius: Radius.control },
  mobileHitTarget: { borderRadius: 10 },
  button: { minHeight: 46, borderRadius: Radius.control, backgroundColor: colors.teal, flexDirection: 'row', gap: Space.sm, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Space.xl },
  mobileButton: { borderRadius: 10, paddingHorizontal: Space.lg, paddingVertical: Space.sm },
  mobileTextButton: { minHeight: 44, paddingHorizontal: Space.md },
  secondary: { backgroundColor: colors.surface, borderColor: colors.inputLine, borderWidth: 1 },
  quiet: { backgroundColor: 'transparent' },
  soft: { backgroundColor: colors.softTeal },
  hovered: { backgroundColor: colors.subtle },
  inverseHovered: { backgroundColor: 'rgba(255,255,255,0.08)' },
  inversePressed: { backgroundColor: 'rgba(255,255,255,0.14)' },
  focused: { zIndex: 1, outlineColor: colors.focus, outlineWidth: 2, outlineStyle: 'solid', outlineOffset: 2 },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.84 },
  mobilePressed: { backgroundColor: colors.softTeal, opacity: 0.78 },
  label: { flexShrink: 1, fontSize: 14, fontWeight: '700', textAlign: 'center' },
  notice: { padding: Space.md, borderRadius: Radius.control, borderStartWidth: 3 },
  noticeText: { fontSize: 13, lineHeight: 19, fontWeight: '600' },
}); }
