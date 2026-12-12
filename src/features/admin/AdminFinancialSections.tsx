import { useRef, useState, type PropsWithChildren } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { FormField } from '@/components/FormField';
import { InlineNotice } from '@/components/Button';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { formatDate, formatMoney } from '@/lib/format';
import { newRequestId } from '@/lib/request-id';
import { treatmentAmount } from './AdminReferralActions';
import { AdminPanel, AdminQueryError, AdminState } from './AdminUI';
import {
  useAdminPatientSearch,
  useAdminPatientTreatments,
  useApproveCommission,
  useApproveCommissionBatch,
  useGrantPatientPoints,
  usePatientRedemptions,
  usePendingCommissions,
  useRedeemPatientPoints,
  useReverseRedemption,
} from './hooks';
import type { AdminPatient, PatientRedemption, PatientTreatment, PendingCommission, RedemptionRules } from './types';

type Notice = { tone: 'success' | 'error'; message: string };
type PointsCredit = { patientId: string; points: number; reason: string; requestId: string };
type BillRedemption = { points: number; billPaise: number; reference: string; requestId: string };
type Approval = { type: 'batch'; items: PendingCommission[] } | { type: 'single'; item: PendingCommission };

function formatCount(value: number) {
  return value.toLocaleString('en-IN');
}

const WALLET_PAGE_SIZE = 8;

export function AdminWallets({ active }: { active: boolean }) {
  const styles = createStyles(useAppColors());
  const [search, setSearch] = useState('');
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);
  const [limit, setLimit] = useState(WALLET_PAGE_SIZE);
  const term = search.trim();
  const recent = term.length === 0;
  const searchQuery = useAdminPatientSearch(term, active);
  const matches = searchQuery.data ?? [];
  // Keep the initial choice stable when background refresh brings in new payments.
  if (recent && !selectedPhone && matches[0]) setSelectedPhone(matches[0].phone_e164);
  const patient = selectedPhone ? matches.find((item) => item.phone_e164 === selectedPhone)
    : recent ? matches[0] : undefined;

  function updateSearch(value: string) {
    setSearch(value);
    if (term === value.trim()) return;
    setSelectedPhone(null);
    setLimit(WALLET_PAGE_SIZE);
  }

  return (
    <View style={styles.split}>
      <AdminPanel title="Find a patient" style={styles.searchPanel}>
        <FormField
          label="Name or mobile number"
          placeholder="Search patients"
          value={search}
          onChangeText={updateSearch}
          maxLength={100}
          compact
        />
        {term.length === 1 ? (
          <AdminState title="Search patient wallets" detail="Enter at least two letters or digits." />
        ) : (
          <>
            {searchQuery.isError ? <AdminQueryError title="Patient wallets could not refresh" error={searchQuery.error} onRetry={() => void searchQuery.refetch()} /> : null}
            {searchQuery.isLoading ? <AdminState title={recent ? 'Loading recent patients…' : 'Finding patients…'} loading /> : null}
            {searchQuery.isSuccess && matches.length === 0 ? (
              <AdminState
                title={recent ? 'No patients yet' : 'No patients found'}
                detail={recent ? 'Patients appear here when they sign up or a treatment is recorded.' : 'Check the spelling or search by mobile number.'}
              />
            ) : null}
            {matches.length ? (
              <View style={styles.results}>
                <Text accessibilityRole="header" style={styles.listHeading}>{recent ? 'Recent patients' : 'Search results'}</Text>
                {matches.slice(0, limit).map((match) => {
                  const selected = match.phone_e164 === patient?.phone_e164;
                  return (
                    <Pressable
                      key={match.phone_e164}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setSelectedPhone(match.phone_e164)}
                      style={({ pressed }) => [styles.patientRow, selected && styles.patientRowSelected, pressed && styles.pressed]}
                    >
                      <View style={styles.patientAvatar} aria-hidden>
                        <Text style={styles.patientInitial}>{match.full_name.trim().slice(0, 1).toUpperCase() || 'P'}</Text>
                      </View>
                      <View style={styles.rowCopy}>
                        <Text style={styles.rowTitle}>{match.full_name}</Text>
                        <Text style={styles.caption}>{match.phone_e164}</Text>
                        {match.wallet_status === 'pending_signup' ? <Text style={styles.caption}>Signup pending</Text> : null}
                        {match.agent_code ? <Text style={styles.partnerTag}>Partner · {match.agent_code}</Text> : null}
                      </View>
                      <View style={styles.balance}>
                        <Text style={styles.balanceValue}>{formatMoney(match.treatment_paid_minor_units, 'INR')}</Text>
                        <Text style={styles.caption}>Treatment paid</Text>
                      </View>
                    </Pressable>
                  );
                })}
                {matches.length > limit ? <FinanceAction label="Show more patients" secondary onPress={() => setLimit(limit + WALLET_PAGE_SIZE)} /> : null}
              </View>
            ) : null}
          </>
        )}
      </AdminPanel>
      <View style={styles.walletColumn}>
        {patient ? <PatientWalletDetails key={patient.phone_e164} patient={patient} active={active} /> : (
          <AdminPanel title="Wallet details">
            <AdminState title="Select a patient" detail="Choose a patient to see their treatment payments and wallet." />
          </AdminPanel>
        )}
      </View>
    </View>
  );
}

