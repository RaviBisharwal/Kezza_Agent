import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, RefreshControl, Share, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Card, Screen } from '@/components/Screen';
import { StatusBadge } from '@/components/StatusBadge';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { RewardsSummary } from '@/features/wallet/RewardsPanel';
import { useAgentRewards } from '@/features/wallet/hooks';
import { ProfileShortcut } from '@/features/profile/ProfileShortcut';
import { useAgentReferralCode, useAgentReferrals } from '@/features/referrals/hooks';
import { formatDate } from '@/lib/format';
import { getErrorMessage } from '@/lib/errors';
import { useAuthStore } from '@/store/auth-store';

export default function OverviewScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const user = useAuthStore((state) => state.user);
  const referrals = useAgentReferrals();
  const code = useAgentReferralCode();
  const rewards = useAgentRewards();
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [actionError, setActionError] = useState<{ message: string; text: string } | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshing = referrals.isRefetching || code.isRefetching || rewards.isRefetching;
  const items = referrals.data ?? [];
  const converted = items.filter((item) => item.status === 'converted').length;
  const active = items.filter((item) => ['registered', 'contacted', 'consultation_booked'].includes(item.status)).length;
  const link = code.data?.referral_link ?? '';
  const referralCode = code.data?.agent_code ?? '';
  const copyLinkInstead = Platform.OS === 'web' && typeof globalThis.navigator?.share !== 'function';

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  async function copyReferralText(text: string, kind: 'code' | 'link') {
    if (!text) return;
    clearTimeout(copyTimer.current);
    setCopied(null);
    setActionError(null);
    try {
      if (!await Clipboard.setStringAsync(text)) throw new Error('Clipboard unavailable');
      setCopied(kind);
      copyTimer.current = setTimeout(() => setCopied(null), 1800);
    } catch {
      setActionError({ message: `Could not copy the ${kind}. Select it to copy manually.`, text });
    }
  }

  async function shareLink() {
    if (!link) return;
    if (copyLinkInstead) {
      await copyReferralText(link, 'link');
      return;
    }
    setActionError(null);
    try {
      await Share.share({ message: `Join Kezza with my referral link: ${link}` });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setActionError({ message: 'Could not open sharing. Select the link to copy it manually.', text: link });
    }
  }

  function refresh() {
    void referrals.refetch();
    void code.refetch();
    void rewards.refetch();
  }

  return (
    <ProfileShortcut initial={user?.fullName.slice(0, 1).toUpperCase() ?? 'A'}>
      {(profileButton) => (
        <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />}>
          <View style={styles.topline}>
            <View><Text style={styles.kicker}>KEZZA AGENT</Text><Text style={styles.greeting}>Hello, {user?.fullName.split(' ')[0] ?? 'Agent'}</Text></View>
            {profileButton}
          </View>
          <Text style={styles.subheading}>Your referral workspace at a glance.</Text>

          <View style={styles.statsRow}>
            <Stat label="Patients added" value={String(code.data?.total_referrals ?? referrals.data?.length ?? '—')} />
            <Stat label="Open referrals" value={referrals.data ? String(active) : '—'} />
            <Stat label="Converted" value={String(code.data?.converted_count ?? (referrals.data ? converted : '—'))} accent />
          </View>

          <RewardsSummary wallet={rewards} compact />

          <Card style={styles.inviteCard}>
            <View style={styles.cardHead}><Text style={styles.inviteEyebrow}>YOUR REFERRAL CODE</Text><Text style={styles.code}>{code.data?.agent_code ?? '—'}</Text></View>
            <Text style={styles.cardCopy}>Share your code with a patient or add their details directly to track the referral.</Text>
            <View style={styles.actionRow}>
              <View style={styles.actionCell}><Button variant="onDark" disabled={!referralCode} onPress={() => void copyReferralText(referralCode, 'code')}>{copied === 'code' ? 'Copied' : 'Copy code'}</Button></View>
              <View style={styles.actionCell}><Button variant="onDark" disabled={!link} onPress={shareLink}>{copied === 'link' ? 'Link copied' : copyLinkInstead ? 'Copy link' : 'Share link'}</Button></View>
            </View>
            {actionError ? (
              <View style={styles.actionError}>
                <Text style={styles.cardCopy}>{actionError.message}</Text>
                <Text selectable style={styles.cardCopy}>{actionError.text}</Text>
              </View>
            ) : null}
          </Card>

          <Button onPress={() => router.push('/add-patient')}>＋  Add a patient</Button>

          {referrals.isError || code.isError ? (
            <>
              <InlineNotice tone="error">{getErrorMessage(referrals.error ?? code.error, 'Could not load your latest referrals.')}</InlineNotice>
              <Button variant="secondary" onPress={refresh} loading={refreshing}>Try again</Button>
            </>
          ) : null}

          <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Recent referrals</Text><Pressable onPress={() => router.push('/patients')}><Text style={styles.seeAll}>View all</Text></Pressable></View>
          {referrals.isLoading ? <Card><Text style={styles.muted}>Loading your referral activity…</Text></Card> : !referrals.data ? null : items.length === 0 ? (
            <Card><Text style={styles.emptyTitle}>Your first referral starts here</Text><Text style={styles.muted}>Add a patient or share your code. New referrals will appear here as their status changes.</Text></Card>
          ) : items.slice(0, 3).map((item) => (
            <Pressable key={item.id} onPress={() => router.push('/patients')}>
              <Card style={styles.referralCard}>
                <View style={styles.referralTop}><Text style={styles.patientName} numberOfLines={1}>{item.patient_name}</Text><StatusBadge status={item.status} /></View>
                <Text style={styles.muted}>{item.service_interest || 'No service selected'} · Added {formatDate(item.created_at)}</Text>
              </Card>
            </Pressable>
          ))}
          <Text style={styles.disclaimer}>Patient records and earnings are loaded from Kezza’s secure API.</Text>
        </Screen>
      )}
    </ProfileShortcut>
  );
}

