import { useState } from 'react';
import { router, useNavigation } from 'expo-router';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { useMobileControls } from '@/components/PressMotion';
import { BackBar, Card, PageHeading, Screen } from '@/components/Screen';
import { CommissionStatusBadge } from '@/components/StatusBadge';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { RewardActivity, RewardsSummary } from '@/features/wallet/RewardsPanel';
import { useAgentEarnings, useAgentRewards } from '@/features/wallet/hooks';
import { formatDate, formatMoney } from '@/lib/format';
import { getErrorMessage } from '@/lib/errors';

const LEDGER_PAGE_SIZE = 30;
const pointNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export default function WalletScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const mobile = useMobileControls();
  const navigation = useNavigation();
  const earnings = useAgentEarnings();
  const rewards = useAgentRewards();
  const [ledgerLimit, setLedgerLimit] = useState(LEDGER_PAGE_SIZE);
  const [refreshing, setRefreshing] = useState(false);
  const currencies = Object.entries(earnings.data?.earnings_by_currency ?? {});
  const reversedIds = new Set(earnings.data?.ledger.flatMap((entry) => (
    entry.status === 'reversed' && entry.reversal_of_id ? [entry.reversal_of_id] : []
  )));

  async function refreshWallet() {
    setRefreshing(true);
    try {
      await Promise.all([rewards.refetch({ cancelRefetch: false }), earnings.refetch({ cancelRefetch: false })]);
    } finally {
      setRefreshing(false);
    }
  }

  function returnFromWallet() {
    if ((navigation.getState()?.history?.length ?? 0) > 1) navigation.goBack();
    else router.replace('/(tabs)');
  }

  return (
    <Screen wide
      header={mobile ? <BackBar onPress={returnFromWallet} /> : null}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refreshWallet()}
          tintColor={colors.teal}
        />
      }
    >
      <View style={styles.workspace}>
        <View style={styles.pageHeader}>
          <PageHeading title="Wallet" />
          <Button variant="secondary" loading={refreshing} onPress={() => void refreshWallet()}>Refresh</Button>
        </View>
        <RewardsSummary wallet={rewards} />

        <Text accessibilityRole="header" style={styles.groupTitle}>Treatment commissions</Text>

        {earnings.isError ? (
          <InlineNotice tone="error">
            {getErrorMessage(earnings.error, 'Could not load earnings.')}
          </InlineNotice>
        ) : null}

        {earnings.isLoading ? <Card><Text style={styles.ledgerSub}>Loading commissions…</Text></Card> : null}

        {earnings.data ? (
          <>
            {currencies.map(([currency, totals]) => (
              <Card key={currency} style={styles.statement}>
                <View style={styles.statementHeader}>
                  <Text style={styles.totalLabel}>Total approved commission</Text>
                  <Text style={styles.totalValue}>{formatMoney(totals.total_earned_minor_units, currency)}</Text>
                </View>
                <MoneyRow label="Awaiting payout" value={totals.approved_minor_units} currency={currency} />
                <MoneyRow label="Pending admin approval" value={totals.pending_minor_units} currency={currency} highlightPending={totals.pending_minor_units > 0} />
                <MoneyRow label="Paid out" value={totals.paid_minor_units} currency={currency} />
              </Card>
            ))}

            <Card style={styles.statement}>
              <View style={styles.ledgerHeading}>
                <Text accessibilityRole="header" style={styles.groupTitle}>Commission activity</Text>
                {earnings.data.ledger.length > 0 ? <Text style={styles.count}>{earnings.data.ledger.length} {earnings.data.ledger.length === 1 ? 'entry' : 'entries'}</Text> : null}
              </View>
              {earnings.data.ledger.length === 0 ? (
                <View style={styles.ledgerRow}><Text style={styles.ledgerSub}>Commissions appear after Kezza records a referred patient’s treatment payment.</Text></View>
              ) : earnings.data.ledger.slice(0, ledgerLimit).map((entry) => {
                const reversed = reversedIds.has(entry.id);
                return (
                  <View key={entry.id} style={styles.ledgerRow}>
                    <View style={styles.ledgerTop}>
                      <Text style={styles.treatment}>
                        {entry.treatment_name || 'Referral commission'}
                      </Text>
                      <Text style={styles.amount}>{formatMoney(entry.amount_minor_units, entry.currency)}</Text>
                    </View>

                    <View style={styles.ledgerMeta}>
                      <CommissionStatusBadge status={reversed ? 'reversed' : entry.status} />
                      <Text style={styles.ledgerSub}>
                        {entry.tier_percent}% rate · {formatDate(entry.created_at)}
                      </Text>
                    </View>
                    {entry.treatment_amount_minor_units != null ? (
                      <Text style={styles.ledgerSub}>Treatment paid {formatMoney(entry.treatment_amount_minor_units, entry.currency)}</Text>
                    ) : null}
                    {entry.treatment_points != null ? (
                      <Text style={styles.ledgerSub}>{pointNumber.format(entry.treatment_points)} treatment points {entry.status === 'pending' ? 'pending approval' : 'earned'}</Text>
                    ) : null}
                    {entry.approved_at && (entry.status === 'approved' || entry.status === 'paid') ? (
                      <Text style={styles.ledgerSub}>
                        {reversed ? 'Originally approved' : 'Approved by Kezza'} on {formatDate(entry.approved_at)}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
              {ledgerLimit < earnings.data.ledger.length ? (
                <View style={styles.ledgerRow}><Button variant="secondary" onPress={() => setLedgerLimit((limit) => limit + LEDGER_PAGE_SIZE)}>Show more entries</Button></View>
              ) : null}
            </Card>
          </>
        ) : null}
        {rewards.data ? <RewardActivity data={rewards.data} /> : null}
      </View>
    </Screen>
  );
}

function MoneyRow({
  label,
  value,
  currency,
  highlightPending = false,
}: {
  label: string;
  value: number;
  currency: string;
  highlightPending?: boolean;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <View style={styles.moneyRow}>
      <Text style={styles.moneyLabel}>{label}</Text>
      <Text style={[styles.moneyValue, highlightPending && styles.pendingValue]}>
        {formatMoney(value, currency)}
      </Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  workspace: { width: '100%', maxWidth: 740, alignSelf: 'center', gap: Space.lg },
  pageHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
  statement: { padding: 0, gap: 0, overflow: 'hidden' },
  statementHeader: { backgroundColor: colors.subtle, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm, paddingHorizontal: Space.lg, paddingVertical: Space.md },
  groupTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  moneyRow: { flexDirection: 'row', justifyContent: 'space-between', gap: Space.md, alignItems: 'center', borderTopWidth: 1, borderColor: colors.line, paddingHorizontal: Space.lg, paddingVertical: Space.md },
  moneyLabel: { color: colors.inkMuted, fontSize: 13, flexShrink: 1 },
  moneyValue: { color: colors.ink, fontSize: 14, fontWeight: '600', flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  totalLabel: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  totalValue: { color: colors.ink, fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pendingValue: { color: colors.amber, fontWeight: '700' },
  ledgerHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: Space.sm, padding: Space.lg, backgroundColor: colors.subtle },
  count: { color: colors.inkMuted, fontSize: 12, fontWeight: '600' },
  ledgerRow: { padding: Space.lg, gap: Space.sm, borderTopWidth: 1, borderColor: colors.line },
  ledgerTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: Space.md },
  treatment: { flex: 1, color: colors.ink, fontWeight: '700', fontSize: 15 },
  amount: { color: colors.ink, fontSize: 15, fontWeight: '700', flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  ledgerMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Space.xs },
  ledgerSub: { color: colors.inkMuted, fontSize: 12, lineHeight: 17 },
}); }
