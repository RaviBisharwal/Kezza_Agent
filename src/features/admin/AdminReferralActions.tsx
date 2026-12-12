import { useRef, useState, type PropsWithChildren } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useReferralBranches } from '@/features/referrals/hooks';
import type { ReferralBranch } from '@/features/referrals/types';
import { getErrorMessage } from '@/lib/errors';
import { formatMoney } from '@/lib/format';
import { AdminAction, AdminPanel, AdminQueryError, AdminState } from './AdminUI';
import { useAssignReferralBranch, useCreateAdminBranch, useRecordReferralTreatment } from './hooks';
import type { AdminReferral, ReferralTreatmentReceipt } from './types';

const MAX_COST_PAISE = 2_147_483_647;
const branchCodePattern = /^[A-Z0-9][A-Z0-9_-]{0,29}$/;

export function treatmentAmount(value: string) {
  const normalized = value.trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [rupees, paise = ''] = normalized.split('.');
  const total = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  return total > 0 && total <= MAX_COST_PAISE ? total : null;
}

export function referralTreatmentSummary(treatment: ReferralTreatmentReceipt) {
  const coins = treatment.patient_coins.toLocaleString('en-IN');
  if (treatment.credit_status === 'pending_signup') return `${coins} coins pending patient signup`;
  if (treatment.credit_status === 'refunded') return 'Refunded';
  if (treatment.credit_status === 'none') return 'Payment verified';
  return `${coins} coins credited`;
}

export function AdminDialog({ title, description, busy, onClose, children }: PropsWithChildren<{
  title: string;
  description?: string;
  busy: boolean;
  onClose: () => void;
}>) {
  const styles = createStyles(useAppColors());
  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.dialogScroll} contentContainerStyle={styles.dialogContent}>
          <View role="dialog" aria-modal accessibilityViewIsModal accessibilityLabel={title} style={styles.dialog}>
            <AdminPanel title={title} description={description}>{children}</AdminPanel>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function AdminTreatmentDialog({ referral, onClose }: { referral: AdminReferral; onClose: () => void }) {
  const styles = createStyles(useAppColors());
  const [amount, setAmount] = useState('');
  const submitting = useRef(false);
  const mutation = useRecordReferralTreatment();
  const amountPaise = treatmentAmount(amount);
  const receipt = referral.treatment ?? mutation.data;

  async function record() {
    if (submitting.current || amountPaise === null || receipt) return;
    submitting.current = true;
    try {
      await mutation.mutateAsync({ referralId: referral.referral_id, amountRupees: (amountPaise / 100).toFixed(2) });
    } catch {
      // Keep the inputs for a retry. The referral ID identifies the same request across sessions.
    } finally {
      submitting.current = false;
    }
  }

  return (
    <AdminDialog
      title={receipt ? 'Treatment payment recorded' : 'Record treatment payment'}
      description={`${referral.patient_name} · ${referral.patient_phone_e164}`}
      busy={mutation.isPending}
      onClose={onClose}
    >
      {referral.service_interest ? <Text style={styles.caption}>{referral.service_interest}</Text> : null}
      {receipt ? (
        <>
          <View style={styles.summary}>
            <Text style={styles.summaryAmount}>{formatMoney(receipt.amount_minor_units, 'INR')}</Text>
            <Text style={styles.caption}>{referralTreatmentSummary(receipt)}</Text>
          </View>
          <AdminAction label="Done" onPress={onClose} primary />
        </>
      ) : (
        <>
          {referral.self_referral ? (
            <InlineNotice>This is {referral.agent_code}’s own number. The treatment goes to their patient wallet, and no commission is paid.</InlineNotice>
          ) : referral.patient_is_partner ? (
            <InlineNotice>This number also belongs to a referral partner. The treatment goes to their patient wallet, and {referral.agent_code} earns the commission as usual.</InlineNotice>
          ) : null}
          <FormField label="Amount collected (₹)" placeholder="40000.00" value={amount} onChangeText={setAmount} maxLength={11} editable={!mutation.isPending} compact />
          {amount && amountPaise === null ? <Text style={styles.error}>Enter a positive payment in rupees with up to two decimals.</Text> : null}
          <Text style={styles.caption}>
            Use this for a clinic payment that hasn’t already been recorded.
            {referral.self_referral ? '' : ' The referring agent earns treatment points and commission after admin approval.'}
          </Text>
          {mutation.isError ? <InlineNotice tone="error">{getErrorMessage(mutation.error, 'Could not confirm the treatment. Try again to check this request.')}</InlineNotice> : null}
          <View style={styles.actions}>
            <AdminAction label="Cancel" onPress={onClose} disabled={mutation.isPending} />
            <AdminAction label={mutation.isPending ? 'Recording…' : 'Record payment'} onPress={() => void record()} disabled={mutation.isPending || amountPaise === null} primary />
          </View>
        </>
      )}
    </AdminDialog>
  );
}

