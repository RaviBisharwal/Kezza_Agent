import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type PressableStateCallbackType } from 'react-native';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, InlineNotice } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { PressMotion } from '@/components/PressMotion';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { useAuthStore, type PartnerApp } from '@/store/auth-store';

type PressState = PressableStateCallbackType & { focused?: boolean };

const apps: { app: PartnerApp; icon: IconName; title: string; detail: string }[] = [
  { app: 'agent', icon: 'briefcase', title: 'Partner app', detail: 'Refer patients and track your commission and points.' },
  { app: 'patient', icon: 'heart', title: 'Patient app', detail: 'Your wallet, appointments and Kezza Coins.' },
];

/** Shown after sign-in to a referral partner who also holds a patient wallet on the same number. */
export default function ChooseAppScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const chooseApp = useAuthStore((state) => state.chooseApp);
  const signOut = useAuthStore((state) => state.signOut);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');

  async function leave() {
    setSigningOut(true);
    setError('');
    try {
      await signOut();
    } catch (caught) {
      setSigningOut(false);
      setError(getErrorMessage(caught, 'Could not sign out. Please try again.'));
    }
  }

  return (
    <AuthLayout
      icon="grid"
      title="Which Kezza app do you want to open?"
      description="Your number has a partner account and a patient wallet. You can switch any time from Profile."
    >
      {apps.map((option) => (
        <Pressable
          key={option.app}
          accessibilityRole="button"
          accessibilityLabel={`${option.title}. ${option.detail}`}
          accessibilityState={{ disabled: signingOut }}
          disabled={signingOut}
          onPress={() => void chooseApp(option.app)}
          style={({ focused }: PressState) => [styles.choice, focused && styles.focused]}
        >
          {({ pressed }) => (
            <PressMotion pressed={pressed} style={[styles.tile, pressed && styles.pressed]}>
              <View aria-hidden style={styles.badge}><Icon name={option.icon} size={22} color={colors.tealDark} /></View>
              <View style={styles.copy}>
                <Text style={styles.title}>{option.title}</Text>
                <Text style={styles.detail}>{option.detail}</Text>
              </View>
              <Icon name="chevron-right" size={20} color={colors.inkMuted} />
            </PressMotion>
          )}
        </Pressable>
      ))}
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <Button variant="quiet" loading={signingOut} onPress={() => void leave()}>Sign out</Button>
    </AuthLayout>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    choice: { borderRadius: Radius.panel },
    focused: { outlineColor: colors.focus, outlineWidth: 2, outlineStyle: 'solid', outlineOffset: 2 },
    tile: {
      flexDirection: 'row', alignItems: 'center', gap: Space.md, minHeight: 80, paddingVertical: Space.md, paddingHorizontal: Space.lg,
      borderRadius: Radius.panel, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface,
    },
    pressed: { backgroundColor: colors.subtle },
    badge: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    copy: { flex: 1, minWidth: 0, gap: 2 },
    title: { color: colors.ink, fontSize: 16, lineHeight: 21, fontWeight: '700' },
    detail: { color: colors.inkMuted, fontSize: 13, lineHeight: 18 },
  });
}