const coinStatus = {
  credited: 'credited',
  pending_signup: 'pending signup',
  refunded: 'canceled',
} as const;

function treatmentCoinLabel(treatment: PatientTreatment) {
  const { credit_status: status, patient_coins: coins } = treatment;
  if (status === 'none' || !coins) return null;
  return `${formatCount(coins)} ${coins === 1 ? 'coin' : 'coins'} ${coinStatus[status]}`;
}

function PatientWalletDetails({ patient, active }: { patient: AdminPatient; active: boolean }) {
  const styles = createStyles(useAppColors());
  const treatments = useAdminPatientTreatments(patient, active);
  const [limit, setLimit] = useState(WALLET_PAGE_SIZE);
  const hasWallet = patient.wallet_status === 'active';
  const rows = treatments.data ?? [];

  return (
    <>
      <AdminPanel title={patient.full_name} description={patient.agent_code ? `${patient.phone_e164} · Referral partner ${patient.agent_code}` : patient.phone_e164}>
        <View style={styles.metrics}>
          <View style={styles.metric}>
            <Text style={styles.caption}>Total treatment paid (INR)</Text>
            <Text style={styles.metricValue}>{formatMoney(patient.treatment_paid_minor_units, 'INR')}</Text>
          </View>
          {hasWallet ? (
            <>
              <View style={styles.metric}>
                <Text style={styles.caption}>Wallet coins</Text>
                <Text style={styles.metricValue}>{formatCount(patient.total_points)}</Text>
              </View>
              <View style={styles.metric}>
                <Text style={styles.caption}>Treatment credit value</Text>
                <Text style={styles.metricValue}>{formatMoney(patient.credit_minor_units, 'INR')}</Text>
              </View>
            </>
          ) : (
            <View style={styles.metric}>
              <Text style={styles.caption}>Wallet status</Text>
              <Text style={styles.metricValue}>Signup pending</Text>
            </View>
          )}
        </View>
      </AdminPanel>
      {hasWallet && patient.patient_id ? (
        <PatientRedemptionPanel key={`redeem-${patient.patient_id}`} patient={patient} patientId={patient.patient_id} active={active} />
      ) : null}
      <AdminPanel title="Treatment payments">
        {treatments.isError ? <AdminQueryError title="Treatment payments could not refresh" error={treatments.error} onRetry={() => void treatments.refetch()} /> : null}
        {treatments.isLoading ? <AdminState title="Loading payments…" loading /> : null}
        {treatments.isSuccess && rows.length === 0 ? <AdminState title="No treatment payments yet" /> : null}
        {rows.slice(0, limit).map((treatment) => {
          const coins = treatmentCoinLabel(treatment);
          return (
            <View key={treatment.payment_id} style={styles.paymentRow}>
              <View style={styles.rowCopy}>
                <Text style={styles.rowTitle}>{treatment.treatment_name}</Text>
                <Text style={styles.caption}>{formatDate(treatment.recorded_at)}</Text>
                {coins ? <Text style={styles.caption}>{coins}</Text> : null}
              </View>
              <View style={styles.balance}>
                <Text style={styles.balanceValue}>{formatMoney(treatment.amount_minor_units, treatment.currency)}</Text>
                <Text style={treatment.status === 'refunded' ? styles.refundedStatus : styles.verifiedStatus}>
                  {treatment.status === 'refunded' ? 'Refunded' : 'Verified'}
                </Text>
              </View>
            </View>
          );
        })}
        {rows.length > limit ? <FinanceAction label="Show more payments" secondary onPress={() => setLimit(limit + WALLET_PAGE_SIZE)} /> : null}
      </AdminPanel>
      {hasWallet && patient.patient_id ? <PatientCreditForm key={patient.patient_id} patient={patient} patientId={patient.patient_id} /> : null}
    </>
  );
}

