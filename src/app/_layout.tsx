import { QueryClientProvider } from '@tanstack/react-query';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useAppColors } from '@/constants/theme';
import { queryClient } from '@/lib/query-client';
import { getSessionRole, useAuthStore } from '@/store/auth-store';
import { useThemeStore } from '@/store/theme-store';

type Role = 'admin' | 'agent' | 'guest';

function requiredRole(route: string | undefined): Role | null {
  if (route === '(auth)') return 'guest';
  if (route === 'admin') return 'admin';
  if (route === '(tabs)' || route === 'add-patient' || route === 'profile') return 'agent';
  return null;
}

function RouteGuard({ hydrated, role }: { hydrated: boolean; role: Role }) {
  const router = useRouter();
  const [route] = useSegments();

  useEffect(() => {
    const expected = requiredRole(route);
    if (!hydrated || !expected || expected === role) return;
    router.replace(role === 'admin' ? '/admin' : role === 'agent' ? '/(tabs)' : '/(auth)/login');
  }, [hydrated, role, route, router]);

  return null;
}

export default function RootLayout() {
  const hydrate = useAuthStore((state) => state.hydrate);
  const isHydrated = useAuthStore((state) => state.isHydrated);
  const role = useAuthStore((state): Role => (state.accessToken ? getSessionRole(state.user) : null) ?? 'guest');
  const hydrateTheme = useThemeStore((state) => state.hydrate);
  const themeMode = useThemeStore((state) => state.mode);
  const colors = useAppColors();
  const segments = useSegments();
  const isAdminRoute = segments[0] === 'admin';
  useEffect(() => { void hydrate(); }, [hydrate]);
  useEffect(() => { void hydrateTheme(); }, [hydrateTheme]);

  return (
    <View style={[styles.shell, { backgroundColor: colors.canvas }]}>
      <View style={[styles.frame, isAdminRoute && styles.adminFrame]}>
        <QueryClientProvider client={queryClient}>
          <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
          <RouteGuard hydrated={isHydrated} role={role} />
          <Stack
            screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}
            screenLayout={({ children, route }) => {
              const expected = requiredRole(route.name);
              if (isHydrated && (!expected || expected === role)) return <>{children}</>;
              return <View style={styles.loading}><ActivityIndicator color={colors.teal} accessibilityLabel="Restoring session" /></View>;
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="admin" />
            <Stack.Screen name="add-patient" options={{ presentation: 'modal' }} />
            <Stack.Screen name="profile" options={{ presentation: 'fullScreenModal', animation: 'none' }} />
          </Stack>
        </QueryClientProvider>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    alignItems: 'center',
  },
  frame: {
    flex: 1,
    width: '100%',
    maxWidth: 480,
  },
  adminFrame: { maxWidth: 1440 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
