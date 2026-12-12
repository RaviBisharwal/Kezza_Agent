import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { InlineNotice } from '@/components/Button';
import { GlassDisclosure } from '@/components/GlassDisclosure';
import { BackBar, Card, PageHeading, Screen } from '@/components/Screen';
import { Radius, useAppColors, Space, type ThemeColors } from '@/constants/theme';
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
    summary: 'Referral coins, treatment points and commissions.',
    details: 'Each unique patient referral earns 100 referral coins. When your commission is approved, each rupee of the verified treatment payment also counts as one treatment point. Your commission is shown in rupees. Treatment points track your activity, and any claimable treatment coins from past rewards are shown separately in your wallet.',
  },
] as const;

export default function ProfileScreen({ onClose }: { onClose?: () => void }) {
  const colors = useAppColors();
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
    <Screen header={<BackBar onPress={onClose} label="Overview" />}>
      <PageHeading title="Profile" />

      <Card style={styles.accountCard}>
        <View style={styles.identityRow}>
          <View style={styles.avatar}><Text style={styles.avatarText}>{user?.fullName.slice(0, 1).toUpperCase() ?? 'A'}</Text></View>
          <View style={styles.identityCopy}>
            <Text style={styles.name}>{user?.fullName ?? 'Agent'}</Text>
            <Text style={styles.identityLabel}>Kezza agent</Text>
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

      <View style={styles.policyList}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Policies & privacy</Text>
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

      <Card style={styles.settingsCard}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Appearance</Text>
        <View style={styles.modeSelector} accessibilityRole="radiogroup" accessibilityLabel="Appearance">
          {(['light', 'dark'] as ThemeMode[]).map((choice) => {
            const selected = mode === choice;
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => { void setMode(choice); }}
                style={({ pressed }) => [styles.modeOption, selected && styles.modeOptionSelected, pressed && styles.pressed]}
              >
                <View style={[styles.modeIndicator, selected && styles.modeIndicatorSelected]} aria-hidden>
                  {selected ? <View style={styles.modeIndicatorDot} /> : null}
                </View>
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
  accountCard: { gap: 0, padding: 0, overflow: 'hidden' },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: Space.md, padding: Space.lg, backgroundColor: colors.subtle },
  avatar: { width: 44, height: 44, borderRadius: Radius.control, backgroundColor: colors.sidebar, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.sidebarInk, fontSize: 18, fontWeight: '700' },
  identityCopy: { flex: 1, gap: 3 },
  identityLabel: { color: colors.inkMuted, fontSize: 13 },
  name: { color: colors.ink, fontSize: 19, fontWeight: '700' },
  infoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md, paddingHorizontal: Space.lg, paddingVertical: Space.md, borderTopWidth: 1, borderColor: colors.line },
  infoLabel: { color: colors.inkMuted, fontSize: 13 },
  infoValue: { color: colors.ink, fontSize: 13, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  sectionTitle: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  policyList: { gap: Space.sm },
  settingsCard: { gap: Space.sm },
  modeSelector: { flexDirection: 'row', gap: Space.sm, marginTop: Space.xs },
  modeOption: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: Radius.control },
  modeOptionSelected: { borderColor: colors.teal, backgroundColor: colors.softTeal },
  modeIndicator: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: colors.inkMuted, alignItems: 'center', justifyContent: 'center' },
  modeIndicatorSelected: { borderColor: colors.tealDark },
  modeIndicatorDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.tealDark },
  modeText: { color: colors.inkMuted, fontSize: 13, fontWeight: '600' },
  modeTextSelected: { color: colors.tealDark },
  signOutButton: { minHeight: 44, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center' },
  signOutText: { color: colors.red, fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.75 },
  dialogBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Space.xl, backgroundColor: colors.scrim },
  confirmDialog: { width: '100%', maxWidth: 420, backgroundColor: colors.surface, borderRadius: Radius.panel, padding: Space.xl, gap: Space.md, borderWidth: 1, borderColor: colors.line },
  dialogTitle: { color: colors.ink, fontSize: 19, fontWeight: '700' },
  dialogMessage: { color: colors.inkMuted, fontSize: 14, lineHeight: 20 },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: Space.sm, marginTop: Space.xs },
  cancelButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space.lg, borderRadius: Radius.control, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  cancelButtonText: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  confirmButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space.lg, borderRadius: Radius.control, backgroundColor: colors.redFill },
  confirmButtonText: { color: colors.onRed, fontSize: 14, fontWeight: '600' },
}); }