function PatientCreditForm({ patient, patientId }: { patient: AdminPatient; patientId: string }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [credit, setCredit] = useState<PointsCredit | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const creditInProgress = useRef(false);
  // The key of the credit last reviewed. A retry of the same credit reuses it, so a lost
  // response cannot credit the wallet twice; a changed credit gets a fresh key.
  const creditKey = useRef<{ points: number; reason: string; id: string } | null>(null);
  const grantMutation = useGrantPatientPoints();
  const pointsValue = Number(points);
  const auditReason = reason.trim();
  const validPoints = /^\d+$/.test(points) && pointsValue >= 1 && pointsValue <= 1_000_000;
  const canCredit = validPoints && auditReason.length >= 3;

  async function confirmCredit(request: PointsCredit) {
    if (creditInProgress.current) return;
    creditInProgress.current = true;
    setNotice(null);
    try {
      await grantMutation.mutateAsync({
        patientId: request.patientId,
        points: request.points,
        reason: request.reason,
        requestId: request.requestId,
      });
      creditKey.current = null;
      setCredit(null);
      setPoints('');
      setReason('');
      setNotice({ tone: 'success', message: `Credited ${formatCount(request.points)} coins to ${patient.full_name}.` });
    } catch (error) {
      setCredit(null);
      setNotice({ tone: 'error', message: getErrorMessage(error, 'Could not credit coins. Try again.') });
    } finally {
      creditInProgress.current = false;
    }
  }

  return (
    <AdminPanel title="Credit coins" description="Add a manual wallet credit with an audit reason.">
      {notice ? <InlineNotice tone={notice.tone}>{notice.message}</InlineNotice> : null}
      <FormField
        label="Coins to credit"
        value={points}
        onChangeText={setPoints}
        placeholder="1–10,00,000"
        keyboardType="number-pad"
        maxLength={7}
        editable={!grantMutation.isPending}
        compact
      />
      {points && !validPoints ? <Text style={styles.validation}>Enter a whole number from 1 to 10,00,000.</Text> : null}
      <FormField
        label="Audit reason"
        value={reason}
        onChangeText={setReason}
        placeholder="At least 3 characters"
        maxLength={220}
        editable={!grantMutation.isPending}
        compact
      />
      <FinanceAction
        label="Review credit"
        disabled={!canCredit}
        busy={grantMutation.isPending}
        onPress={() => {
          if (!canCredit) return;
          if (creditKey.current?.points !== pointsValue || creditKey.current.reason !== auditReason) {
            creditKey.current = { points: pointsValue, reason: auditReason, id: newRequestId() };
          }
          setCredit({ patientId, points: pointsValue, reason: auditReason, requestId: creditKey.current.id });
        }}
      />
      {credit ? (
        <FinanceReview
          title="Confirm wallet credit"
          note={`Add ${formatCount(credit.points)} coins to ${patient.full_name} (${patient.phone_e164}).`}
          confirmLabel="Credit coins"
          busy={grantMutation.isPending}
          onCancel={() => setCredit(null)}
          onConfirm={() => { void confirmCredit(credit); }}
        >
          <Text style={styles.caption}>Audit reason</Text>
          <Text style={styles.rowTitle}>{credit.reason}</Text>
        </FinanceReview>
      ) : null}
    </AdminPanel>
  );
}

/** The bill discount in paise: 25 coins are ₹1. */
function coinValue(points: number, rules: RedemptionRules) {
  return Math.floor((points * 100) / rules.points_per_rupee);
}

/** The most coins one bill can take: its allowed share, rounded down to whole rupees. */
function maxCoinsForBill(billPaise: number, rules: RedemptionRules) {
  return Math.floor(Math.floor((billPaise * rules.max_bill_percent) / 100) / 100) * rules.points_per_rupee;
}

