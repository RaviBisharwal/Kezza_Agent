import { useRef, useState } from 'react';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Card } from '@/components/Screen';
import { GlassDisclosure } from '@/components/GlassDisclosure';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { formatDate, formatMoney } from '@/lib/format';
import { useAuthStore } from '@/store/auth-store';
import { useAgentRewards, useClaimRewards } from './hooks';
import type { AgentRewards } from './types';

const coinNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const amount = (hundredths: number) => coinNumber.format(hundredths / 100);
const inr = (paise: number) => formatMoney(paise, 'INR');

export function RewardsSummary({ wallet, compact = false }: { wallet: ReturnType<typeof useAgentRewards>; compact?: boolean }) {
  const colors = useAppColors();
  const styles = makeStyles(colors);
  const data = wallet.data;
  if (!data) return (
    <Card>
      <Text style={styles.heading}>Kezza rewards</Text>
      {wallet.isError ? <>
        <InlineNotice tone="error">{getErrorMessage(wallet.error, 'Could not load your reward balance.')}</InlineNotice>
        <Button variant="secondary" onPress={() => void wallet.refetch()}>Retry</Button>
      </> : <Text style={styles.muted}>Loading your rewards…</Text>}
    </Card>
  );
  const fraction = Math.max(0, Math.min(1, data.treatment_coin_hundredths / data.threshold_coin_hundredths));
  return (
    <Card>
      <View style={styles.columns}>
        <View style={styles.metric}>
          <Text style={styles.label}>Treatment coins</Text>
          <Text style={styles.balance}>{amount(data.treatment_coin_hundredths)}</Text>
        </View>
        <View style={styles.metric}>
          <Text style={styles.label}>Bonus points</Text>
          <Text style={styles.balance}>{coinNumber.format(data.bonus_points)}</Text>
        </View>
      </View>
      <Text style={styles.detail}>Approved treatment total · {inr(data.approved_treatment_minor_units)}</Text>
      <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel="Progress toward next treatment reward claim" accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}>
        <View style={[styles.fill, { width: `${fraction * 100}%` }]} />
      </View>
      <Text style={styles.detail}>{data.claimable_blocks > 0
        ? `${data.claimable_blocks} ${data.claimable_blocks === 1 ? 'claim' : 'claims'} available`
        : `${amount(data.threshold_coin_hundredths - data.treatment_coin_hundredths)} treatment coins to your next claim`}</Text>
      {data.next_expiry_at ? <Text style={styles.muted}>Next credit expires {formatDate(data.next_expiry_at)}</Text> : null}
      {wallet.isError ? <InlineNotice tone="error">Showing your last balance. Refresh to check for updates.</InlineNotice> : null}
      {compact ? <Button variant="secondary" onPress={() => router.push('/wallet')}>Open reward wallet</Button> : null}
    </Card>
  );
}

