import { StyleSheet, View } from 'react-native';
import { useAppColors } from '@/constants/theme';

/** Horizontal progress bar. `value` is a fraction from 0 to 1; `label` names it for screen readers. */
export function ProgressBar({ value, label, height = 6, onDark = false }: { value: number; label: string; height?: number; onDark?: boolean }) {
  const colors = useAppColors();
  const fraction = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}
      style={[styles.track, { height, borderRadius: height / 2, backgroundColor: onDark ? colors.sidebarLine : colors.softTeal }]}
    >
      <View style={[styles.fill, { width: `${fraction * 100}%`, backgroundColor: onDark ? colors.gold : colors.tealDark }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { overflow: 'hidden', alignSelf: 'stretch' },
  fill: { height: '100%' },
});
