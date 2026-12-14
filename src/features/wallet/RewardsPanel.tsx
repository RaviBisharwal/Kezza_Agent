import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Card } from '@/components/Screen';
import { GlassDisclosure } from '@/components/GlassDisclosure';
import { ProgressBar } from '@/components/ProgressBar';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { formatDate, formatMoney } from '@/lib/format';
import { useAuthStore } from '@/store/auth-store';
import { useAgentRewards, useClaimRewards } from './hooks';
import type { AgentRewards } from './types';

const coinNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const amount = (hundredths: number) => coinNumber.format(hundredths / 100);
const inr = (paise: number) => formatMoney(paise, 'INR');

export function RewardsSummary({ wallet, compact = false, onOpenWallet }: {
  wallet: ReturnType<typeof useAgentRewards>;
  compact?: boolean;
  onOpenWallet?: () => void;
}) {
  const colors = useAppColors();
  const styles = makeStyles(colors);
  const data = wallet.data;
  if (!data) return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>Kezza rewards</Text>
      {wallet.isError ? <>
        <InlineNotice tone="error">{getErrorMessage(wallet.error, 'Could not load your reward balance.')}</InlineNotice>
        <Button variant="secondary" onPress={() => void wallet.refetch()}>Retry</Button>
      </> : <Text style={styles.muted}>Loading your rewards…</Text>}
    </Card>
  );
  const remainingTreatmentCoins = data.treatment_coin_hundredths;
  const hasLegacyTreatmentRewards = remainingTreatmentCoins > 0 || data.approved_treatment_minor_units > 0;
  const fraction = Math.max(0, Math.min(1, data.treatment_coin_hundredths / data.threshold_coin_hundredths));
  const cycle = data.point_cycle;
  const progress = cycle ? Math.min(1, cycle.current_hundredths / cycle.threshold_hundredths) : 0;
  const toComplete = cycle ? cycle.remaining_hundredths ?? Math.max(0, cycle.threshold_hundredths - cycle.current_hundredths) : 0;
  // A refund after a reset is earned back before the next cycle completes.
  const owed = cycle ? Math.max(0, toComplete - Math.max(0, cycle.threshold_hundredths - cycle.current_hundredths)) : 0;
  return (
    <Card style={styles.summaryCard}>
      <View style={[styles.total, styles.walletTotal]}>
        <Text accessibilityRole="header" style={[styles.heading, styles.walletHeading]}>{cycle ? 'Current cycle points' : 'Total earned points'}</Text>
        <Text style={[styles.totalBalance, styles.walletBalance, compact && styles.compactBalance]}>
          {cycle ? amount(cycle.current_hundredths) : data.total_earned_points == null ? '—' : coinNumber.format(data.total_earned_points)}
          {cycle ? <Text style={styles.walletOf}> of {amount(cycle.threshold_hundredths)}</Text> : null}
        </Text>
        {cycle ? <>
          <ProgressBar value={progress} label={`${amount(cycle.current_hundredths)} of ${amount(cycle.threshold_hundredths)} cycle points`} onDark />
          <Text style={styles.walletHeading}>
            {toComplete === 0
              ? '1,00,000-point goal reached · ready for admin reset'
              : `${amount(toComplete)} points to complete this cycle`}
          </Text>
          {owed > 0 ? <Text style={styles.walletHeading}>Includes {amount(owed)} points refunded after your last completed cycle.</Text> : null}
        </> : null}
      </View>
      <View style={styles.summaryBody}>
        {cycle ? (
          <Text style={styles.muted}>
            Lifetime earned {amount(cycle.lifetime_hundredths)} · {coinNumber.format(cycle.completed_cycles)} {cycle.completed_cycles === 1 ? 'cycle' : 'cycles'} completed
          </Text>
        ) : null}
        <View style={styles.columns}>
          <View style={styles.metric}>
            <Text style={styles.balance}>{coinNumber.format(data.referral_points)}</Text>
            <Text style={styles.label}>Referral coins available</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.balance}>{data.treatment_points == null ? '—' : coinNumber.format(data.treatment_points)}</Text>
            <Text style={styles.label}>Treatment points earned</Text>
          </View>
          {data.manual_points > 0 ? (
            <View style={styles.metric}>
              <Text style={styles.balance}>{coinNumber.format(data.manual_points)}</Text>
              <Text style={styles.label}>Admin points granted</Text>
            </View>
          ) : null}
        </View>
        {data.pending_treatment_points ? <Text style={styles.pending}>{coinNumber.format(data.pending_treatment_points)} treatment points pending approval</Text> : null}
        {hasLegacyTreatmentRewards ? (
          <>
            <Text style={styles.detail}>{amount(remainingTreatmentCoins)} treatment coins available from past rewards</Text>
            <ProgressBar value={fraction} label="Progress toward next treatment reward claim" />
            <Text style={styles.detail}>{data.claimable_blocks > 0
              ? `${data.claimable_blocks} ${data.claimable_blocks === 1 ? 'claim' : 'claims'} available`
              : `${amount(data.threshold_coin_hundredths - data.treatment_coin_hundredths)} treatment coins to your next claim`}</Text>
          </>
        ) : null}
        {data.next_expiry_at ? <Text style={styles.muted}>Next credit expires {formatDate(data.next_expiry_at)}</Text> : null}
        {wallet.isError ? <InlineNotice tone="error">Showing your last balance. Refresh to check for updates.</InlineNotice> : null}
        {onOpenWallet ? <View style={styles.summaryAction}><Button variant="secondary" onPress={onOpenWallet}>Open wallet</Button></View> : null}
      </View>
    </Card>
  );
}

