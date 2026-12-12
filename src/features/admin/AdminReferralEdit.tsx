import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { ReferralDateField } from '@/features/referrals/ReferralDateField';
import { useReferralBranches } from '@/features/referrals/hooks';
import { getErrorMessage } from '@/lib/errors';
import { formatMoney } from '@/lib/format';
import { AdminDialog, treatmentAmount } from './AdminReferralActions';
import { AdminAction, AdminQueryError } from './AdminUI';
import { useCorrectReferralPayment, useEditReferralRecord } from './hooks';
import type { AdminReferral, ReferralRecordChanges, ReferralTreatmentReceipt } from './types';

function editableFields(referral: AdminReferral): ReferralRecordChanges {
  return {
    patient_name: referral.patient_name, service_interest: referral.service_interest ?? null,
    visit_date: referral.visit_date ?? null, branch_id: referral.branch_id ?? null,
  };
}

function sameRecord(left: ReferralRecordChanges, right: ReferralRecordChanges) {
  return left.patient_name === right.patient_name && left.service_interest === right.service_interest
    && left.visit_date === right.visit_date && left.branch_id === right.branch_id;
}

function canCorrectPayment(payment: ReferralTreatmentReceipt) {
  return payment.status === 'verified' && payment.can_edit === true
    && payment.commission_status !== 'paid' && payment.commission_status !== 'reversed';
}