export function AdminAddBranchDialog({ onClose, onCreated }: { onClose: () => void; onCreated?: (branch: ReferralBranch) => void }) {
  const mutation = useCreateAdminBranch();
  return (
    <AdminDialog title="Add a branch" description="Add a clinic location for referrals and branch reporting." busy={mutation.isPending} onClose={onClose}>
      <BranchCreationForm mutation={mutation} onCancel={onClose} onCreated={onCreated ?? onClose} />
    </AdminDialog>
  );
}

function BranchCreationForm({ mutation, onCancel, onCreated, returningToReferral = false }: {
  mutation: ReturnType<typeof useCreateAdminBranch>;
  onCancel: () => void;
  onCreated: (branch: ReferralBranch) => void;
  returningToReferral?: boolean;
}) {
  const styles = createStyles(useAppColors());
  const submitting = useRef(false);
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [code, setCode] = useState('');
  const normalizedCode = code.trim().toUpperCase();
  const validCode = branchCodePattern.test(normalizedCode);
  const valid = Boolean(name.trim() && city.trim() && validCode);

  async function save() {
    if (!valid || submitting.current) return;
    submitting.current = true;
    try {
      const branch = await mutation.mutateAsync({ name: name.trim(), city: city.trim(), code: normalizedCode });
      onCreated(branch);
    } catch {
      // The mutation provides validation or network details in the dialog.
    } finally {
      submitting.current = false;
    }
  }

  return (
    <>
      <FormField label="Branch name" value={name} onChangeText={setName} placeholder="Kezza clinic name" autoCapitalize="words" maxLength={120} editable={!mutation.isPending} compact />
      <View style={styles.fields}>
        <View style={styles.field}><FormField label="City" value={city} onChangeText={setCity} placeholder="Jaipur" autoCapitalize="words" maxLength={100} editable={!mutation.isPending} compact /></View>
        <View style={styles.field}><FormField label="Branch code" value={code} onChangeText={setCode} placeholder="JPR-01" autoCapitalize="characters" maxLength={30} editable={!mutation.isPending} compact /></View>
      </View>
      {code && !validCode ? (
        <Text style={styles.error}>Use letters, digits, hyphens or underscores. Start with a letter or digit.</Text>
      ) : <Text style={styles.caption}>Use a unique code, such as JPR-01.</Text>}
      {mutation.isError ? <InlineNotice tone="error">{getErrorMessage(mutation.error, 'Could not save the branch.')}</InlineNotice> : null}
      <View style={styles.actions}>
        <AdminAction label={returningToReferral ? 'Back to assignment' : 'Cancel'} onPress={onCancel} disabled={mutation.isPending} />
        <AdminAction label={mutation.isPending ? 'Saving…' : returningToReferral ? 'Save branch' : 'Add branch'} onPress={() => void save()} disabled={!valid || mutation.isPending} primary />
      </View>
    </>
  );
}

