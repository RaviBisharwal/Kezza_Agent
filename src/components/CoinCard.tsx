import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { PressMotion } from '@/components/PressMotion';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';

/** The gold "K" Kezza Coin. */
export function CoinMark({ size = 46 }: { size?: number }) {
  const colors = useAppColors();
  return (
    <View aria-hidden style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.coin, borderWidth: Math.max(2, size / 18), borderColor: colors.coinRim, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: colors.coinInk, fontSize: size * 0.46, lineHeight: size * 0.58, fontWeight: '800' }}>K</Text>
    </View>
  );
}

/** Teal balance card with the gold coin, as at the top of the reference dashboards. Pressable when `onPress` is given. */
export function CoinCard({ title, value, caption, footer, onPress, actionLabel }: {
  title: string;
  value: string;
  caption?: string;
  footer?: ReactNode;
  onPress?: () => void;
  /** What pressing the card does, read after the balance by screen readers. */
  actionLabel?: string;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const summary = [title, value, caption].filter(Boolean).join(', ');
  const body = (pressed: boolean) => (
    <PressMotion pressed={pressed} scale={0.98}>
      <LinearGradient colors={colors.cardGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.card}>
        <View style={styles.row}>
          <CoinMark />
          <View style={styles.copy}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
            {caption ? <Text style={styles.caption}>{caption}</Text> : null}
          </View>
          {onPress ? <Icon name="chevron-right" size={24} color={colors.onCard} /> : null}
        </View>
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </LinearGradient>
    </PressMotion>
  );
  if (!onPress) return <View accessible accessibilityLabel={summary}>{body(false)}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={summary} accessibilityHint={actionLabel} onPress={onPress} style={styles.pressable}>
      {({ pressed }) => body(pressed)}
    </Pressable>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    pressable: { borderRadius: Radius.panel + 4 },
    card: { borderRadius: Radius.panel + 4, padding: Space.lg + 2, gap: Space.md, overflow: 'hidden' },
    row: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    copy: { flex: 1, minWidth: 0, gap: 2 },
    title: { color: colors.onCardMuted, fontSize: 13, fontWeight: '600' },
    value: { color: colors.onCard, fontSize: 30, lineHeight: 36, fontWeight: '800', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
    caption: { color: colors.onCardMuted, fontSize: 12, lineHeight: 16 },
    footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.35)', paddingTop: Space.md },
  });
}
