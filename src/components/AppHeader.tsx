import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { KezzaBrand } from '@/components/KezzaBrand';
import { useAppColors, type ThemeColors } from '@/constants/theme';

export type HeaderAction = { icon: IconName; label: string; onPress: () => void };

/** Centred Kezza logo with an optional round action on the right, as at the top of the reference dashboards. */
export function AppHeader({ action }: { action?: HeaderAction }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <View style={styles.bar}>
      <View style={styles.side} />
      <KezzaBrand compact />
      <View style={styles.side}>
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            hitSlop={6}
            onPress={action.onPress}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          >
            <Icon name={action.icon} size={20} color={colors.ink} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    side: { width: 42, alignItems: 'flex-end' },
    action: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    pressed: { backgroundColor: colors.subtle },
  });
}
