import { useState } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { ProgressBar } from '@/components/ProgressBar';
import { RefreshNotice } from '@/components/RefreshNotice';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { usePatientPayments, usePatientWallet } from '@/features/patient/hooks';
import { formatPoints, PatientActivityList, PatientBalance, PatientError, PatientLoading } from '@/features/patient/PatientUI';
import type { RedemptionRules } from '@/features/patient/types';
import { formatDate, formatMoney } from '@/lib/format';
import { useManualRefresh } from '@/lib/refresh';

const pageSize = 20;

export default function PatientWalletScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const wallet = usePatientWallet();
  const payments = usePatientPayments();
  const { refreshing, refresh } = useManualRefresh([wallet, payments]);
  const [ledgerLimit, setLedgerLimit] = useState(pageSize);
  const [paymentLimit, setPaymentLimit] = useState(pageSize);
  const currentEntries = wallet.data?.ledger.filter((entry) => entry.policy_version === 'inr_v1') ?? [];
  const historicalEntries = wallet.data?.ledger.filter((entry) => entry.policy_version === 'legacy_zar_v1') ?? [];

  return (
    <Screen refreshControl={
      <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.tealDark} />
    }>
      <PageHeading title="My Wallet" subtitle="Your Kezza Coins, treatment credit and payments." />
      <RefreshNotice failed={[wallet.isRefetchError, payments.isRefetchError]} />
      {wallet.isLoading ? <PatientLoading label="Loading your wallet…" /> : null}
      {wallet.isLoadingError ? <PatientError error={wallet.error} onRetry={() => void wallet.refetch()} /> : null}
      {wallet.data ? (
        <>
          <PatientBalance points={wallet.data.total_points} credit={wallet.data.credit_minor_units} currency={wallet.data.currency} />
          <Card style={styles.info}>
            <View aria-hidden style={styles.infoIcon}><Icon name="info" size={18} color={colors.tealDark} /></View>
            <Text style={[styles.text, styles.infoText]}>{wallet.data.points_rate_description}</Text>
          </Card>
          {wallet.data.redemption_rules ? (
            <CoinUseCard balance={wallet.data.total_points} usable={wallet.data.redeemable_points ?? 0} rules={wallet.data.redemption_rules} />
          ) : null}
          <PatientActivityList entries={currentEntries.slice(0, ledgerLimit)} />
          {historicalEntries.length ? (
            <>
              <Card>
                <Text accessibilityRole="header" style={styles.heading}>Historical wallet</Text>
                <Text style={styles.text}>{formatPoints(wallet.data.legacy_zar_points)} legacy points · {formatMoney(wallet.data.legacy_zar_credit_minor_units, 'ZAR')}</Text>
              </Card>
              <PatientActivityList entries={historicalEntries.slice(0, ledgerLimit)} title="Historical activity" />
            </>
          ) : null}
          {Math.max(currentEntries.length, historicalEntries.length) > ledgerLimit ? (
            <Button variant="soft" onPress={() => setLedgerLimit((current) => current + pageSize)}>Show more entries</Button>
          ) : null}
        </>
      ) : null}
      {payments.isLoadingError ? <PatientError error={payments.error} onRetry={() => void payments.refetch()} /> : null}
      {payments.isLoading ? <PatientLoading label="Loading payments…" /> : null}
      {payments.data ? (
        <Card>
          <Text accessibilityRole="header" style={styles.heading}>Treatment payments</Text>
          {payments.data.length === 0 ? <Text style={styles.text}>No payments recorded.</Text> : payments.data.slice(0, paymentLimit).map((payment) => (
            <View key={payment.id} style={styles.payment}>
              <View aria-hidden style={styles.paymentIcon}><Icon name="file-text" size={16} color={colors.tealDark} /></View>
              <View style={styles.details}>
                <Text style={styles.heading}>{payment.treatment_name}</Text>
                <Text style={styles.text}>{formatDate(payment.created_at)} · {payment.status}</Text>
              </View>
              <Text style={styles.heading}>{formatMoney(payment.amount_minor_units, payment.currency)}</Text>
            </View>
          ))}
          {payments.data.length > paymentLimit ? <Button variant="soft" onPress={() => setPaymentLimit((current) => current + pageSize)}>Show more payments</Button> : null}
        </Card>
      ) : null}
    </Screen>
  );
}

/** How and when the patient can use coins on a clinic bill. */
function CoinUseCard({ balance, usable, rules }: { balance: number; usable: number; rules: RedemptionRules }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const value = (points: number) => formatMoney(Math.floor((points * 100) / rules.points_per_rupee), 'INR');
  const toGo = rules.min_points - balance;
  return (
    <Card style={styles.coinUse}>
      <View style={styles.coinUseHead}>
        <View aria-hidden style={styles.infoIcon}><Icon name="gift" size={18} color={colors.tealDark} /></View>
        <Text accessibilityRole="header" style={[styles.heading, styles.infoText]}>Use your coins at the clinic</Text>
      </View>
      {usable > 0 ? (
        <Text style={styles.coinUseLead}>
          You can use up to {formatPoints(usable)} coins ({value(usable)}) on your next clinic bill.
        </Text>
      ) : (
        <>
          <Text style={styles.coinUseLead}>{formatPoints(Math.max(balance, 0))} of {formatPoints(rules.min_points)} coins</Text>
          <ProgressBar value={balance / rules.min_points} label={`${formatPoints(Math.max(balance, 0))} of ${formatPoints(rules.min_points)} coins needed to use them on a bill`} />
          <Text style={styles.text}>Collect {formatPoints(toGo)} more coins to start using them on a clinic bill.</Text>
        </>
      )}
      <Text style={styles.text}>
        Ask at reception when you pay. Coins cover up to {rules.max_bill_percent}% of a bill, from {formatPoints(rules.min_points)} coins ({value(rules.min_points)}).
      </Text>
    </Card>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    heading: { color: colors.ink, fontSize: 14, fontWeight: '700' },
    text: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
    payment: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Space.sm, paddingTop: Space.md, borderTopWidth: 1, borderColor: colors.line },
    details: { flex: 1, gap: Space.xs },
    paymentIcon: { width: 34, height: 34, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    info: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    infoIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    infoText: { flex: 1 },
    coinUse: { gap: Space.sm },
    coinUseHead: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    coinUseLead: { color: colors.ink, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  });
}
