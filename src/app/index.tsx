import { Redirect } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useAppColors } from '@/constants/theme';
import { sessionHome, useAuthStore, useSessionRole } from '@/store/auth-store';

export default function IndexRoute() {
  const colors = useAppColors();
  const isHydrated = useAuthStore((state) => state.isHydrated);
  const role = useSessionRole();
  if (!isHydrated) return <View style={[styles.loading, { backgroundColor: colors.canvas }]}><ActivityIndicator color={colors.teal} /></View>;
  return <Redirect href={sessionHome[role]} />;
}

const styles = StyleSheet.create({ loading: { flex: 1, alignItems: 'center', justifyContent: 'center' } });