export function AdminReferralEditDialog({ referral, onClose, onSaved, onPaymentSaved }: {
  referral: AdminReferral; onClose: () => void; onSaved: () => void; onPaymentSaved: () => void;
}) {
  const styles = createStyles(useAppColors());
  const [original] = useState(() => editableFields(referral));
  const [patientName, setPatientName] = useState(original.patient_name);
  const [treatment, setTreatment] = useState(original.service_interest ?? '');
  const [visitDate, setVisitDate] = useState(original.visit_date ?? '');
  const [branchId, setBranchId] = useState(original.branch_id);
  const [choosingBranch, setChoosingBranch] = useState(false);
  const [paymentToCorrect, setPaymentToCorrect] = useState<ReferralTreatmentReceipt | null>(null);
  const submitting = useRef(false);
  const options = useReferralBranches();
  const mutation = useEditReferralRecord();
  const paymentMutation = useCorrectReferralPayment();
  const selectedBranch = options.data?.find((branch) => branch.branch_id === branchId);
  const branchName = selectedBranch?.name ?? (branchId && branchId === referral.branch_id ? referral.branch_name : null);
  const changes = {
    patient_name: patientName.trim(), service_interest: treatment.trim() || null,
    visit_date: visitDate || null, branch_id: branchId,
  };
  const stale = !sameRecord(original, editableFields(referral));
  const dirty = !sameRecord(original, changes);
  const canSave = !stale && dirty && changes.patient_name.length >= 2;
  const payment = referral.treatment;

  async function save() {
    if (!canSave || submitting.current) return;
    submitting.current = true;
    try {
      await mutation.mutateAsync({ referralId: referral.referral_id, changes });
      onSaved();
    } catch {
      // The dialog keeps the attempted values for correction or retry.
    } finally {
      submitting.current = false;
    }
  }

  if (paymentToCorrect) {
    const latestPayment = payment?.payment_id === paymentToCorrect.payment_id ? payment : null;
    const back = () => setPaymentToCorrect(null);
    return (
      <AdminDialog title="Correct recorded payment" description={referral.patient_name} busy={paymentMutation.isPending} onClose={back}>
        <PaymentCorrectionForm referral={referral} payment={latestPayment ?? { ...paymentToCorrect, can_edit: false }}
          mutation={paymentMutation} onClose={back} onSaved={onPaymentSaved} returnToRecord />
      </AdminDialog>
    );
  }

  return (
    <AdminDialog title="Edit referral record" description={`Mobile ${referral.patient_phone_e164} · ${referral.agent_name} (${referral.agent_code})`} busy={mutation.isPending} onClose={onClose}>
      <FormField label="Patient name" value={patientName} onChangeText={setPatientName} placeholder="Full patient name" autoCapitalize="words" maxLength={150} editable={!mutation.isPending} compact />
      <FormField label="Treatment required" value={treatment} onChangeText={setTreatment} placeholder="Treatment or service" maxLength={120} editable={!mutation.isPending} compact />
      <ReferralDateField title="Planned visit date" value={visitDate} onChange={setVisitDate} inline disabled={mutation.isPending} />
      {visitDate ? <AdminAction label="Clear visit date" onPress={() => setVisitDate('')} disabled={mutation.isPending} /> : null}
      <View style={styles.branch}>
        <View style={styles.branchTitle}>
          <View style={styles.branchCopy}>
            <Text style={styles.label}>Clinic branch</Text>
            <Text style={styles.caption}>{branchName ?? 'Unassigned'}</Text>
          </View>
          <AdminAction label={choosingBranch ? 'Close branches' : 'Choose branch'} onPress={() => setChoosingBranch((open) => !open)} disabled={mutation.isPending} />
        </View>
        {choosingBranch ? (
          <>
            {options.isLoading ? <Text style={styles.caption}>Loading branches…</Text> : null}
            {options.isError ? <AdminQueryError title="Could not load branches" error={options.error} onRetry={() => void options.refetch()} /> : null}
            <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={styles.branchOptions} contentContainerStyle={styles.branchList}>
              <AdminAction label="Unassigned" primary={branchId === null} onPress={() => { setBranchId(null); setChoosingBranch(false); }} disabled={mutation.isPending} />
              {options.data?.map((branch) => (
                <AdminAction key={branch.branch_id} label={branch.name.trim().toLowerCase() === branch.city.trim().toLowerCase()
                  ? `${branch.name} · ${branch.code}` : `${branch.name} · ${branch.city} · ${branch.code}`}
                  primary={branchId === branch.branch_id} onPress={() => { setBranchId(branch.branch_id); setChoosingBranch(false); }} disabled={mutation.isPending} />
              ))}
            </ScrollView>
          </>
        ) : null}
      </View>
      {payment ? (
        <View style={styles.branch}>
          <View style={styles.branchTitle}>
            <View style={styles.branchCopy}>
              <Text style={styles.label}>Recorded payment</Text>
              <Text style={styles.caption}>{formatMoney(payment.amount_minor_units, 'INR')} · {payment.status === 'verified' ? 'Verified' : 'Refunded'}</Text>
            </View>
            {canCorrectPayment(payment) ? (
              <AdminAction label="Correct payment" disabled={dirty || stale || mutation.isPending} onPress={() => {
                paymentMutation.reset();
                setPaymentToCorrect(payment);
              }} />
            ) : null}
          </View>
          {dirty && canCorrectPayment(payment) ? <Text style={styles.caption}>Save your referral changes before correcting the payment.</Text> : null}
          {payment.commission_status === 'paid' ? <Text style={styles.caption}>Commission has been paid. The recorded amount is locked.</Text> : null}
        </View>
      ) : null}
      {stale && !mutation.isPending ? <InlineNotice tone="error">This referral changed while you were editing. Close and reopen the record to review the latest details.</InlineNotice> : null}
      {mutation.isError ? <InlineNotice tone="error">{getErrorMessage(mutation.error, 'Could not save referral changes.')}</InlineNotice> : null}
      <View style={styles.actions}>
        <AdminAction label="Cancel" onPress={onClose} disabled={mutation.isPending} />
        <AdminAction label={mutation.isPending ? 'Saving…' : 'Save changes'} onPress={() => void save()} disabled={!canSave || mutation.isPending} primary />
      </View>
    </AdminDialog>
  );
}

export function AdminPaymentCorrectionDialog({ referral, payment, onClose, onSaved }: {
  referral: AdminReferral; payment: ReferralTreatmentReceipt; onClose: () => void; onSaved: () => void;
}) {
  const mutation = useCorrectReferralPayment();
  return (
    <AdminDialog title="Correct recorded payment" description={`${referral.patient_name} · ${referral.patient_phone_e164}`} busy={mutation.isPending} onClose={onClose}>
      <PaymentCorrectionForm referral={referral} payment={payment} mutation={mutation} onClose={onClose} onSaved={onSaved} />
    </AdminDialog>
  );
}

