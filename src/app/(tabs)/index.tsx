import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, RefreshControl, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { useMobileControls } from '@/components/PressMotion';
import { Reveal } from '@/components/Reveal';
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
  const { width } = useWindowDimensions();
  const spacious = width >= 760;
  const mobile = useMobileControls();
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
        <Screen wide refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />}>
          <View style={styles.workspace}>
            {/* Cards rise in reading order; on wide screens the two columns cascade side by side. */}
            <Reveal offset={8}>
              <View style={[styles.topline, mobile && styles.mobileTopline]}>
                <View style={styles.toplineCopy}>
                  <Text accessibilityRole="header" style={styles.greeting}>Overview</Text>
                  <Text style={styles.subheading}>{user?.fullName.trim() || 'Kezza agent'}</Text>
                </View>
                <View style={styles.toplineActions}>
                  {mobile ? <Button variant="soft" icon="forward" onPress={() => router.navigate('/wallet')}>Wallet</Button> : null}
                  {profileButton}
                </View>
              </View>
            </Reveal>

            <View style={[styles.dashboard, spacious && styles.dashboardWide]}>
              <View style={[styles.primaryColumn, spacious && styles.primaryColumnWide]}>
                <Reveal delay={60}>
                  <Card style={styles.panel}>
                    <View style={styles.panelHeader}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>Referral activity</Text>
                      <Button icon={spacious ? undefined : 'add'} onPress={() => router.push('/add-patient')}>Add patient</Button>
                    </View>
                    <View style={styles.statsRow}>
                      <Stat label="Patients added" value={String(code.data?.total_referrals ?? referrals.data?.length ?? '—')} />
                      <Stat label="Open referrals" value={referrals.data ? String(active) : '—'} divided />
                      <Stat label="Converted" value={String(code.data?.converted_count ?? (referrals.data ? converted : '—'))} divided />
                    </View>
                  </Card>
                </Reveal>

                {referrals.isError || code.isError ? (
                  <>
                    <InlineNotice tone="error">{getErrorMessage(referrals.error ?? code.error, 'Could not load your latest referrals.')}</InlineNotice>
                    <Button variant="secondary" onPress={refresh} loading={refreshing}>Try again</Button>
                  </>
                ) : null}

                <Reveal delay={120}>
                  <Card style={styles.panel}>
                    <View style={styles.panelHeader}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>Recent referrals</Text>
                      {spacious ? (
                        <Pressable accessibilityRole="button" hitSlop={4} onPress={() => router.push('/patients')} style={({ pressed }) => [styles.panelLink, pressed && styles.rowPressed]}>
                          <Text style={styles.seeAll}>View all</Text>
                        </Pressable>
                      ) : (
                        <Button variant="soft" icon="forward" onPress={() => router.push('/patients')}>View all</Button>
                      )}
                    </View>
                    {referrals.isLoading ? (
                      <View style={styles.referralRow}><Text style={styles.muted}>Loading your referral activity…</Text></View>
                    ) : !referrals.data ? null : items.length === 0 ? (
                      <View style={styles.referralRow}>
                        <Text style={styles.emptyTitle}>No referrals yet</Text>
                        <Text style={styles.muted}>Add a patient or share your referral code to get started.</Text>
                      </View>
                    ) : (
                      items.slice(0, 3).map((item, index) => (
                        <Reveal key={item.id} delay={index * 40} duration={240} offset={6}>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => router.push({ pathname: '/(tabs)/patients', params: { referralId: item.id } })}
                            style={({ pressed }) => [styles.referralRow, pressed && styles.rowPressed]}
                          >
                            <View style={styles.referralTop}><Text style={styles.patientName} numberOfLines={1}>{item.patient_name}</Text><StatusBadge status={item.status} /></View>
                            <Text style={styles.muted}>{item.service_interest || 'No service selected'} · Added {formatDate(item.created_at)}</Text>
                          </Pressable>
                        </Reveal>
                      ))
                    )}
                  </Card>
                </Reveal>
              </View>

              <View style={[styles.secondaryColumn, spacious && styles.secondaryColumnWide]}>
                <Reveal delay={spacious ? 90 : 180}>
                  <RewardsSummary wallet={rewards} compact onOpenWallet={mobile ? undefined : () => router.navigate('/wallet')} />
                </Reveal>

                <Reveal delay={spacious ? 150 : 240}>
                  <Card>
                    <View style={styles.codeHeader}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>Referral code</Text>
                      <Text selectable style={styles.code}>{referralCode || '—'}</Text>
                    </View>
                    <View style={styles.actionRow}>
                      <View style={styles.actionCell}><Button variant="secondary" disabled={!referralCode} onPress={() => void copyReferralText(referralCode, 'code')}>{copied === 'code' ? 'Copied' : 'Copy code'}</Button></View>
                      <View style={styles.actionCell}><Button variant="secondary" disabled={!link} onPress={shareLink}>{copied === 'link' ? 'Link copied' : copyLinkInstead ? 'Copy link' : 'Share link'}</Button></View>
                    </View>
                    {actionError ? (
                      <View style={styles.actionError}>
                        <Text style={styles.muted}>{actionError.message}</Text>
                        <Text selectable style={styles.muted}>{actionError.text}</Text>
                      </View>
                    ) : null}
                  </Card>
                </Reveal>
              </View>
            </View>
          </View>
        </Screen>
      )}
    </ProfileShortcut>
  );
}