export function RewardActivity({ data }: { data: AgentRewards }) {
  const styles = makeStyles(useAppColors());
  const agentId = useAuthStore((state) => state.user?.agentId);
  const claim = useClaimRewards();
  const submitting = useRef(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [section, setSection] = useState<'treatments' | 'credits' | 'claims' | null>(data.treatments.length ? 'treatments' : 'credits');
  const [limit, setLimit] = useState(20);
  const hasClaimBalance = data.claimable_blocks > 0 || data.cash_payable_minor_units > 0 || data.treatment_credit_minor_units > 0;
  function toggle(next: NonNullable<typeof section>) {
    setSection(section === next ? null : next);
    setLimit(20);
  }
  function reviewClaim() {
    if (!agentId || !data.claimable_blocks) return;
    // A retry from the same observed wallet uses the same key, including on another device.
    setRequestId(data.claims[0]?.id ?? agentId);
    claim.reset();
  }
  async function confirmClaim() {
    if (!requestId || submitting.current) return;
    submitting.current = true;
    try {
      await claim.mutateAsync(requestId);
      setRequestId(null);
      setSection('claims');
      setLimit(20);
    } catch {
      // Keep the requested block's key on screen so a lost response can be retried.
    } finally {
      submitting.current = false;
    }
  }
  return <>
    {hasClaimBalance || requestId ? <Card>
      <Text accessibilityRole="header" style={styles.heading}>Claim a reward</Text>
      <Text style={styles.detail}>Each 1,00,000 treatment coins can be claimed for ₹5,000 cash and ₹5,000 clinic treatment credit. Extra coins carry forward.</Text>
      <View style={styles.columns}>
        <View style={styles.metric}><Text style={styles.label}>Cash payable</Text><Text style={styles.value}>{inr(data.cash_payable_minor_units)}</Text></View>
        <View style={styles.metric}><Text style={styles.label}>Clinic credit available</Text><Text style={styles.value}>{inr(data.treatment_credit_minor_units)}</Text></View>
      </View>
      {claim.isSuccess ? <InlineNotice tone="info">Claim recorded. Your receipt is in Claim history.</InlineNotice> : null}
      {claim.isError ? <InlineNotice tone="error">{getErrorMessage(claim.error, 'Could not confirm the claim. Retry to check this request.')}</InlineNotice> : null}
      {requestId ? <>
        <Text style={styles.detail}>Confirm one claim for 1,00,000 treatment coins?</Text>
        <Button onPress={() => void confirmClaim()} loading={claim.isPending}>Confirm claim</Button>
        <Button variant="quiet" disabled={claim.isPending} onPress={() => { setRequestId(null); claim.reset(); }}>Cancel</Button>
      </> : <Button onPress={reviewClaim} disabled={!agentId || data.claimable_blocks < 1}>Claim 1,00,000 coins</Button>}
    </Card> : null}
    {data.treatments.length > 0 ? <GlassDisclosure title="Treatment coin reviews" summary={`${data.treatments.length} treatment records`} expanded={section === 'treatments'} onPress={() => toggle('treatments')}>
      {data.treatments.slice(0, limit).map((row) => <View style={styles.entry} key={row.id}>
        <Text style={styles.value}>{row.patient_name} · {row.treatment_name}</Text>
        <Text style={styles.detail}>Submitted {inr(row.collected_minor_units)} · {formatDate(row.created_at)}</Text>
        <Text style={styles.tag}>{row.status === 'pending' ? 'Awaiting admin approval' : row.status.replaceAll('_', ' ')}{row.approved_amount_minor_units != null ? ` · ${inr(row.approved_amount_minor_units)}` : ''}</Text>
        {row.reviewed_at ? <Text style={styles.muted}>Reviewed {formatDate(row.reviewed_at)}</Text> : null}
        {row.reason ? <Text style={styles.muted}>{row.reason}</Text> : null}
      </View>)}
      {data.treatments.length > limit ? <Button variant="secondary" onPress={() => setLimit(limit + 20)}>Show more treatments</Button> : null}
    </GlassDisclosure> : null}
    <GlassDisclosure title="Reward credits" summary={`${coinNumber.format(data.referral_points)} referral coins${data.manual_points > 0 ? ` · ${coinNumber.format(data.manual_points)} admin points` : ''}`} expanded={section === 'credits'} onPress={() => toggle('credits')}>
      <Text style={styles.detail}>Earn 100 referral coins for each unique patient you add. Credits expire three calendar months after they are earned.</Text>
      {data.credits.length === 0 ? <Text style={styles.muted}>No reward credits yet.</Text> : null}
      {data.credits.slice(0, limit).map((row) => <View style={styles.entry} key={row.id}>
        <Text style={styles.value}>{row.kind === 'treatment' ? 'Treatment coins' : row.kind === 'manual' ? 'Super admin points' : 'Patient referral coins'} · {amount(row.amount_hundredths)}</Text>
        {row.patient_name ? <Text style={styles.detail}>{row.patient_name}</Text> : null}
        <Text style={styles.detail}>Earned {formatDate(row.created_at)} · {row.status === 'expired' ? 'Expired' : 'Expiry'} {formatDate(row.expires_at)}</Text>
        <Text style={styles.tag}>{row.status} · {amount(row.remaining_hundredths)} remaining</Text>
        {row.reason ? <Text style={styles.muted}>{row.reason}</Text> : null}
      </View>)}
      {data.credits.length > limit ? <Button variant="secondary" onPress={() => setLimit(limit + 20)}>Show more credits</Button> : null}
    </GlassDisclosure>
    {data.claims.length > 0 ? <GlassDisclosure title="Claim history" summary={`${data.claims.length} ${data.claims.length === 1 ? 'claim' : 'claims'}`} expanded={section === 'claims'} onPress={() => toggle('claims')}>
      {data.claims.slice(0, limit).map((row) => <View style={styles.entry} key={row.id}>
        <Text style={styles.value}>{amount(row.consumed_coin_hundredths)} coins · {formatDate(row.created_at)}</Text>
        <Text style={styles.detail}>{inr(row.cash_minor_units)} cash · {inr(row.treatment_credit_minor_units)} clinic credit</Text>
        <Text style={styles.muted}>Cash payable {inr(row.available_cash_minor_units)} · Clinic credit available {inr(row.available_treatment_credit_minor_units)}</Text>
        {row.cash_paid_minor_units > 0 || row.treatment_credit_used_minor_units > 0 ? <Text style={styles.muted}>Paid out {inr(row.cash_paid_minor_units)} · Clinic credit used {inr(row.treatment_credit_used_minor_units)}</Text> : null}
        <Text style={styles.tag}>{row.status === 'reconciliation_required' ? 'Under review after refund' : row.status}</Text>
      </View>)}
      {data.claims.length > limit ? <Button variant="secondary" onPress={() => setLimit(limit + 20)}>Show more claims</Button> : null}
    </GlassDisclosure> : null}
  </>;
}

function makeStyles(colors: ThemeColors) { return StyleSheet.create({
  summaryCard: { padding: 0, gap: 0, overflow: 'hidden' },
  total: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm, paddingHorizontal: Space.lg, paddingVertical: Space.md, borderBottomWidth: 1, borderColor: colors.line, backgroundColor: colors.subtle },
  walletTotal: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'flex-start', paddingVertical: Space.xl, backgroundColor: colors.sidebar, borderBottomWidth: 0 },
  walletHeading: { color: colors.sidebarMuted, fontSize: 14 },
  totalBalance: { fontSize: 23, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  walletBalance: { color: colors.sidebarInk, fontSize: 38, lineHeight: 44 },
  compactBalance: { fontSize: 32, lineHeight: 36 },
  walletOf: { color: colors.sidebarMuted, fontSize: 16, fontWeight: '600' },
  summaryBody: { padding: Space.lg, gap: Space.md },
  summaryAction: { alignSelf: 'flex-start' },
  columns: { flexDirection: 'row', gap: Space.lg, flexWrap: 'wrap' },
  metric: { minWidth: 120, flex: 1, gap: Space.xs },
  balance: { fontSize: 20, lineHeight: 24, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  value: { fontSize: 15, fontWeight: '600', color: colors.ink },
  heading: { fontSize: 16, fontWeight: '700', color: colors.ink },
  label: { fontSize: 13, fontWeight: '500', color: colors.inkMuted },
  detail: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  pending: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
  muted: { color: colors.inkMuted, fontSize: 12, lineHeight: 18 },
  tag: { textTransform: 'capitalize', color: colors.tealDark, fontWeight: '600', fontSize: 13 },
  entry: { gap: Space.xs, paddingVertical: Space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
}); }
