import { useState } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { CommissionStatusBadge } from '@/components/StatusBadge';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { RewardActivity, RewardsSummary } from '@/features/wallet/RewardsPanel';
import { useAgentEarnings, useAgentRewards } from '@/features/wallet/hooks';
import { formatDate, formatMoney } from '@/lib/format';
import { getErrorMessage } from '@/lib/errors';

const LEDGER_PAGE_SIZE = 30;

export default function WalletScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const earnings = useAgentEarnings();
  const rewards = useAgentRewards();
  const [ledgerLimit, setLedgerLimit] = useState(LEDGER_PAGE_SIZE);
  const currencies = Object.entries(earnings.data?.earnings_by_currency ?? {});
  const reversedIds = new Set(earnings.data?.ledger.flatMap((entry) => (
    entry.status === 'reversed' && entry.reversal_of_id ? [entry.reversal_of_id] : []
  )));

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={earnings.isRefetching || rewards.isRefetching}
          onRefresh={() => { void rewards.refetch(); void earnings.refetch({ cancelRefetch: false }); }}
          tintColor={colors.teal}
        />
      }
    >
      <PageHeading eyebrow="Agent account" title="Reward wallet" subtitle="Track your points, approved treatments and claims." />
      <RewardsSummary wallet={rewards} />
      {rewards.data ? <RewardActivity data={rewards.data} /> : null}

      {earnings.isError ? (
        <InlineNotice tone="error">
          {getErrorMessage(earnings.error, 'Could not load earnings.')}
        </InlineNotice>
      ) : null}

      {earnings.data && earnings.data.ledger.length > 0 ? (
        <>
          <Text style={styles.groupTitle}>Previous commission plan</Text>
          {currencies.map(([currency, totals]) => (
              <View key={currency} style={styles.currencyGroup}>
                <Text style={styles.groupTitle}>{currency} balance</Text>
                <Card>
                  <MoneyRow
                    label="Total earned"
                    value={totals.total_earned_minor_units}
                    currency={currency}
                    strong
                  />
                  <View style={styles.rule} />
                  <MoneyRow label="Approved · awaiting payout" value={totals.approved_minor_units} currency={currency} />
                  <MoneyRow label="Pending admin approval" value={totals.pending_minor_units} currency={currency} highlightPending={totals.pending_minor_units > 0} />
                  <MoneyRow label="Paid out" value={totals.paid_minor_units} currency={currency} />
                </Card>
              </View>
            ))}

          <View style={styles.sectionHeader}>
            <Text style={styles.groupTitle}>Commission activity</Text>
            <Text style={styles.count}>{earnings.data.ledger.length} entries</Text>
          </View>

          {earnings.data.ledger.slice(0, ledgerLimit).map((entry) => {
              const reversed = reversedIds.has(entry.id);
              return (
                <Card key={entry.id} style={styles.ledgerCard}>
                  <View style={styles.ledgerTop}>
                    <Text style={styles.treatment} numberOfLines={1}>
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
                  {entry.approved_at && (entry.status === 'approved' || entry.status === 'paid') ? (
                    <Text style={styles.ledgerSub}>
                      {reversed ? 'Originally approved' : 'Approved by Kezza'} on {formatDate(entry.approved_at)}
                    </Text>
                  ) : null}
                </Card>
              );
            })}
          {ledgerLimit < earnings.data.ledger.length ? (
            <Button variant="secondary" onPress={() => setLedgerLimit((limit) => limit + LEDGER_PAGE_SIZE)}>Show more entries</Button>
          ) : null}
          <Button variant="quiet" disabled={earnings.isFetching} onPress={() => void earnings.refetch({ cancelRefetch: false })}>
            {earnings.isRefetching ? 'Refreshing earnings…' : 'Refresh earnings'}
          </Button>
        </>
      ) : null}
    </Screen>
  );
}

function MoneyRow({
  label,
  value,
  currency,
  strong = false,
  highlightPending = false,
}: {
  label: string;
  value: number;
  currency: string;
  strong?: boolean;
  highlightPending?: boolean;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <View style={styles.moneyRow}>
      <Text style={[styles.moneyLabel, strong && styles.totalLabel]}>{label}</Text>
      <Text
        style={[
          styles.moneyValue,
          strong && styles.totalValue,
          highlightPending && styles.pendingValue,
        ]}
      >
        {formatMoney(value, currency)}
      </Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  currencyGroup: { gap: Space.md },
  groupTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  moneyRow: { flexDirection: 'row', justifyContent: 'space-between', gap: Space.md, alignItems: 'center' },
  moneyLabel: { color: colors.inkMuted, fontSize: 13, flexShrink: 1 },
  moneyValue: { color: colors.ink, fontSize: 14, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  totalLabel: { color: colors.ink, fontWeight: '800' },
  totalValue: { color: colors.teal, fontSize: 20, fontWeight: '900' },
  pendingValue: { color: colors.amber, fontWeight: '800' },
  rule: { height: 1, backgroundColor: colors.line },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: Space.sm },
  count: { color: colors.inkMuted, fontSize: 12, fontWeight: '700' },
  ledgerCard: { padding: Space.lg, gap: Space.sm },
  ledgerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
  treatment: { flex: 1, color: colors.ink, fontWeight: '800', fontSize: 15 },
  amount: { color: colors.teal, fontSize: 15, fontWeight: '900', flexShrink: 1, textAlign: 'right' },
  ledgerMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
  ledgerSub: { color: colors.inkMuted, fontSize: 12, fontWeight: '600' },
}); }