function PatientRedemptionPanel({ patient, patientId, active }: { patient: AdminPatient; patientId: string; active: boolean }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const view = usePatientRedemptions(patientId, active);
  const redeem = useRedeemPatientPoints(patientId);
  const reverse = useReverseRedemption(patientId);
  const [bill, setBill] = useState('');
  const [coins, setCoins] = useState('');
  const [reference, setReference] = useState('');
  const [review, setReview] = useState<BillRedemption | null>(null);
  const [reversing, setReversing] = useState<PatientRedemption | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [confirmReversal, setConfirmReversal] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [limit, setLimit] = useState(WALLET_PAGE_SIZE);
  const inProgress = useRef(false);
  // The key of the redemption last reviewed. A retry of the same redemption reuses it, so a
  // lost response cannot spend the coins twice; a changed redemption gets a fresh key.
  const redemptionKey = useRef<{ points: number; billPaise: number; reference: string; id: string } | null>(null);

  const title = 'Use coins on a bill';
  if (!view.data) {
    return (
      <AdminPanel title={title}>
        {view.isError ? <AdminQueryError title="Coin redemptions could not load" error={view.error} onRetry={() => void view.refetch()} />
          : <AdminState title="Loading coin redemptions…" loading />}
      </AdminPanel>
    );
  }

  const { rules, total_points: balance, redeemable_points: redeemable, redemptions } = view.data;
  const money = (paise: number) => formatMoney(paise, 'INR');
  const billPaise = treatmentAmount(bill);
  const pointsValue = /^\d{1,9}$/.test(coins) ? Number(coins) : null;
  const billMax = billPaise === null ? null : maxCoinsForBill(billPaise, rules);
  const usable = billMax === null ? redeemable : Math.min(redeemable, billMax);
  const billReference = reference.trim();
  let coinProblem: string | null = null;
  if (coins) {
    if (pointsValue === null) coinProblem = 'Enter whole coins, using digits only.';
    else if (pointsValue < rules.min_points) coinProblem = `Use at least ${formatCount(rules.min_points)} coins.`;
    else if (pointsValue % rules.point_step) coinProblem = `Use coins in steps of ${rules.point_step}, so the discount is in whole rupees.`;
    else if (pointsValue > balance) coinProblem = `This wallet has ${formatCount(Math.max(balance, 0))} coins.`;
    else if (billMax !== null && pointsValue > billMax) {
      coinProblem = `Coins can pay up to ${rules.max_bill_percent}% of this bill: at most ${formatCount(billMax)} coins.`;
    }
  }
  const canReview = billPaise !== null && pointsValue !== null && !coinProblem;
  const credit = canReview ? coinValue(pointsValue, rules) : 0;
  const reason = reversalReason.trim();

  async function confirmRedemption(request: BillRedemption) {
    if (inProgress.current) return;
    inProgress.current = true;
    setNotice(null);
    try {
      const receipt = await redeem.mutateAsync({
        points: request.points,
        billAmountRupees: (request.billPaise / 100).toFixed(2),
        billReference: request.reference,
        requestId: request.requestId,
      });
      redemptionKey.current = null;
      setReview(null);
      setBill('');
      setCoins('');
      setReference('');
      setNotice({
        tone: 'success',
        message: `Used ${formatCount(receipt.points)} coins (${money(receipt.credit_minor_units)} off). ${patient.full_name} pays ${money(receipt.payable_minor_units)}.`,
      });
    } catch (error) {
      setReview(null);
      setNotice({ tone: 'error', message: getErrorMessage(error, 'The redemption was not confirmed. Review it again; it is applied only once.') });
    } finally {
      inProgress.current = false;
    }
  }

  async function confirmReverse(redemption: PatientRedemption) {
    if (inProgress.current) return;
    inProgress.current = true;
    setNotice(null);
    try {
      const receipt = await reverse.mutateAsync({ redemptionId: redemption.redemption_id, reason });
      setReversing(null);
      setReversalReason('');
      setNotice({ tone: 'success', message: `Reversed. ${formatCount(receipt.points)} coins are back in ${patient.full_name}’s wallet.` });
    } catch (error) {
      setNotice({ tone: 'error', message: getErrorMessage(error, 'The reversal was not confirmed. Try again; it is applied only once.') });
    } finally {
      setConfirmReversal(false);
      inProgress.current = false;
    }
  }

  return (
    <AdminPanel
      title={title}
      description={`${formatCount(rules.points_per_rupee)} coins = ₹1 off. Use ${formatCount(rules.min_points)} coins or more, up to ${rules.max_bill_percent}% of a bill.`}
    >
      {notice ? <InlineNotice tone={notice.tone}>{notice.message}</InlineNotice> : null}
      {redeemable === 0 ? (
        <AdminState
          title="Not enough coins yet"
          detail={`${patient.full_name} has ${formatCount(balance)} coins. Coins can be used from ${formatCount(rules.min_points)} (${money(coinValue(rules.min_points, rules))}).`}
        />
      ) : (
        <>
          <FormField
            label="Bill amount (₹)"
            placeholder="2500.00"
            value={bill}
            onChangeText={setBill}
            maxLength={11}
            editable={!redeem.isPending}
            compact
          />
          {bill && billPaise === null ? <Text style={styles.validation}>Enter the bill in rupees, with up to two decimals.</Text> : null}
          {billMax !== null && billMax < rules.min_points ? (
            <Text style={styles.caption}>
              Coins can pay up to {money(coinValue(billMax, rules))} of this bill, which is below the {formatCount(rules.min_points)}-coin minimum.
            </Text>
          ) : null}
          <FormField
            label="Coins to use"
            placeholder={`${formatCount(rules.min_points)} or more`}
            value={coins}
            onChangeText={setCoins}
            keyboardType="number-pad"
            maxLength={9}
            editable={!redeem.isPending}
            compact
          />
          {coinProblem ? <Text style={styles.validation}>{coinProblem}</Text> : null}
          {billPaise !== null && usable >= rules.min_points ? (
            <View style={styles.usable}>
              <Text style={[styles.caption, styles.usableText]}>
                Up to {formatCount(usable)} coins ({money(coinValue(usable, rules))}) on this bill.
              </Text>
              {pointsValue !== usable ? (
                <FinanceAction label={`Use ${formatCount(usable)}`} secondary disabled={redeem.isPending} onPress={() => setCoins(String(usable))} />
              ) : null}
            </View>
          ) : null}
          <FormField
            label="Bill or receipt number (optional)"
            placeholder="RCPT-1042"
            value={reference}
            onChangeText={setReference}
            autoCapitalize="characters"
            maxLength={100}
            editable={!redeem.isPending}
            compact
          />
          {canReview && billPaise !== null ? (
            <Text style={styles.rowTitle}>{money(credit)} off · {patient.full_name} pays {money(billPaise - credit)}</Text>
          ) : null}
          <FinanceAction
            label="Review redemption"
            disabled={!canReview}
            busy={redeem.isPending}
            onPress={() => {
              if (!canReview || billPaise === null || pointsValue === null) return;
              const key = redemptionKey.current;
              if (key?.points !== pointsValue || key.billPaise !== billPaise || key.reference !== billReference) {
                redemptionKey.current = { points: pointsValue, billPaise, reference: billReference, id: newRequestId() };
              }
              setNotice(null);
              setReview({ points: pointsValue, billPaise, reference: billReference, requestId: redemptionKey.current!.id });
            }}
          />
        </>
      )}

      <View style={styles.redemptionHistory}>
        <Text accessibilityRole="header" style={styles.listHeading}>Coin redemptions</Text>
        {view.isError ? <AdminQueryError title="Coin redemptions could not refresh" error={view.error} onRetry={() => void view.refetch()} /> : null}
        {redemptions.length === 0 ? <Text style={styles.caption}>No coins used on bills yet.</Text> : null}
        {redemptions.slice(0, limit).map((row) => {
          const reversed = row.status === 'reversed';
          const open = !reversed && reversing?.redemption_id === row.redemption_id;
          return (
            <View key={row.redemption_id} style={styles.paymentRow}>
              <View style={styles.rowCopy}>
                <Text style={styles.rowTitle}>{formatCount(row.points)} coins · {money(row.credit_minor_units)} off</Text>
                <Text style={styles.caption}>
                  Bill {money(row.bill_minor_units)}{row.bill_reference ? ` · ${row.bill_reference}` : ''} · {formatDate(row.created_at)} · {row.recorded_by}
                </Text>
                {reversed ? (
                  <Text style={styles.caption}>Reversed by {row.reversed_by ?? 'an admin'}: {row.reversal_reason}</Text>
                ) : null}
                {open ? (
                  <View style={styles.reversalBox}>
                    <FormField
                      label="Reason for the reversal"
                      placeholder="At least 3 characters"
                      value={reversalReason}
                      onChangeText={setReversalReason}
                      maxLength={220}
                      autoCapitalize="sentences"
                      editable={!reverse.isPending}
                      compact
                    />
                    <View style={styles.reviewActions}>
                      <FinanceAction label="Cancel" secondary disabled={reverse.isPending} onPress={() => { setReversing(null); setReversalReason(''); }} />
                      <FinanceAction label="Review reversal" disabled={reason.length < 3} busy={reverse.isPending} onPress={() => setConfirmReversal(true)} />
                    </View>
                  </View>
                ) : null}
              </View>
              <View style={styles.balance}>
                <Text style={reversed ? styles.refundedStatus : styles.verifiedStatus}>{reversed ? 'Reversed' : 'Used'}</Text>
                {!reversed && !open ? (
                  <FinanceAction
                    label="Reverse"
                    accessibilityLabel={`Reverse ${formatCount(row.points)} coins used on ${formatDate(row.created_at)}`}
                    secondary
                    disabled={reverse.isPending || redeem.isPending}
                    onPress={() => { setReversing(row); setReversalReason(''); setNotice(null); }}
                  />
                ) : null}
              </View>
            </View>
          );
        })}
        {redemptions.length > limit ? <FinanceAction label="Show more redemptions" secondary onPress={() => setLimit(limit + WALLET_PAGE_SIZE)} /> : null}
      </View>

      {review ? (
        <FinanceReview
          title="Confirm coin redemption"
          note={`Use ${formatCount(review.points)} coins from ${patient.full_name} (${patient.phone_e164}) on this bill.`}
          confirmLabel="Use coins"
          busy={redeem.isPending}
          onCancel={() => setReview(null)}
          onConfirm={() => { void confirmRedemption(review); }}
        >
          <ReviewLine label="Bill amount" value={money(review.billPaise)} />
          <ReviewLine label="Coins used" value={`${formatCount(review.points)} (${money(coinValue(review.points, rules))} off)`} />
          <ReviewLine label="Patient pays" value={money(review.billPaise - coinValue(review.points, rules))} />
          {review.reference ? <ReviewLine label="Bill or receipt" value={review.reference} /> : null}
          <ReviewLine label="Wallet after" value={`${formatCount(balance - review.points)} coins`} />
        </FinanceReview>
      ) : null}
      {reversing && confirmReversal ? (
        <FinanceReview
          title="Confirm reversal"
          note={`Return ${formatCount(reversing.points)} coins to ${patient.full_name}’s wallet. The bill discount of ${money(reversing.credit_minor_units)} no longer applies.`}
          confirmLabel="Return coins"
          busy={reverse.isPending}
          onCancel={() => setConfirmReversal(false)}
          onConfirm={() => { void confirmReverse(reversing); }}
        >
          <ReviewLine label="Used on" value={`${formatDate(reversing.created_at)} · bill ${money(reversing.bill_minor_units)}`} />
          <ReviewLine label="Reason" value={reason} />
          <ReviewLine label="Wallet after" value={`${formatCount(balance + reversing.points)} coins`} />
        </FinanceReview>
      ) : null}
    </AdminPanel>
  );
}

