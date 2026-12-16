import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Space, Type, useAppColors } from '@/constants/theme';
import { useAuthStore } from '@/store/auth-store';

const RETRY_MS = 5_000;

/** Shown while Kezza cannot be reached at startup. It keeps trying, so the app opens once the connection is back. */
export function ConnectionLost() {
  const colors = useAppColors();
  const hydrate = useAuthStore((state) => state.hydrate);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void hydrate().finally(() => { if (active) setAttempt(attempt + 1); });
    }, RETRY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [attempt, hydrate]);

  async function retry() {
    setRetrying(true);
    await hydrate().finally(() => setRetrying(false));
  }

  return (
    <View style={styles.page}>
      <View aria-hidden style={[styles.icon, { backgroundColor: colors.softTeal }]}><Icon name="wifi-off" size={28} color={colors.tealDark} /></View>
      <Text accessibilityRole="header" style={[styles.text, Type.title, { color: colors.ink }]}>Can’t reach Kezza</Text>
      <Text style={[styles.text, Type.body, { color: colors.inkMuted }]}>Check your internet connection. Kezza opens by itself when the connection is back.</Text>
      <Button loading={retrying} onPress={() => void retry()}>Try again</Button>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, width: '100%', maxWidth: 420, alignSelf: 'center', justifyContent: 'center', gap: Space.md, padding: Space.xl },
  icon: { width: 64, height: 64, borderRadius: 32, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  text: { textAlign: 'center' },
});