function Stat({ label, value, divided = false }: { label: string; value: string; divided?: boolean }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return <View style={[styles.stat, divided && styles.statDivider]}><Text style={styles.statValue}>{value}</Text><Text style={styles.statLabel}>{label}</Text></View>;
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  workspace: { width: '100%', maxWidth: 1040, alignSelf: 'center', gap: Space.lg },
  dashboard: { gap: Space.lg },
  dashboardWide: { flexDirection: 'row', alignItems: 'flex-start' },
  primaryColumn: { gap: Space.lg, minWidth: 0 },
  primaryColumnWide: { flex: 1 },
  secondaryColumn: { gap: Space.lg, minWidth: 0 },
  secondaryColumnWide: { width: '36%' },
  topline: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Space.md },
  mobileTopline: { flexWrap: 'wrap' },
  toplineCopy: { flex: 1, gap: Space.xs },
  toplineActions: { flexDirection: 'row', alignItems: 'center', gap: Space.sm, marginStart: 'auto' },
  greeting: { fontSize: 29, lineHeight: 35, fontWeight: '700', color: colors.ink, letterSpacing: -0.5 },
  subheading: { color: colors.inkMuted, fontSize: 14, lineHeight: 20 },
  panel: { padding: 0, gap: 0, overflow: 'hidden' },
  panelHeader: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: Space.sm, paddingHorizontal: Space.lg, paddingVertical: Space.md },
  panelLink: { paddingVertical: Space.sm, paddingHorizontal: Space.xs },
  statsRow: { flexDirection: 'row', borderTopWidth: 1, borderColor: colors.line, paddingVertical: Space.md },
  stat: { flex: 1, minWidth: 0, paddingHorizontal: Space.md, gap: Space.xs },
  statDivider: { borderLeftWidth: 1, borderColor: colors.line },
  statValue: { color: colors.ink, fontSize: 25, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statLabel: { color: colors.inkMuted, fontSize: 12, lineHeight: 16 },
  codeHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm },
  code: { color: colors.tealDark, fontSize: 16, letterSpacing: 0.4, fontWeight: '700', fontVariant: ['tabular-nums'] },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
  actionCell: { flex: 1, minWidth: 125 },
  actionError: { gap: Space.xs },
  sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  seeAll: { color: colors.tealDark, fontSize: 13, fontWeight: '600' },
  referralRow: { paddingHorizontal: Space.lg, paddingVertical: Space.md, gap: Space.xs, borderTopWidth: 1, borderTopColor: colors.line },
  rowPressed: { backgroundColor: colors.softTeal },
  referralTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm },
  patientName: { color: colors.ink, fontWeight: '700', fontSize: 15, flex: 1 },
  muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
  emptyTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
}); }