function ReviewLine({ label, value }: { label: string; value: string }) {
  const styles = createStyles(useAppColors());
  return (
    <View style={styles.reviewLine}>
      <Text style={styles.caption}>{label}</Text>
      <Text style={[styles.rowTitle, styles.reviewValue]}>{value}</Text>
    </View>
  );
}

export function AdminCommissions({ active }: { active: boolean }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const queue = usePendingCommissions(active);
  const approveOne = useApproveCommission();
  const approveBatch = useApproveCommissionBatch();
  const approvalInProgress = useRef(false);
  const [approval, setApproval] = useState<Approval | null>(null);
  // The commissions on screen when the admin opened the batch review. Only these are approved.
  const [batchReview, setBatchReview] = useState<PendingCommission[] | null>(null);
  const [reviewItem, setReviewItem] = useState<PendingCommission | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const items = queue.data ?? [];
  const currentReview = reviewItem ? items.find((item) => item.commission_id === reviewItem.commission_id) : undefined;
  const displayedReview = currentReview ?? reviewItem;
  const reviewChanged = currentReview && reviewItem && (
    currentReview.amount_minor_units !== reviewItem.amount_minor_units || currentReview.tier_percent !== reviewItem.tier_percent
  );
  const showingLimitedQueue = items.length >= 100;
  const totalsOf = (list: PendingCommission[]) => {
    const byCurrency = new Map<string, number>();
    for (const item of list) {
      byCurrency.set(item.currency, (byCurrency.get(item.currency) ?? 0) + item.amount_minor_units);
    }
    return byCurrency;
  };
  const totals = totalsOf(items);
  const batchTotals = totalsOf(batchReview ?? []);

  async function runApproval(request: Approval) {
    if (approvalInProgress.current) return;
    approvalInProgress.current = true;
    setApproval(request);
    setNotice(null);
    try {
      if (request.type === 'batch') {
        const result = await approveBatch.mutateAsync(request.items);
        const { approved_count: approvedCount, failed_count: failed } = result;
        const approved = `Approved ${formatCount(approvedCount)} ${approvedCount === 1 ? 'commission' : 'commissions'}.`;
        setNotice({
          tone: failed ? 'error' : 'success',
          message: failed
            ? `${approved} ${formatCount(failed)} changed or were already handled, so they were left alone. Review the queue again.`
            : approved,
        });
      } else {
        await approveOne.mutateAsync({
          commissionId: request.item.commission_id,
          expectedAmountMinorUnits: request.item.amount_minor_units,
        });
        const amount = formatMoney(request.item.amount_minor_units, request.item.currency);
        setNotice({ tone: 'success', message: `Approved ${amount} for ${request.item.agent_name}. The commission is awaiting payout.` });
      }
    } catch (error) {
      setNotice({ tone: 'error', message: getErrorMessage(error, 'Could not approve commissions. Try again.') });
      void queue.refetch({ cancelRefetch: false });
    } finally {
      setBatchReview(null);
      setReviewItem(null);
      setApproval(null);
      approvalInProgress.current = false;
    }
  }

  return (
    <View style={styles.stack}>
      {notice ? <InlineNotice tone={notice.tone}>{notice.message}</InlineNotice> : null}
      <AdminPanel title="Pending queue" description="Commission is calculated from the verified payment and the referring agent’s rate.">
        {queue.isLoading ? (
          <AdminState title="Loading commissions…" loading />
        ) : queue.isError && !queue.data ? (
          <AdminQueryError title="Commission queue unavailable" error={queue.error} onRetry={() => void queue.refetch()} />
        ) : items.length === 0 ? (
          queue.isError ? null : <AdminState title="Queue is clear" detail="When the clinic records a referred patient’s treatment payment, the agent’s commission appears here." />
        ) : (
          <>
            <View style={styles.queueSummary}>
              <View style={styles.queueMetric}>
                <Text style={styles.caption}>{showingLimitedQueue ? 'Pending commissions shown' : 'Awaiting approval'}</Text>
                <Text style={styles.queueValue}>{formatCount(items.length)}</Text>
              </View>
              {[...totals].map(([currency, amount]) => (
                <View key={currency} style={styles.queueMetric}>
                  <Text style={styles.caption}>{showingLimitedQueue ? 'Displayed value' : 'Pending value'} · {currency}</Text>
                  <Text style={styles.queueValue}>{formatMoney(amount, currency)}</Text>
                </View>
              ))}
              <View style={styles.queueAction}>
                <FinanceAction label="Review batch approval" onPress={() => setBatchReview(items)} disabled={approval !== null || queue.isError} />
              </View>
            </View>

            <View>
              {items.map((item) => (
                <View key={item.commission_id} style={styles.commissionRow}>
                  <View style={styles.treatment}>
                    <Text style={styles.rowTitle}>{item.treatment_name || 'Patient treatment'}</Text>
                    <Text style={styles.caption}>{item.patient_name} · {item.patient_phone_e164}</Text>
                    <Text style={styles.caption}>{item.branch_name ? `${item.branch_name} · ` : ''}{formatDate(item.collected_at ?? item.created_at)}</Text>
                    {item.treatment_amount_minor_units != null ? (
                      <Text style={styles.caption}>Treatment paid {formatMoney(item.treatment_amount_minor_units, item.currency)}</Text>
                    ) : null}
                  </View>
                  <View style={styles.agent}>
                    <Text style={styles.rowTitle}>{item.agent_name}</Text>
                    <Text style={styles.caption}>Referring agent · {item.agent_code}</Text>
                  </View>
                  <View style={styles.amount}>
                    <Text style={styles.balanceValue}>{formatMoney(item.amount_minor_units, item.currency)}</Text>
                    <Text style={styles.caption}>{item.tier_percent}% commission · {item.tier_name}</Text>
                  </View>
                  <FinanceAction
                    label="Review"
                    accessibilityLabel={`Review ${formatMoney(item.amount_minor_units, item.currency)} commission for ${item.agent_name}`}
                    secondary
                    disabled={approval !== null || queue.isError}
                    onPress={() => setReviewItem(item)}
                  />
                </View>
              ))}
            </View>
          </>
        )}
        {queue.isError && queue.data ? <AdminQueryError title="Could not refresh commissions" error={queue.error} onRetry={() => void queue.refetch()} /> : null}
      </AdminPanel>
      {active && displayedReview ? (
        <FinanceReview
          title="Approve this commission?"
          note="Approval moves the commission to the agent’s approved balance, where it awaits payout."
          confirmLabel="Approve commission"
          disabled={queue.isError || !currentReview || Boolean(reviewChanged)}
          busy={approval?.type === 'single'}
          onCancel={() => setReviewItem(null)}
          onConfirm={() => { if (currentReview && !reviewChanged) void runApproval({ type: 'single', item: currentReview }); }}
        >
          <Text style={styles.rowTitle}>{displayedReview.agent_name} · {displayedReview.agent_code}</Text>
          <Text style={styles.caption}>{displayedReview.patient_name} · {displayedReview.treatment_name}</Text>
          {displayedReview.treatment_amount_minor_units != null ? (
            <Text style={styles.caption}>{formatMoney(displayedReview.treatment_amount_minor_units, displayedReview.currency)} paid · {displayedReview.tier_percent}% commission</Text>
          ) : null}
          <Text style={styles.balanceValue}>{formatMoney(displayedReview.amount_minor_units, displayedReview.currency)}</Text>
          {reviewChanged ? <Text accessibilityLiveRegion="polite" style={styles.caption}>Commission updated. Close this dialog and select Review to confirm the new amount.</Text> : null}
          {!currentReview && !approval ? <Text style={styles.caption}>This commission is no longer in the pending list.</Text> : null}
        </FinanceReview>
      ) : null}
      {active && batchReview ? (
        <FinanceReview
          title={batchReview.length === 1 ? 'Approve 1 commission?' : `Approve these ${formatCount(batchReview.length)} commissions?`}
          note="Only the commissions you reviewed are approved, at the amounts shown. Any that changed or were handled elsewhere in the meantime are left alone. Approved commissions move to the agents’ balances and await payout."
          confirmLabel={`Approve ${formatCount(batchReview.length)}`}
          disabled={queue.isError || batchReview.length === 0}
          busy={approval?.type === 'batch'}
          onCancel={() => setBatchReview(null)}
          onConfirm={() => { void runApproval({ type: 'batch', items: batchReview }); }}
        >
          <Text style={styles.rowTitle}>{showingLimitedQueue ? `The first ${formatCount(batchReview.length)} pending commissions; the rest stay queued for the next review` : `${formatCount(batchReview.length)} currently pending`}</Text>
          {[...batchTotals].map(([currency, amount]) => (
            <Text key={currency} style={styles.balanceValue}>{formatMoney(amount, currency)}</Text>
          ))}
        </FinanceReview>
      ) : null}
    </View>
  );
}

