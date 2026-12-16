import { QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { ConnectionLost } from '@/components/ConnectionLost';
import { useAppColors } from '@/constants/theme';
import { queryClient } from '@/lib/query-client';
import { sessionHome, useAuthStore, useSessionRole } from '@/store/auth-store';
import { useThemeStore } from '@/store/theme-store';

type Role = keyof typeof sessionHome;

function canOpenRoute(route: string | undefined, role: Role): boolean {
  if (route === '(auth)') return role === 'guest';
  if (route === 'admin') return role === 'admin';
  if (route === 'choose-app') return role === 'choose';
  if (route === '(patient)') return role === 'patient';
  if (route === 'clinical') return role === 'patient' || role === 'admin';
  if (route === '(tabs)' || route === 'add-patient' || route === 'profile' || route === 'partner-qr') return role === 'agent';
  return true;
}

function RouteGuard({ hydrated, role }: { hydrated: boolean; role: Role }) {
  const router = useRouter();
  const [route] = useSegments();

  useEffect(() => {
    if (!hydrated || canOpenRoute(route, role)) return;
    router.replace(sessionHome[role]);
  }, [hydrated, role, route, router]);

  return null;
}

export default function RootLayout() {
  const hydrate = useAuthStore((state) => state.hydrate);
  const isHydrated = useAuthStore((state) => state.isHydrated);
  const restoreFailed = useAuthStore((state) => state.restoreFailed);
  const role = useSessionRole();
  const hydrateTheme = useThemeStore((state) => state.hydrate);
  const themeMode = useThemeStore((state) => state.mode);
  const colors = useAppColors();
  const navigationTheme = useMemo(() => ({
    ...(themeMode === 'dark' ? DarkTheme : DefaultTheme),
    colors: {
      primary: colors.teal,
      background: colors.canvas,
      card: colors.surface,
      text: colors.ink,
      border: colors.line,
      notification: colors.redFill,
    },
  }), [colors, themeMode]);
  useEffect(() => { void hydrate(); }, [hydrate]);
  useEffect(() => { void hydrateTheme(); }, [hydrateTheme]);

  return (
    <View style={[styles.shell, { backgroundColor: colors.canvas }]}>
      <View style={styles.frame}>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider value={navigationTheme}>
            <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
            <RouteGuard hydrated={isHydrated} role={role} />
            <Stack
              screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}
              screenLayout={({ children, route }) => {
                if (isHydrated && canOpenRoute(route.name, role)) return <>{children}</>;
                if (restoreFailed) return <ConnectionLost />;
                return <View style={styles.loading}><ActivityIndicator color={colors.teal} accessibilityLabel="Restoring session" /></View>;
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Screen name="(auth)" />
              <Stack.Screen name="choose-app" />
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="(patient)" />
              <Stack.Screen name="admin" />
              <Stack.Screen name="clinical" />
              <Stack.Screen name="add-patient" options={{ presentation: 'modal' }} />
              <Stack.Screen name="partner-qr" options={{ presentation: 'modal' }} />
              <Stack.Screen name="profile" options={Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'none', contentStyle: styles.transparent }
                : { presentation: 'fullScreenModal', animation: 'none' }} />
            </Stack>
          </ThemeProvider>
        </QueryClientProvider>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  transparent: { backgroundColor: 'transparent' },
  shell: {
    flex: 1,
    alignItems: 'center',
  },
  frame: {
    flex: 1,
    width: '100%',
    maxWidth: 1440,
  },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
