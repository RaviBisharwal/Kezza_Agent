import { useState } from 'react';
import { router } from 'expo-router';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { InlineNotice } from '@/components/Button';
import { GlassDisclosure } from '@/components/GlassDisclosure';
import { BackBar, Card, PageHeading, Screen } from '@/components/Screen';
import { useGlassStyles } from '@/constants/glass';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { useAgentReferralCode } from '@/features/referrals/hooks';
import { RewardsSummary } from '@/features/wallet/RewardsPanel';
import { useAgentRewards } from '@/features/wallet/hooks';
import { useAuthStore } from '@/store/auth-store';
import { useThemeStore, type ThemeMode } from '@/store/theme-store';

const policies = [
  {
    id: 'privacy',
    title: 'Patient privacy & consent',
    summary: 'Share patient details only after they agree.',
    details: 'Only add patient details after the patient agrees to share them with Kezza for referral follow-up. Use these details only to manage the referral.',
  },
  {
    id: 'commission',
    title: 'Commission & rewards',
    summary: 'Points, expiry and treatment rewards.',
    details: 'Each unique patient referral earns 100 bonus points. Approved treatment payments earn one treatment coin per rupee. Each credit expires three calendar months after it is earned. Claim 1,00,000 treatment coins at a time for ₹5,000 cash and ₹5,000 clinic credit.',
  },
] as const;

function dismissModal() {
  if (router.canDismiss()) router.dismiss();
  else router.replace('/(tabs)');
}

