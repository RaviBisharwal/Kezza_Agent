import { StyleSheet, Text, View } from 'react-native';
import { useAppColors } from '@/constants/theme';

export function KezzaBrand({ inverse = false, compact = false }: { inverse?: boolean; compact?: boolean }) {
  const colors = useAppColors();
  const ink = inverse ? colors.sidebarInk : colors.ink;
  const mark = inverse ? colors.sidebarInk : colors.brand;
  return (
    <View accessible accessibilityLabel="Kezza Healthcare" style={styles.brand}>
      <View aria-hidden style={[styles.mark, compact && styles.compactMark]}>
        <View style={[styles.segment, styles.horizontal, { backgroundColor: mark }]} />
        <View style={[styles.segment, styles.vertical, { backgroundColor: mark }]} />
        <View style={[styles.leaf, { backgroundColor: inverse ? colors.sidebar : colors.surface }]} />
      </View>
      <View aria-hidden>
        <Text style={[styles.name, { color: ink }, compact && styles.compactName]}>Kezza</Text>
        <Text style={[styles.health, { color: ink }]}>Healthcare</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  mark: { width: 38, height: 38, position: 'relative' },
  compactMark: { transform: [{ scale: 0.82 }] },
  segment: { position: 'absolute', borderRadius: 3 },
  horizontal: { left: 1, right: 1, top: 13, height: 12 },
  vertical: { top: 1, bottom: 1, left: 13, width: 12 },
  leaf: { position: 'absolute', width: 16, height: 8, left: 11, top: 15, borderTopLeftRadius: 8, borderBottomRightRadius: 8, transform: [{ rotate: '-40deg' }] },
  name: { fontWeight: '800', fontSize: 27, lineHeight: 27, letterSpacing: -1 },
  compactName: { fontSize: 23, lineHeight: 23 },
  health: { fontWeight: '500', fontSize: 13, lineHeight: 15 },
});
