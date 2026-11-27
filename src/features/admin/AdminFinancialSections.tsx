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
import { AdminPanel, AdminQueryError, AdminState } from './AdminUI';
import {
  useAdminPatientSearch,
  useApproveAllCommissions,
  useApproveCommission,
  useGrantPatientPoints,
  usePendingCommissions,
} from './hooks';
import type { AdminPatient, PendingCommission } from './types';

type Notice = { tone: 'success' | 'error'; message: string };
type PointsCredit = { patient: AdminPatient; points: number; reason: string };
type Approval = { type: 'batch' } | { type: 'single'; item: PendingCommission };

function formatCount(value: number) {
  return value.toLocaleString('en-IN');
}

export function AdminWallets() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [search, setSearch] = useState('');
  const [patientId, setPatientId] = useState<string | null>(null);
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [credit, setCredit] = useState<PointsCredit | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const creditInProgress = useRef(false);
  const searchQuery = useAdminPatientSearch(search.trim());
  const grantMutation = useGrantPatientPoints();
  const matches = searchQuery.data ?? [];
  const patient = matches.find((item) => item.patient_id === patientId);
  const pointsValue = Number(points);
  const auditReason = reason.trim();
  const validPoints = /^\d+$/.test(points) && pointsValue >= 1 && pointsValue <= 1_000_000;
  const canCredit = patient !== undefined && validPoints && auditReason.length >= 3;

  function selectPatient(nextId: string | null) {
    if (nextId === patientId) return;
    setPatientId(nextId);
    setPoints('');
    setReason('');
    setNotice(null);
  }

  async function confirmCredit(request: PointsCredit) {
    if (creditInProgress.current) return;
    creditInProgress.current = true;
    setNotice(null);
    try {
      await grantMutation.mutateAsync({
        patientId: request.patient.patient_id,
        points: request.points,
        reason: request.reason,
      });
      setCredit(null);
      setPoints('');
      setReason('');
      setNotice({ tone: 'success', message: `Credited ${formatCount(request.points)} points to ${request.patient.full_name}.` });
    } catch (error) {
      setCredit(null);
      setNotice({ tone: 'error', message: getErrorMessage(error, 'Could not credit points. Try again.') });
    } finally {
      creditInProgress.current = false;
    }
  }

  return (
    <View style={styles.stack}>
      {notice ? <InlineNotice tone={notice.tone}>{notice.message}</InlineNotice> : null}
      <View style={styles.split}>
        <AdminPanel title="Find a patient" style={styles.searchPanel}>
          <FormField
            label="Name or mobile number"
            placeholder="Search active patients"
            value={search}
            onChangeText={(value) => {
              setSearch(value);
              if (search.trim() !== value.trim()) selectPatient(null);
            }}
            maxLength={100}
            compact
          />
          {search.trim().length < 2 ? (
            <AdminState title="Search patient wallets" detail="Enter at least two letters or digits to look up a wallet." />
          ) : searchQuery.isLoading ? (
            <AdminState title="Finding patients…" loading />
          ) : searchQuery.isError ? (
            <AdminQueryError title="Patient search unavailable" error={searchQuery.error} onRetry={() => void searchQuery.refetch()} />
          ) : matches.length === 0 ? (
            <AdminState title="No patients found" detail="Check the spelling or search by mobile number." />
          ) : (
            <View style={styles.results}>
              <Text style={styles.caption}>{matches.length} {matches.length === 1 ? 'match' : 'matches'}</Text>
              {matches.map((match) => {
                const selected = match.patient_id === patientId;
                return (
                  <Pressable
                    key={match.patient_id}
                    accessibilityRole="button"
                    accessibilityLabel={`Select ${match.full_name}, ${match.phone_e164}, ${formatCount(match.total_points)} points`}
                    accessibilityState={{ selected }}
                    onPress={() => selectPatient(match.patient_id)}
                    style={({ pressed }) => [styles.patientRow, selected && styles.patientRowSelected, pressed && styles.pressed]}
                  >
                    <View style={styles.patientAvatar} aria-hidden>
                      <Text style={styles.patientInitial}>{match.full_name.trim().slice(0, 1).toUpperCase() || 'P'}</Text>
                    </View>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{match.full_name}</Text>
                      <Text style={styles.caption}>{match.phone_e164}</Text>
                    </View>
                    <View style={styles.balance}>
                      <Text style={styles.balanceValue}>{formatCount(match.total_points)}</Text>
                      <Text style={styles.caption}>points</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </AdminPanel>

        <AdminPanel title="Credit points" style={styles.creditPanel}>
          {patient ? (
            <>
              <View style={styles.selectedPatient}>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>{patient.full_name}</Text>
                  <Text style={styles.caption}>{patient.phone_e164}</Text>
                </View>
                <View style={styles.balance}>
                  <Text style={styles.balanceValue}>{formatCount(patient.total_points)}</Text>
                  <Text style={styles.caption}>current points</Text>
                </View>
              </View>
              <FormField
                label="Points to credit"
                value={points}
                onChangeText={setPoints}
                placeholder="1–1,000,000"
                keyboardType="number-pad"
                editable={!grantMutation.isPending}
                compact
              />
              {points && !validPoints ? <Text style={styles.validation}>Enter a whole number from 1 to 1,000,000.</Text> : null}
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
                  if (patient && canCredit) setCredit({ patient, points: pointsValue, reason: auditReason });
                }}
              />
            </>
          ) : (
            <AdminState title="Select a patient" detail="Choose a search result to view the balance and credit points." />
          )}
        </AdminPanel>
      </View>
      {credit ? (
        <FinanceReview
          title="Confirm points credit"
          note={`Add ${formatCount(credit.points)} points to ${credit.patient.full_name} (${credit.patient.phone_e164}).`}
          confirmLabel="Credit points"
          busy={grantMutation.isPending}
          onCancel={() => setCredit(null)}
          onConfirm={() => { void confirmCredit(credit); }}
        >
          <Text style={styles.caption}>Audit reason</Text>
          <Text style={styles.rowTitle}>{credit.reason}</Text>
        </FinanceReview>
      ) : null}
    </View>
  );
}

export function AdminCommissions() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const queue = usePendingCommissions();
  const approveOne = useApproveCommission();
  const approveAll = useApproveAllCommissions();
  const approvalInProgress = useRef(false);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [reviewBatch, setReviewBatch] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const items = queue.data ?? [];
  const showingLimitedQueue = items.length >= 100;
  const totals = new Map<string, number>();
  for (const item of items) {
    totals.set(item.currency, (totals.get(item.currency) ?? 0) + item.amount_minor_units);
  }

  async function runApproval(request: Approval) {
    if (approvalInProgress.current) return;
    approvalInProgress.current = true;
    setApproval(request);
    setNotice(null);
    try {
      if (request.type === 'batch') {
        const result = await approveAll.mutateAsync();
        const { approved_count: approvedCount, failed_count: failed } = result;
        const approved = `Approved ${formatCount(approvedCount)} ${approvedCount === 1 ? 'commission' : 'commissions'}.`;
        setNotice({
          tone: failed ? 'error' : 'success',
          message: failed ? `${approved} ${formatCount(failed)} could not be approved.` : approved,
        });
      } else {
        await approveOne.mutateAsync(request.item.commission_id);
        setNotice({ tone: 'success', message: `Approved commission for ${request.item.agent_name}.` });
      }
      await queue.refetch({ cancelRefetch: false });
    } catch (error) {
      setNotice({ tone: 'error', message: getErrorMessage(error, 'Could not approve commissions. Try again.') });
    } finally {
      setReviewBatch(false);
      setApproval(null);
      approvalInProgress.current = false;
    }
  }

  return (
    <View style={styles.stack}>
      {notice ? <InlineNotice tone={notice.tone}>{notice.message}</InlineNotice> : null}
      <AdminPanel title="Pending queue" description="Commissions from verified referral payments">
        {queue.isLoading ? (
          <AdminState title="Loading commissions…" loading />
        ) : queue.isError ? (
          <AdminQueryError title="Commission queue unavailable" error={queue.error} onRetry={() => void queue.refetch()} />
        ) : items.length === 0 ? (
          <AdminState title="Queue is clear" detail="New commissions appear after referred patient payments are verified." />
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
                <FinanceAction label="Review batch approval" onPress={() => setReviewBatch(true)} disabled={approval !== null} />
              </View>
            </View>

            <View>
              {items.map((item) => (
                <View key={item.commission_id} style={styles.commissionRow}>
                  <View style={styles.treatment}>
                    <Text style={styles.rowTitle}>{item.treatment_name || 'Patient treatment'}</Text>
                    <Text style={styles.caption}>{item.patient_name} · {item.patient_phone_e164}</Text>
                    <Text style={styles.caption}>{formatDate(item.created_at)}</Text>
                  </View>
                  <View style={styles.agent}>
                    <Text style={styles.rowTitle}>{item.agent_name}</Text>
                    <Text style={styles.caption}>{item.agent_code} · {item.agent_phone_e164}</Text>
                  </View>
                  <View style={styles.amount}>
                    <Text style={styles.balanceValue}>{formatMoney(item.amount_minor_units, item.currency)}</Text>
                    <Text style={styles.caption}>{item.tier_percent}% · {item.tier_name}</Text>
                  </View>
                  <FinanceAction
                    label="Approve"
                    accessibilityLabel={`Approve ${formatMoney(item.amount_minor_units, item.currency)} commission for ${item.agent_name}`}
                    secondary
                    disabled={approval !== null}
                    busy={approval?.type === 'single' && approval.item.commission_id === item.commission_id}
                    onPress={() => { void runApproval({ type: 'single', item }); }}
                  />
                </View>
              ))}
            </View>
          </>
        )}
      </AdminPanel>
      {reviewBatch ? (
        <FinanceReview
          title="Approve all pending commissions?"
          note="This applies to every commission pending when the approval is processed."
          confirmLabel="Approve all"
          disabled={queue.isError || items.length === 0}
          busy={approval?.type === 'batch'}
          onCancel={() => setReviewBatch(false)}
          onConfirm={() => { void runApproval({ type: 'batch' }); }}
        >
          <Text style={styles.rowTitle}>{showingLimitedQueue ? `Showing the first ${formatCount(items.length)} pending commissions` : `${formatCount(items.length)} currently pending`}</Text>
          {[...totals].map(([currency, amount]) => (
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
    searchPanel: { flexBasis: 420, flexGrow: 2, flexShrink: 1, minWidth: 0 },
    creditPanel: { flexBasis: 310, flexGrow: 1, flexShrink: 1, minWidth: 0 },
    results: { gap: Space.sm },
    patientRow: { flexDirection: 'row', alignItems: 'center', gap: Space.md, padding: Space.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12 },
    patientRowSelected: { backgroundColor: colors.softTeal, borderColor: colors.teal },
    patientAvatar: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.softTeal },
    patientInitial: { color: colors.tealDark, fontSize: 14, fontWeight: '800' },
    rowCopy: { flex: 1, gap: Space.xs },
    rowTitle: { color: colors.ink, fontWeight: '700', fontSize: 14, lineHeight: 20 },
    caption: { color: colors.inkMuted, fontSize: 12, lineHeight: 18 },
    validation: { color: colors.red, fontSize: 12, lineHeight: 18, marginTop: -Space.sm },
    balance: { alignItems: 'flex-end', gap: 2 },
    balanceValue: { color: colors.ink, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
    selectedPatient: { flexDirection: 'row', alignItems: 'center', gap: Space.sm, padding: Space.md, borderRadius: 12, backgroundColor: colors.canvas },
    queueSummary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space.lg, padding: Space.lg, borderRadius: 12, backgroundColor: colors.canvas },
    queueMetric: { gap: Space.xs, minWidth: 116 },
    queueValue: { color: colors.ink, fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
    queueAction: { flexGrow: 1, alignItems: 'flex-end' },
    commissionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space.md, paddingVertical: Space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    treatment: { gap: 3, flexGrow: 2, flexShrink: 1, flexBasis: 220 },
    agent: { flexGrow: 1, flexShrink: 1, flexBasis: 170, gap: 3 },
    amount: { flexGrow: 1, flexShrink: 1, flexBasis: 110, gap: 3 },
    action: { minHeight: 42, minWidth: 88, paddingVertical: Space.sm, paddingHorizontal: Space.md, borderWidth: 1, borderColor: colors.tealDark, borderRadius: 9, backgroundColor: colors.tealDark, alignItems: 'center', justifyContent: 'center' },
    actionText: { color: colors.onTeal, fontSize: 13, fontWeight: '800' },
    busyLabel: { opacity: 0 },
    actionSpinner: { position: 'absolute' },
    secondaryAction: { backgroundColor: colors.softTeal, borderColor: colors.line },
    secondaryActionText: { color: colors.tealDark },
    disabled: { opacity: 0.55 },
    pressed: { opacity: 0.72 },
    backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Space.lg, backgroundColor: 'rgba(7, 15, 30, 0.58)' },
    review: { width: '100%', maxWidth: 450, padding: Space.xxl, gap: Space.md, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    reviewTitle: { color: colors.ink, fontSize: 19, lineHeight: 25, fontWeight: '800' },
    reviewDetails: { gap: Space.xs, padding: Space.md, backgroundColor: colors.canvas, borderRadius: 10 },
    reviewActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: Space.sm },
  });
}