function Stat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return <View style={styles.stat}><Text style={[styles.statValue, accent && { color: colors.teal }]}>{value}</Text><Text style={styles.statLabel}>{label}</Text></View>;
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  topline: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: Space.sm },
  kicker: { fontSize: 10, letterSpacing: 1.4, color: colors.teal, fontWeight: '900' },
  greeting: { fontSize: 27, lineHeight: 33, fontWeight: '900', color: colors.ink, marginTop: 3 },
  subheading: { color: colors.inkMuted, fontSize: 14, marginTop: -Space.md },
  statsRow: { flexDirection: 'row', gap: Space.sm },
  stat: { flex: 1, minHeight: 84, borderRadius: 16, backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1, padding: Space.md, justifyContent: 'center', gap: 4 },
  statValue: { color: colors.ink, fontSize: 23, fontWeight: '900' },
  statLabel: { color: colors.inkMuted, fontSize: 11, fontWeight: '700', lineHeight: 15 },
  inviteCard: { backgroundColor: '#111A34', borderColor: '#111A34', paddingVertical: Space.xl, borderRadius: 28 },
  cardHead: { gap: Space.xs },
  inviteEyebrow: { color: '#9BE7EE', fontSize: 10, fontWeight: '900', letterSpacing: 1.3 },
  code: { color: colors.white, fontSize: 29, letterSpacing: 2, fontWeight: '900' },
  cardCopy: { color: '#D5F5F8', fontSize: 13, lineHeight: 19 },
  actionRow: { flexDirection: 'row', gap: Space.md },
  actionCell: { flex: 1 },
  actionError: { gap: Space.xs },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Space.sm },
  sectionTitle: { color: colors.ink, fontSize: 18, fontWeight: '800' },
  seeAll: { color: colors.teal, fontSize: 13, fontWeight: '800' },
  referralCard: { padding: Space.lg },
  referralTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm },
  patientName: { color: colors.ink, fontWeight: '800', fontSize: 15, flex: 1 },
  muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
  emptyTitle: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  disclaimer: { textAlign: 'center', marginTop: Space.sm, color: colors.inkMuted, fontSize: 11, lineHeight: 16 },
}); }