export function AdminReferralBranchDialog({ referral, onClose }: { referral: AdminReferral; onClose: () => void }) {
  const styles = createStyles(useAppColors());
  const options = useReferralBranches();
  const mutation = useAssignReferralBranch();
  const createBranch = useCreateAdminBranch();
  const submitting = useRef(false);
  const [branchId, setBranchId] = useState<string | null>(referral.branch_id ?? null);
  const [creating, setCreating] = useState(false);
  const [createdBranch, setCreatedBranch] = useState<ReferralBranch | null>(null);
  const branches = options.data ?? [];
  const active = branches.find((branch) => branch.branch_id === branchId);

  async function save() {
    if (!active || submitting.current) return;
    submitting.current = true;
    try {
      await mutation.mutateAsync({ referralId: referral.referral_id, branchId: active.branch_id });
      onClose();
    } catch {
      // Keep the chosen branch available while the administrator reviews the error.
    } finally {
      submitting.current = false;
    }
  }

  function openCreation() {
    createBranch.reset();
    setCreating(true);
  }

  function selectCreatedBranch(branch: ReferralBranch) {
    mutation.reset();
    setCreatedBranch(branch);
    setBranchId(branch.branch_id);
    setCreating(false);
  }

  const closeCreation = () => setCreating(false);
  return (
    <AdminDialog
      title={creating ? 'Add a branch' : 'Assign a branch'}
      description={creating ? 'Save the location, then confirm the referral assignment.' : referral.patient_name}
      busy={mutation.isPending || createBranch.isPending}
      onClose={creating ? closeCreation : onClose}
    >
      {creating ? (
        <BranchCreationForm mutation={createBranch} returningToReferral onCancel={closeCreation} onCreated={selectCreatedBranch} />
      ) : (
        <>
          {createdBranch ? <InlineNotice tone="success">{createdBranch.name} was added. Confirm the assignment below.</InlineNotice> : null}
          {branches.length ? (
            <View style={styles.branchList} role="radiogroup" accessibilityLabel="Clinic branch">
              {branches.map((branch) => {
                const selected = branch.branch_id === branchId;
                return (
                  <Pressable
                    key={branch.branch_id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected, disabled: mutation.isPending }}
                    disabled={mutation.isPending}
                    onPress={() => { setBranchId(branch.branch_id); mutation.reset(); }}
                    style={({ pressed }) => [styles.branchOption, selected && styles.branchOptionSelected, pressed && styles.pressed]}
                  >
                    <View style={styles.branchCopy}>
                      <Text style={styles.branchName}>{branch.name}</Text>
                      <Text style={styles.caption}>{branch.city} · {branch.code}</Text>
                    </View>
                    <View aria-hidden style={[styles.radioRing, selected && styles.radioRingSelected]}>
                      {selected ? <View style={styles.radioDot} /> : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ) : options.isLoading ? <AdminState title="Loading branches" loading /> : options.isError ? (
            <AdminQueryError title="Could not load branches" error={options.error} onRetry={() => void options.refetch()} />
          ) : <AdminState title="No active branches" detail="Add your first location to assign this referral." />}
          {mutation.isError ? <InlineNotice tone="error">{getErrorMessage(mutation.error, 'Could not assign the branch.')}</InlineNotice> : null}
          <View style={styles.actions}>
            <AdminAction label="Cancel" onPress={onClose} disabled={mutation.isPending} />
            <AdminAction label="Add branch" onPress={openCreation} disabled={mutation.isPending} primary={!branches.length} />
            {branches.length > 0 ? (
              <AdminAction label={mutation.isPending ? 'Saving…' : 'Assign branch'} onPress={() => void save()} disabled={!active || active.branch_id === referral.branch_id || mutation.isPending} primary />
            ) : null}
          </View>
        </>
      )}
    </AdminDialog>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.scrim },
    dialogScroll: { flex: 1 },
    dialogContent: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: Space.lg },
    dialog: { width: '100%', maxWidth: 530 },
    fields: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.md },
    field: { flexGrow: 1, flexBasis: 178, minWidth: 0 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: Space.sm },
    branchList: { gap: Space.sm },
    branchOption: { flexDirection: 'row', alignItems: 'center', gap: Space.md, padding: Space.md, borderRadius: 6, borderWidth: 1, borderColor: colors.line },
    branchOptionSelected: { backgroundColor: colors.softTeal, borderColor: colors.tealDark },
    pressed: { opacity: 0.72 },
    branchCopy: { flex: 1, gap: 2 },
    branchName: { color: colors.ink, fontSize: 14, fontWeight: '700' },
    radioRing: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.inkMuted, justifyContent: 'center', alignItems: 'center' },
    radioRingSelected: { borderColor: colors.tealDark },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.tealDark },
    caption: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
    error: { color: colors.red, fontSize: 13, lineHeight: 19 },
    summary: { borderRadius: 6, backgroundColor: colors.subtle, borderWidth: 1, borderColor: colors.line, padding: Space.md, gap: Space.xs },
    summaryAmount: { color: colors.ink, fontSize: 20, lineHeight: 25, fontWeight: '600', fontVariant: ['tabular-nums'] },
  });
}