function FinanceAction({ label, accessibilityLabel, onPress, busy = false, disabled = false, secondary = false }: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  secondary?: boolean;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [styles.action, secondary && styles.secondaryAction, disabled && !busy && styles.disabled, pressed && styles.pressed]}
    >
      <Text style={[styles.actionText, secondary && styles.secondaryActionText, busy && styles.busyLabel]}>{label}</Text>
      {busy ? <ActivityIndicator style={styles.actionSpinner} size="small" color={secondary ? colors.tealDark : colors.onTeal} /> : null}
    </Pressable>
  );
}

function FinanceReview({ title, note, confirmLabel, busy, disabled, onCancel, onConfirm, children }: PropsWithChildren<{
  title: string;
  note: string;
  confirmLabel: string;
  busy: boolean;
  disabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}>) {
  const styles = createStyles(useAppColors());
  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => { if (!busy) onCancel(); }}>
      <View style={styles.backdrop}>
        <View style={styles.review} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={styles.reviewTitle}>{title}</Text>
          <Text style={styles.caption}>{note}</Text>
          <View style={styles.reviewDetails}>{children}</View>
          <View style={styles.reviewActions}>
            <FinanceAction label="Cancel" secondary disabled={busy} onPress={onCancel} />
            <FinanceAction label={confirmLabel} busy={busy} disabled={disabled} onPress={onConfirm} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    stack: { gap: Space.lg },
    split: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: Space.lg },
    searchPanel: { flexBasis: 330, flexGrow: 1, flexShrink: 1, minWidth: 0 },
    walletColumn: { flexBasis: 430, flexGrow: 2, flexShrink: 1, minWidth: 0, gap: Space.lg },
    results: { gap: Space.sm },
    listHeading: { color: colors.ink, fontWeight: '700', fontSize: 13, marginBottom: Space.xs },
    patientRow: { flexDirection: 'row', alignItems: 'center', gap: Space.md, padding: Space.md, borderWidth: 1, borderColor: colors.line, borderRadius: 6 },
    patientRowSelected: { backgroundColor: colors.softTeal, borderColor: colors.teal },
    patientAvatar: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.softTeal },
    patientInitial: { color: colors.tealDark, fontSize: 14, fontWeight: '600' },
    rowCopy: { flex: 1, gap: Space.xs },
    rowTitle: { color: colors.ink, fontWeight: '700', fontSize: 14, lineHeight: 20 },
    caption: { color: colors.inkMuted, fontSize: 12, lineHeight: 18 },
    partnerTag: { color: colors.tealDark, fontSize: 12, lineHeight: 18, fontWeight: '700' },
    validation: { color: colors.red, fontSize: 12, lineHeight: 18, marginTop: -Space.sm },
    balance: { alignItems: 'flex-end', gap: 2 },
    balanceValue: { color: colors.ink, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
    metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
    metric: { flexBasis: 132, flexGrow: 1, gap: Space.xs, padding: Space.md, borderRadius: 6, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.subtle },
    metricValue: { color: colors.ink, fontSize: 19, fontWeight: '600', fontVariant: ['tabular-nums'] },
    paymentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.md, paddingVertical: Space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    verifiedStatus: { color: colors.green, fontSize: 12, fontWeight: '700' },
    refundedStatus: { color: colors.inkMuted, fontSize: 12, fontWeight: '700' },
    queueSummary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space.lg, padding: Space.lg, borderRadius: 6, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.subtle },
    queueMetric: { gap: Space.xs, minWidth: 116 },
    queueValue: { color: colors.ink, fontSize: 24, fontWeight: '600', fontVariant: ['tabular-nums'] },
    queueAction: { flexGrow: 1, alignItems: 'flex-end' },
    commissionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space.md, paddingVertical: Space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    treatment: { gap: 3, flexGrow: 2, flexShrink: 1, flexBasis: 220 },
    agent: { flexGrow: 1, flexShrink: 1, flexBasis: 170, gap: 3 },
    amount: { flexGrow: 1, flexShrink: 1, flexBasis: 110, gap: 3 },
    action: { minHeight: 42, minWidth: 88, paddingVertical: Space.sm, paddingHorizontal: Space.md, borderWidth: 1, borderColor: colors.teal, borderRadius: 6, backgroundColor: colors.teal, alignItems: 'center', justifyContent: 'center' },
    actionText: { color: colors.onTeal, fontSize: 13, fontWeight: '600' },
    busyLabel: { opacity: 0 },
    actionSpinner: { position: 'absolute' },
    secondaryAction: { backgroundColor: colors.surface, borderColor: colors.line },
    secondaryActionText: { color: colors.tealDark },
    disabled: { opacity: 0.55 },
    pressed: { opacity: 0.72 },
    backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Space.lg, backgroundColor: colors.scrim },
    review: { width: '100%', maxWidth: 450, padding: Space.xxl, gap: Space.md, borderRadius: 8, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    reviewTitle: { color: colors.ink, fontSize: 19, lineHeight: 25, fontWeight: '700' },
    reviewDetails: { gap: Space.xs, padding: Space.md, backgroundColor: colors.subtle, borderRadius: 6, borderWidth: 1, borderColor: colors.line },
    reviewActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: Space.sm },
    reviewLine: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: Space.md },
    reviewValue: { flexShrink: 1, textAlign: 'right' },
    usable: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space.sm },
    usableText: { flexGrow: 1, flexShrink: 1, flexBasis: 180 },
    redemptionHistory: { gap: Space.xs, paddingTop: Space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    reversalBox: { gap: Space.sm, paddingTop: Space.sm },
  });
}
