import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { Card } from '@/components/Screen';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useThemeStore, type ThemeMode } from '@/store/theme-store';

const choices: { mode: ThemeMode; label: string; icon: IconName }[] = [
  { mode: 'light', label: 'Light', icon: 'sun' },
  { mode: 'dark', label: 'Dark', icon: 'moon' },
];

/** Light or dark appearance, saved on this device. Used by the partner and patient profiles. */
export function AppearanceSettings() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const mode = useThemeStore((state) => state.mode);
  const setMode = useThemeStore((state) => state.setMode);
  return (
    <Card style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>Appearance</Text>
      <View style={styles.selector} accessibilityRole="radiogroup" accessibilityLabel="Appearance">
        {choices.map((choice) => {
          const selected = mode === choice.mode;
          return (
            <Pressable
              key={choice.mode}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={choice.label}
              onPress={() => { void setMode(choice.mode); }}
              style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && styles.pressed]}
            >
              <View style={[styles.indicator, selected && styles.indicatorSelected]} aria-hidden>
                {selected ? <View style={styles.indicatorDot} /> : null}
              </View>
              <Icon name={choice.icon} size={16} color={selected ? colors.tealDark : colors.inkMuted} />
              <Text style={[styles.text, selected && styles.textSelected]}>{choice.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    card: { gap: Space.sm },
    title: { color: colors.ink, fontSize: 17, fontWeight: '700' },
    selector: { flexDirection: 'row', gap: Space.sm, marginTop: Space.xs },
    option: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: Radius.control },
    optionSelected: { borderColor: colors.teal, backgroundColor: colors.softTeal },
    indicator: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: colors.inkMuted, alignItems: 'center', justifyContent: 'center' },
    indicatorSelected: { borderColor: colors.tealDark },
    indicatorDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.tealDark },
    text: { color: colors.inkMuted, fontSize: 13, fontWeight: '600' },
    textSelected: { color: colors.tealDark },
    pressed: { opacity: 0.75 },
  });
}
