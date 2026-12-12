import { Redirect } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useAppColors } from '@/constants/theme';
import { sessionHome, useAuthStore } from '@/store/auth-store';

export default function IndexRoute() {
  const colors = useAppColors();
  const { isHydrated, user } = useAuthStore();
  if (!isHydrated) return <View style={[styles.loading, { backgroundColor: colors.canvas }]}><ActivityIndicator color={colors.teal} /></View>;
  return <Redirect href={sessionHome[user?.role ?? 'guest']} />;
}

const styles = StyleSheet.create({ loading: { flex: 1, alignItems: 'center', justifyContent: 'center' } });
