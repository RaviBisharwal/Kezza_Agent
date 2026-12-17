import { Image, StyleSheet, View } from 'react-native';
import { useThemeStore } from '@/store/theme-store';

const ASPECT_RATIO = 295 / 193;

/** The Kezza logo. Its mark is black, so on a dark surface (`inverse`, or dark mode) it sits on a white plate. */
export function KezzaBrand({ inverse = false, compact = false }: { inverse?: boolean; compact?: boolean }) {
  const dark = useThemeStore((state) => state.mode === 'dark');
  const height = compact ? 46 : 72;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="Kezza Healthcare" style={(inverse || dark) && styles.plate}>
      <Image
        source={require('@/assets/kezza-logo.png')}
        style={{ width: Math.round(height * ASPECT_RATIO), height }}
        resizeMode="contain"
        accessible={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  plate: { backgroundColor: '#FFFFFF', borderRadius: 10, paddingVertical: 4, paddingHorizontal: 10 },
});
