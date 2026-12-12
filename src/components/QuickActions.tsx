import { Pressable, StyleSheet, Text, View, type PressableStateCallbackType } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { PressMotion } from '@/components/PressMotion';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';

type PressState = PressableStateCallbackType & { focused?: boolean };

export type QuickAction = { key: string; label: string; icon: IconName; onPress: () => void; disabled?: boolean };

/** A row of shortcut tiles: an icon over a short label, as in the dashboards of the design reference. */
export function QuickActions({ actions }: { actions: QuickAction[] }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <View style={styles.row}>
      {actions.map((action) => (
        <Pressable
          key={action.key}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          accessibilityState={{ disabled: Boolean(action.disabled) }}
          disabled={action.disabled}
          onPress={action.onPress}
          style={({ focused }: PressState) => [styles.cell, focused && styles.focused, action.disabled && styles.disabled]}
        >
          {({ pressed }) => (
            <PressMotion pressed={pressed} scale={0.95} style={[styles.tile, pressed && styles.pressed]}>
              <View style={styles.badge}><Icon name={action.icon} size={21} color={colors.tealDark} /></View>
              <Text style={styles.label} numberOfLines={2}>{action.label}</Text>
            </PressMotion>
          )}
        </Pressable>
      ))}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    row: { flexDirection: 'row', gap: Space.sm },
    cell: { flex: 1, minWidth: 0, borderRadius: Radius.panel },
    // Fills the cell, so a two-line label never makes one tile taller than its neighbours.
    tile: { flexGrow: 1, alignItems: 'center', gap: Space.sm, paddingVertical: Space.md, paddingHorizontal: Space.xs, minHeight: 92, borderRadius: Radius.panel, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    pressed: { backgroundColor: colors.subtle },
    focused: { outlineColor: colors.focus, outlineWidth: 2, outlineStyle: 'solid', outlineOffset: 2 },
    disabled: { opacity: 0.5 },
    badge: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    label: { color: colors.ink, fontSize: 12, lineHeight: 15, fontWeight: '600', textAlign: 'center' },
  });
}