function PaymentCorrectionForm({ referral, payment, mutation, onClose, onSaved, returnToRecord = false }: {
  referral: AdminReferral; payment: ReferralTreatmentReceipt; mutation: ReturnType<typeof useCorrectReferralPayment>;
  onClose: () => void; onSaved: () => void; returnToRecord?: boolean;
}) {
  const styles = createStyles(useAppColors());
  const [originalAmount] = useState(payment.amount_minor_units);
  const [originalPaymentId] = useState(payment.payment_id);
  const [amount, setAmount] = useState((originalAmount / 100).toFixed(2));
  const [reason, setReason] = useState('');
  const submitting = useRef(false);
  const amountPaise = treatmentAmount(amount);
  const rate = payment.commission_rate_percent;
  const blocked = !canCorrectPayment(payment) || payment.payment_id !== originalPaymentId || payment.amount_minor_units !== originalAmount;
  const canSave = !blocked && amountPaise !== null && amountPaise !== originalAmount && reason.trim().length >= 3;

  async function save() {
    if (submitting.current || !canSave || amountPaise === null) return;
    submitting.current = true;
    try {
      await mutation.mutateAsync({ referralId: referral.referral_id, paymentId: payment.payment_id,
        amountRupees: (amountPaise / 100).toFixed(2), expectedAmountMinorUnits: originalAmount, reason: reason.trim() });
      onSaved();
    } catch {
      // The server verifies that the amount and approval state still match the review.
    } finally {
      submitting.current = false;
    }
  }

  return (
    <>
      <Text style={styles.caption}>Correct the amount collected. The commission will be recalculated at its recorded rate.</Text>
      {payment.commission_status === 'approved' ? (
        <InlineNotice>Saving this correction sends the approved commission back for admin review.</InlineNotice>
      ) : null}
      <View style={styles.branch}>
        <Text style={styles.label}>Recorded payment {formatMoney(payment.amount_minor_units, 'INR')}</Text>
        {payment.commission_amount_minor_units != null ? <Text style={styles.caption}>Current commission {formatMoney(payment.commission_amount_minor_units, 'INR')}{rate != null ? ` at ${rate}%` : ''}</Text> : null}
        {!blocked && amountPaise !== null && amountPaise !== originalAmount && rate != null ? (
          <Text style={styles.label}>Estimated commission {formatMoney(Math.round(amountPaise * rate / 100), 'INR')}</Text>
        ) : null}
      </View>
      {blocked ? <InlineNotice tone="error">This payment changed or is no longer eligible for correction. Close and review the latest record.</InlineNotice> : null}
      <FormField label="Correct amount collected (₹)" value={amount} onChangeText={setAmount} placeholder="40000.00" maxLength={11} editable={!blocked && !mutation.isPending} compact />
      {amount && amountPaise === null ? <Text style={styles.error}>Enter a positive amount with up to two decimal places.</Text> : null}
      <FormField label="Reason for correction" value={reason} onChangeText={setReason} placeholder="Explain the amount correction" maxLength={220} editable={!blocked && !mutation.isPending} compact multiline />
      {mutation.isError ? <InlineNotice tone="error">{getErrorMessage(mutation.error, 'Could not correct the payment.')}</InlineNotice> : null}
      <View style={styles.actions}>
        <AdminAction label={returnToRecord ? 'Back to record' : 'Cancel'} onPress={onClose} disabled={mutation.isPending} />
        <AdminAction label={mutation.isPending ? 'Saving…' : 'Save correction'} onPress={() => void save()} disabled={!canSave || mutation.isPending} primary />
      </View>
    </>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    branch: { padding: Space.md, gap: Space.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 6 },
    branchTitle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: Space.sm },
    branchCopy: { flex: 1, minWidth: 110, gap: Space.xs },
    branchOptions: { maxHeight: 165 },
    branchList: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
    actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: Space.sm },
    label: { color: colors.ink, fontSize: 13, fontWeight: '700' },
    caption: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
    error: { color: colors.red, fontSize: 13, lineHeight: 19 },
  });
}