export function RewardActivity({ data }: { data: AgentRewards }) {
  const styles = makeStyles(useAppColors());
  const agentId = useAuthStore((state) => state.user?.agentId);
  const claim = useClaimRewards();
  const submitting = useRef(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [section, setSection] = useState<'treatments' | 'credits' | 'claims' | null>('treatments');
  const [limit, setLimit] = useState(20);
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
    <Card>
      <Text style={styles.heading}>Claim a reward</Text>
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
    </Card>
    <GlassDisclosure title="Treatment approvals" summary={`${data.treatments.length} treatment records`} expanded={section === 'treatments'} onPress={() => toggle('treatments')}>
      {data.treatments.length === 0 ? <Text style={styles.muted}>No treatment payments recorded yet.</Text> : null}
      {data.treatments.slice(0, limit).map((row) => <View style={styles.entry} key={row.id}>
        <Text style={styles.value}>{row.patient_name} · {row.treatment_name}</Text>
        <Text style={styles.detail}>Submitted {inr(row.collected_minor_units)} · {formatDate(row.created_at)}</Text>
        <Text style={styles.tag}>{row.status === 'pending' ? 'Awaiting admin approval' : row.status.replaceAll('_', ' ')}{row.approved_amount_minor_units != null ? ` · ${inr(row.approved_amount_minor_units)}` : ''}</Text>
        {row.reviewed_at ? <Text style={styles.muted}>Reviewed {formatDate(row.reviewed_at)}</Text> : null}
        {row.reason ? <Text style={styles.muted}>{row.reason}</Text> : null}
      </View>)}
      {data.treatments.length > limit ? <Button variant="secondary" onPress={() => setLimit(limit + 20)}>Show more treatments</Button> : null}
    </GlassDisclosure>
    <GlassDisclosure title="Reward credits" summary={`${coinNumber.format(data.referral_points)} referral points · ${coinNumber.format(data.manual_points)} admin points`} expanded={section === 'credits'} onPress={() => toggle('credits')}>
      <Text style={styles.detail}>Earn 100 bonus points for each unique patient referral. Treatment claims use your treatment coins. Credits expire three calendar months after they are earned.</Text>
      {data.credits.length === 0 ? <Text style={styles.muted}>No reward credits yet.</Text> : null}
      {data.credits.slice(0, limit).map((row) => <View style={styles.entry} key={row.id}>
        <Text style={styles.value}>{row.kind === 'treatment' ? 'Treatment coins' : row.kind === 'manual' ? 'Super admin points' : 'Patient referral points'} · {amount(row.amount_hundredths)}</Text>
        {row.patient_name ? <Text style={styles.detail}>{row.patient_name}</Text> : null}
        <Text style={styles.detail}>Earned {formatDate(row.created_at)} · {row.status === 'expired' ? 'Expired' : 'Expiry'} {formatDate(row.expires_at)}</Text>
        <Text style={styles.tag}>{row.status} · {amount(row.remaining_hundredths)} remaining</Text>
        {row.reason ? <Text style={styles.muted}>{row.reason}</Text> : null}
      </View>)}
      {data.credits.length > limit ? <Button variant="secondary" onPress={() => setLimit(limit + 20)}>Show more credits</Button> : null}
    </GlassDisclosure>
    <GlassDisclosure title="Claim history" summary={`${data.claims.length} ${data.claims.length === 1 ? 'claim' : 'claims'}`} expanded={section === 'claims'} onPress={() => toggle('claims')}>
      {data.claims.length === 0 ? <Text style={styles.muted}>Your completed claims will appear here.</Text> : null}
      {data.claims.slice(0, limit).map((row) => <View style={styles.entry} key={row.id}>
        <Text style={styles.value}>{amount(row.consumed_coin_hundredths)} coins · {formatDate(row.created_at)}</Text>
        <Text style={styles.detail}>{inr(row.cash_minor_units)} cash · {inr(row.treatment_credit_minor_units)} clinic credit</Text>
        <Text style={styles.muted}>Cash payable {inr(row.available_cash_minor_units)} · Clinic credit available {inr(row.available_treatment_credit_minor_units)}</Text>
        {row.cash_paid_minor_units > 0 || row.treatment_credit_used_minor_units > 0 ? <Text style={styles.muted}>Paid out {inr(row.cash_paid_minor_units)} · Clinic credit used {inr(row.treatment_credit_used_minor_units)}</Text> : null}
        <Text style={styles.tag}>{row.status === 'reconciliation_required' ? 'Under review after refund' : row.status}</Text>
      </View>)}
      {data.claims.length > limit ? <Button variant="secondary" onPress={() => setLimit(limit + 20)}>Show more claims</Button> : null}
    </GlassDisclosure>
  </>;
}

function makeStyles(colors: ThemeColors) { return StyleSheet.create({
  columns: { flexDirection: 'row', gap: Space.lg, flexWrap: 'wrap' },
  metric: { minWidth: 120, flex: 1, gap: Space.xs },
  balance: { fontSize: 26, fontWeight: '900', color: colors.tealDark },
  value: { fontSize: 15, fontWeight: '800', color: colors.ink },
  heading: { fontSize: 19, fontWeight: '800', color: colors.ink },
  label: { fontSize: 12, fontWeight: '700', color: colors.inkMuted },
  track: { height: 7, borderRadius: 4, backgroundColor: colors.softTeal, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.tealDark },
  detail: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  muted: { color: colors.inkMuted, fontSize: 12, lineHeight: 18 },
  tag: { textTransform: 'capitalize', color: colors.tealDark, fontWeight: '700', fontSize: 13 },
  entry: { gap: Space.xs, paddingVertical: Space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
}); }
