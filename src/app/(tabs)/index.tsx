import { router } from 'expo-router';
import { Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { AppHeader } from '@/components/AppHeader';
import { Button, InlineNotice } from '@/components/Button';
import { CoinCard } from '@/components/CoinCard';
import { Icon } from '@/components/Icon';
import { ProgressBar } from '@/components/ProgressBar';
import { QuickActions } from '@/components/QuickActions';
import { RefreshNotice } from '@/components/RefreshNotice';
import { Reveal } from '@/components/Reveal';
import { Card, Screen } from '@/components/Screen';
import { Skeleton } from '@/components/Skeleton';
import { StatTile } from '@/components/StatTile';
import { StatusBadge } from '@/components/StatusBadge';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { ProfileShortcut } from '@/features/profile/ProfileShortcut';
import { useAgentReferrals, usePartnerNetwork } from '@/features/referrals/hooks';
import { useReferralSharing } from '@/features/referrals/sharing';
import { RewardsSummary } from '@/features/wallet/RewardsPanel';
import { useAgentEarnings, useAgentRewards } from '@/features/wallet/hooks';
import { getErrorMessage } from '@/lib/errors';
import { formatDate, formatMoney } from '@/lib/format';
import { useManualRefresh } from '@/lib/refresh';
import { useAuthStore } from '@/store/auth-store';

const count = new Intl.NumberFormat('en-IN');
const points = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const OPEN_STATUSES = new Set(['registered', 'contacted', 'consultation_booked']);

export default function OverviewScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const { width } = useWindowDimensions();
  const spacious = width >= 760;
  const user = useAuthStore((state) => state.user);
  const referrals = useAgentReferrals();
  const earnings = useAgentEarnings();
  const rewards = useAgentRewards();
  const network = usePartnerNetwork();
  const sharing = useReferralSharing();
  const code = sharing.query;
  const { refreshing, refresh } = useManualRefresh([referrals, code, rewards, earnings, network]);
  const items = referrals.data ?? [];
  // The patient list refreshes while Home is open. The code summary does not, so it only fills in until the list arrives.
  const total = referrals.data ? items.length : code.data?.total_referrals ?? null;
  const converted = referrals.data ? items.filter((item) => item.status === 'converted').length : code.data?.converted_count ?? null;
  const open = referrals.data ? items.filter((item) => OPEN_STATUSES.has(item.status)).length : null;
  const inr = earnings.data?.earnings_by_currency.INR;
  const name = user?.fullName.trim() || 'Kezza partner';

  return (
    <ProfileShortcut initial={name.charAt(0).toUpperCase()}>
      {(profileButton) => (
        <Screen wide refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.tealDark} />}>
          <View style={styles.workspace}>
            <AppHeader action={{ icon: 'bell', label: 'Wallet activity', onPress: () => router.navigate('/wallet') }} />
            <RefreshNotice failed={[referrals.isRefetchError, code.isRefetchError, rewards.isRefetchError, earnings.isRefetchError, network.isRefetchError]} />
            <Reveal offset={8}>
              <View style={styles.partner}>
                {profileButton}
                <View style={styles.grow}>
                  <Text accessibilityRole="header" style={styles.hi} numberOfLines={2}>Hi, {name}</Text>
                  <Text style={styles.muted} numberOfLines={2}>Referral Partner</Text>
                  {code.data ? <Text style={styles.codeLine} numberOfLines={1}>{code.data.agent_code}</Text> : null}
                </View>
                {earnings.data ? (
                  <View accessible accessibilityLabel={`Commission tier: ${earnings.data.commission_tier}`} style={styles.tier}>
                    <Icon name="award" size={14} color={colors.coinInk} />
                    <Text style={styles.tierText} numberOfLines={1}>{earnings.data.commission_tier}</Text>
                  </View>
                ) : null}
              </View>
            </Reveal>

            <View style={[styles.dashboard, spacious && styles.dashboardWide]}>
              <View style={[styles.column, spacious && styles.primaryColumn]}>
                <Reveal delay={40} style={styles.group}>
                  {earnings.isLoading ? (
                    <Card><View accessible accessibilityRole="progressbar" accessibilityLabel="Loading your commission…" style={styles.group}>
                      <Skeleton width="40%" height={12} /><Skeleton width="60%" height={26} /><Skeleton width="45%" height={12} />
                    </View></Card>
                  ) : null}
                  {earnings.isLoadingError ? <InlineNotice tone="error">{getErrorMessage(earnings.error, 'Could not load your commission.')}</InlineNotice> : null}
                  {earnings.data ? (
                    <CoinCard
                      title="Approved commission"
                      value={formatMoney(inr?.total_earned_minor_units ?? 0, 'INR')}
                      caption={`${formatMoney(inr?.pending_minor_units ?? 0, 'INR')} pending approval`}
                      onPress={() => router.navigate('/wallet')}
                      actionLabel="Opens your wallet"
                    />
                  ) : null}
                  <View style={styles.row}>
                    <StatTile icon="coins" tone="gold" label={rewards.data?.point_cycle ? 'Cycle points' : 'Total points'} value={
                      rewards.data?.point_cycle ? points.format(rewards.data.point_cycle.current_hundredths / 100)
                        : rewards.data?.total_earned_points == null ? '—' : points.format(rewards.data.total_earned_points)
                    } />
                    <StatTile icon="users" label="Partners recruited" value={network.data ? count.format(network.data.length) : '—'} />
                  </View>
                  <View style={styles.row}>
                    <StatTile compact icon="clipboard" label="Patients" value={total == null ? '—' : count.format(total)} />
                    <StatTile compact icon="check-circle" tone="green" label="Converted" value={converted == null ? '—' : count.format(converted)} />
                    <StatTile compact icon="clock" tone="gold" label="Pending" value={open == null ? '—' : count.format(open)} />
                  </View>
                </Reveal>

                <Reveal delay={80} style={styles.group}>
                  <QuickActions actions={[
                    { key: 'patient', label: 'Add Patient', icon: 'user-plus', onPress: () => router.navigate('/add-patient') },
                    { key: 'qr', label: 'My QR Code', icon: 'qr', onPress: () => router.navigate('/partner-qr') },
                    { key: 'link', label: sharing.copyInstead ? 'Copy Link' : 'Share Link', icon: 'share-2', onPress: () => void sharing.shareLink(), disabled: !sharing.link },
                    { key: 'partner', label: 'Add Partner', icon: 'users', onPress: () => void sharing.sharePartnerCode(), disabled: !sharing.partnerCode },
                  ]} />
                  {sharing.copied ? <InlineNotice tone="success">{sharing.copied === 'link' ? 'Referral link copied.' : 'Partner code copied. Partners who sign up with it are linked to you.'}</InlineNotice> : null}
                  {sharing.actionError ? <InlineNotice tone="error">{sharing.actionError.message} <Text selectable>{sharing.actionError.text}</Text></InlineNotice> : null}
                </Reveal>
              </View>

              <View style={[styles.column, spacious && styles.secondaryColumn]}>
                {referrals.isLoadingError || code.isLoadingError ? (
                  <>
                    <InlineNotice tone="error">{getErrorMessage(referrals.error ?? code.error, 'Could not load your latest referrals.')}</InlineNotice>
                    <Button variant="secondary" onPress={refresh} loading={refreshing}>Try again</Button>
                  </>
                ) : null}

                <Reveal delay={spacious ? 60 : 100}>
                  <RewardsSummary data={rewards.data} error={rewards.error} onRetry={rewards.refetch} compact onOpenWallet={spacious ? () => router.navigate('/wallet') : undefined} />
                </Reveal>

                <Reveal delay={spacious ? 90 : 120}>
                  <Card>
                    <View style={styles.progressHead}>
                      <View style={styles.grow}>
                        <Text accessibilityRole="header" style={styles.sectionTitle}>Referral Progress</Text>
                        <Text style={styles.progressFigure}>{converted == null || total == null ? '—' : `${count.format(converted)} / ${count.format(total)}`} <Text style={styles.muted}>patients converted</Text></Text>
                      </View>
                      <View aria-hidden style={styles.trophy}><Icon name="trophy" size={22} color={colors.gold} /></View>
                    </View>
                    <ProgressBar value={total ? (converted ?? 0) / total : 0} label="Share of your patients that converted" />
                    <Text style={styles.muted}>
                      {total ? `${Math.round(((converted ?? 0) / total) * 100)}% of your patients have converted.` : 'Add your first patient to start tracking conversions.'}
                    </Text>
                  </Card>
                </Reveal>

                <Reveal delay={spacious ? 150 : 160} style={styles.group}>
                  <View style={styles.sectionHeader}>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>Recent Patients</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel="View all patients" hitSlop={10} onPress={() => router.push('/patients')}>
                      {({ pressed }) => <Text style={[styles.link, pressed && styles.linkPressed]}>View All</Text>}
                    </Pressable>
                  </View>
                  <Card style={styles.list}>
                    {referrals.isLoading ? (
                      <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading your referral activity…" style={[styles.leadRow, styles.group]}>
                        <Skeleton width="50%" height={14} /><Skeleton width="75%" height={12} />
                      </View>
                    ) : !referrals.data ? null : items.length === 0 ? (
                      <View style={styles.leadRow}>
                        <Text style={styles.emptyTitle}>No patients added yet</Text>
                        <Text style={styles.muted}>Add a patient or share your referral link to get started.</Text>
                      </View>
                    ) : items.slice(0, 3).map((item, index) => (
                      <Pressable
                        key={item.id}
                        accessibilityRole="button"
                        onPress={() => router.push({ pathname: '/(tabs)/patients', params: { referralId: item.id } })}
                        style={({ pressed }) => [styles.leadRow, styles.leadLayout, index > 0 && styles.divided, pressed && styles.rowPressed]}
                      >
                        <View aria-hidden style={styles.leadAvatar}><Text style={styles.leadInitial}>{item.patient_name.trim().charAt(0).toUpperCase()}</Text></View>
                        <View style={styles.grow}>
                          <View style={styles.leadTop}><Text style={styles.leadName} numberOfLines={1}>{item.patient_name}</Text><StatusBadge status={item.status} /></View>
                          <Text style={styles.muted} numberOfLines={1}>{item.service_interest || 'No service selected'} · Added {formatDate(item.created_at)}</Text>
                        </View>
                      </Pressable>
                    ))}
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

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    workspace: { width: '100%', maxWidth: 1040, alignSelf: 'center', gap: Space.lg },
    partner: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    grow: { flex: 1, minWidth: 0, gap: 2 },
    hi: { color: colors.ink, fontSize: 20, lineHeight: 25, fontWeight: '800' },
    muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 18, fontWeight: '400' },
    codeLine: { color: colors.inkMuted, fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.3 },
    tier: { flexDirection: 'row', alignItems: 'center', gap: Space.xs, maxWidth: 140, paddingHorizontal: Space.sm + 2, paddingVertical: Space.xs + 1, borderRadius: 999, borderWidth: 1, borderColor: colors.coinRim, backgroundColor: colors.coin },
    tierText: { color: colors.coinInk, fontSize: 12, fontWeight: '800', flexShrink: 1 },
    dashboard: { gap: Space.lg },
    dashboardWide: { flexDirection: 'row', alignItems: 'flex-start' },
    column: { gap: Space.lg, minWidth: 0 },
    primaryColumn: { flex: 1 },
    secondaryColumn: { width: '42%' },
    group: { gap: Space.sm },
    row: { flexDirection: 'row', gap: Space.sm },
    sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
    sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
    link: { color: colors.tealDark, fontSize: 13, fontWeight: '700' },
    linkPressed: { opacity: 0.6 },
    progressHead: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    progressFigure: { color: colors.tealDark, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
    trophy: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldSoft },
    list: { padding: 0, gap: 0, overflow: 'hidden' },
    leadRow: { paddingHorizontal: Space.lg, paddingVertical: Space.md, gap: Space.xs },
    leadLayout: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    divided: { borderTopWidth: 1, borderTopColor: colors.line },
    rowPressed: { backgroundColor: colors.softTeal },
    leadAvatar: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    leadInitial: { color: colors.tealDark, fontSize: 15, fontWeight: '800' },
    leadTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm },
    leadName: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '700' },
    emptyTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  });
}
