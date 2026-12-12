import { StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { Radius, Space, Type, useAppColors, type ThemeColors } from '@/constants/theme';

export type StatTone = 'teal' | 'gold' | 'red' | 'green';

/** One figure with its label and a tinted icon, as in the dashboard stat rows of the design reference. */
export function StatTile({ icon, label, value, tone = 'teal', compact = false }: {
  icon: IconName;
  label: string;
  value: string;
  tone?: StatTone;
  compact?: boolean;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const palette = tones(colors)[tone];
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={[styles.tile, compact && styles.compactTile]}>
      <View style={[styles.badge, compact && styles.compactBadge, { backgroundColor: palette.background }]}>
        <Icon name={icon} size={compact ? 16 : 20} color={palette.icon} />
      </View>
      <View style={styles.copy}>
        <Text style={[styles.label, compact && styles.compactLabel]} numberOfLines={2}>{label}</Text>
        <Text style={[styles.value, compact && styles.compactValue]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      </View>
    </View>
  );
}

function tones(colors: ThemeColors): Record<StatTone, { background: string; icon: string }> {
  return {
    teal: { background: colors.softTeal, icon: colors.tealDark },
    gold: { background: colors.goldSoft, icon: colors.gold },
    red: { background: colors.redSoft, icon: colors.danger },
    green: { background: colors.greenSoft, icon: colors.success },
  };
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    tile: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: Space.md, padding: Space.md, borderRadius: Radius.panel, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    // Compact tiles sit three or four to a row, so the icon goes above the text to leave the label the full width.
    compactTile: { flexDirection: 'column', alignItems: 'flex-start', gap: Space.sm, padding: Space.sm + 2 },
    badge: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    compactBadge: { width: 30, height: 30, borderRadius: 9 },
    copy: { flex: 1, minWidth: 0, gap: 2, alignSelf: 'stretch' },
    label: { ...Type.caption, color: colors.inkMuted },
    compactLabel: { fontSize: 11, lineHeight: 14 },
    value: { ...Type.figure, color: colors.ink },
    compactValue: { fontSize: 17, lineHeight: 21 },
  });
}