export default function ProfileScreen() {
  const colors = useAppColors();
  const glass = useGlassStyles();
  const styles = createStyles(colors);
  const user = useAuthStore((state) => state.user);
  const signOut = useAuthStore((state) => state.signOut);
  const mode = useThemeStore((state) => state.mode);
  const setMode = useThemeStore((state) => state.setMode);
  const rewards = useAgentRewards();
  const code = useAgentReferralCode();
  const [expandedPolicy, setExpandedPolicy] = useState<string | null>(null);
  const [signOutVisible, setSignOutVisible] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');

  async function confirmSignOut() {
    setSigningOut(true);
    setSignOutError('');
    try {
      await signOut();
      setSignOutVisible(false);
    } catch {
      setSigningOut(false);
      setSignOutError('Could not sign out. Please try again.');
    }
  }

  const accountRows: { label: string; value: string }[] = [
    { label: 'Mobile number', value: user?.phone ?? '—' },
    { label: 'Referral code', value: code.data?.agent_code ?? user?.agentCode ?? '—' },
  ];
  if (user?.email) accountRows.push({ label: 'Email address', value: user.email });

  return (
    <Screen header={<BackBar onPress={dismissModal} label="Overview" />}>
      <PageHeading eyebrow="Agent account" title="Your profile" subtitle="Account details, rewards and preferences." />

      <Card style={styles.accountCard}>
        <View style={styles.identityRow}>
          <View style={[styles.avatar, glass.avatar]}><Text style={styles.avatarText}>{user?.fullName.slice(0, 1).toUpperCase() ?? 'A'}</Text></View>
          <View style={styles.identityCopy}>
            <Text style={styles.identityLabel}>KEZZA AGENT</Text>
            <Text style={styles.name}>{user?.fullName ?? 'Agent'}</Text>
          </View>
        </View>
        {accountRows.map((row) => (
          <View key={row.label} style={styles.infoRow}>
            <Text style={styles.infoLabel}>{row.label}</Text>
            <Text style={styles.infoValue}>{row.value}</Text>
          </View>
        ))}
      </Card>

      <RewardsSummary wallet={rewards} compact />

      <View style={styles.sectionHeading}>
        <View><Text style={styles.sectionTitle}>Policies & privacy</Text><Text style={styles.sectionSubtitle}>Referral and reward guidance</Text></View>
      </View>
      <View style={styles.policyList}>
        {policies.map((policy) => (
          <GlassDisclosure
            key={policy.id}
            title={policy.title}
            summary={policy.summary}
            details={policy.details}
            expanded={expandedPolicy === policy.id}
            onPress={() => setExpandedPolicy((current) => current === policy.id ? null : policy.id)}
          />
        ))}
      </View>

      <View style={styles.sectionHeading}>
        <View><Text style={styles.sectionTitle}>Settings</Text><Text style={styles.sectionSubtitle}>Personalize how Kezza Agent looks</Text></View>
      </View>
      <Card style={styles.settingsCard}>
        <Text style={styles.settingLabel}>Appearance</Text>
        <Text style={styles.settingHint}>Choose a light or dark theme for the whole app.</Text>
        <View style={styles.modeSelector} accessibilityRole="radiogroup">
          {(['light', 'dark'] as ThemeMode[]).map((choice) => {
            const selected = mode === choice;
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => { void setMode(choice); }}
                style={[styles.modeOption, selected && styles.modeOptionSelected]}
              >
                <Text style={[styles.modeIcon, selected && styles.modeTextSelected]}>{choice === 'light' ? '☼' : '◐'}</Text>
                <Text style={[styles.modeText, selected && styles.modeTextSelected]}>{choice === 'light' ? 'Light' : 'Dark'}</Text>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <Pressable
        accessibilityRole="button"
        onPress={() => { setSignOutError(''); setSignOutVisible(true); }}
        style={({ pressed }) => [styles.signOutButton, pressed && styles.pressed]}
      >
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>

      <Modal visible={signOutVisible} transparent animationType="fade" onRequestClose={() => { if (!signingOut) setSignOutVisible(false); }}>
        <View style={styles.dialogBackdrop}>
          <View style={styles.confirmDialog} accessibilityRole="alert" accessibilityLabel="Confirm sign out">
            <Text style={styles.dialogTitle}>Sign out of Kezza Agent?</Text>
            <Text style={styles.dialogMessage}>You’ll need to sign in again to access your referrals and earnings.</Text>
            {signOutError ? <InlineNotice tone="error">{signOutError}</InlineNotice> : null}
            <View style={styles.dialogActions}>
              <Pressable accessibilityRole="button" disabled={signingOut} onPress={() => setSignOutVisible(false)} style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={signingOut} onPress={() => void confirmSignOut()} style={({ pressed }) => [styles.confirmButton, pressed && styles.pressed]}>
                <Text style={styles.confirmButtonText}>{signingOut ? 'Signing out…' : 'Sign out'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  accountCard: { gap: Space.md },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: Space.md, paddingBottom: Space.md, borderBottomWidth: 1, borderBottomColor: colors.line },
  avatar: { width: 52, height: 52, borderRadius: 18, borderCurve: 'continuous', borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.tealDark, fontSize: 22, fontWeight: '900' },
  identityCopy: { flex: 1, gap: 3 },
  identityLabel: { color: colors.teal, fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  name: { color: colors.ink, fontSize: 20, fontWeight: '900' },
  infoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
  infoLabel: { color: colors.inkMuted, fontSize: 12, fontWeight: '600' },
  infoValue: { color: colors.ink, fontSize: 13, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Space.xs },
  sectionTitle: { color: colors.ink, fontSize: 18, fontWeight: '900' },
  sectionSubtitle: { color: colors.inkMuted, fontSize: 12, lineHeight: 17, marginTop: 2 },
  policyList: { gap: Space.sm },
  settingsCard: { gap: Space.sm },
  settingLabel: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  settingHint: { color: colors.inkMuted, fontSize: 12, lineHeight: 17 },
  modeSelector: { flexDirection: 'row', gap: Space.sm, marginTop: Space.xs },
  modeOption: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: 12 },
  modeOptionSelected: { borderColor: colors.teal, backgroundColor: colors.softTeal },
  modeIcon: { color: colors.inkMuted, fontSize: 18, fontWeight: '700' },
  modeText: { color: colors.inkMuted, fontSize: 13, fontWeight: '800', textTransform: 'capitalize' },
  modeTextSelected: { color: colors.tealDark },
  signOutButton: { minHeight: 50, borderWidth: 1, borderColor: colors.red, backgroundColor: colors.surface, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  signOutText: { color: colors.red, fontSize: 14, fontWeight: '800' },
  pressed: { opacity: 0.75 },
  dialogBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Space.xl, backgroundColor: 'rgba(8,14,28,0.54)' },
  confirmDialog: { width: '100%', maxWidth: 420, backgroundColor: colors.surface, borderRadius: 20, padding: Space.xl, gap: Space.md, borderWidth: 1, borderColor: colors.line },
  dialogTitle: { color: colors.ink, fontSize: 19, fontWeight: '900' },
  dialogMessage: { color: colors.inkMuted, fontSize: 14, lineHeight: 20 },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: Space.sm, marginTop: Space.xs },
  cancelButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space.lg, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  cancelButtonText: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  confirmButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space.lg, borderRadius: 12, backgroundColor: colors.redFill },
  confirmButtonText: { color: colors.onRed, fontSize: 14, fontWeight: '800' },
}); }
