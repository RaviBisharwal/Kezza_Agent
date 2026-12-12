import { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextStyle } from 'react-native';
import { StatusBadge } from '@/components/StatusBadge';
import { InlineNotice } from '@/components/Button';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { formatReferralDate } from '@/features/referrals/dates';
import type { ReferralStatus } from '@/features/referrals/types';
import { formatMoney } from '@/lib/format';
import { AdminAddBranchDialog, AdminReferralBranchDialog, AdminTreatmentDialog, referralTreatmentSummary } from './AdminReferralActions';
import { AdminPaymentCorrectionDialog, AdminReferralEditDialog } from './AdminReferralEdit';
import { AdminAction, AdminPanel, AdminQueryError, AdminState } from './AdminUI';
import { useAdminReferrals, type useBranchFinancials } from './hooks';
import type { AdminReferral, BranchFinancial } from './types';

const PAGE_SIZE = 12;
const TABLE_MIN_WIDTH = 1330;
const addedDateFormat = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const referralStatuses: readonly string[] = ['registered', 'contacted', 'consultation_booked', 'converted', 'not_converted', 'rejected'] satisfies readonly ReferralStatus[];

type ReportingStyles = ReturnType<typeof createStyles>;
type ReferralDialog = 'treatment' | 'branch' | 'edit' | 'correct-payment';

export function AdminReferrals({ active }: { active: boolean }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const { width } = useWindowDimensions();
  const table = width >= TABLE_MIN_WIDTH;
  const query = useAdminReferrals(active);
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [page, setPage] = useState(0);
  const [dialog, setDialog] = useState<{ kind: ReferralDialog; referral: AdminReferral } | null>(null);
  const [notice, setNotice] = useState('');
  const selectedReferral = dialog && (query.data?.find((referral) => referral.referral_id === dialog.referral.referral_id) ?? dialog.referral);
  const term = search.trim().toLowerCase();

  const matches = useMemo(() => {
    const records = query.data ?? [];
    if (!term) return records;
    const phoneDigits = /^[+\d\s().-]+$/.test(term) ? term.replace(/\D/g, '') : '';
    return records.filter((record) => [
      record.patient_name, record.patient_phone_e164, record.agent_name,
      record.agent_code, record.branch_name, record.service_interest, record.visit_date,
    ].some((value) => value?.toLowerCase().includes(term)) || (phoneDigits && record.patient_phone_e164.replace(/\D/g, '').includes(phoneDigits)));
  }, [query.data, term]);

  const lastPage = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const firstRecord = currentPage * PAGE_SIZE;
  const records = matches.slice(firstRecord, firstRecord + PAGE_SIZE);

  function updateSearch(value: string) {
    setSearch(value);
    setPage(0);
  }

  function openDialog(kind: ReferralDialog, referral: AdminReferral) {
    setNotice('');
    setDialog({ kind, referral });
  }

  function saved(message: string) {
    setNotice(message);
    setDialog(null);
  }

  return (
    <AdminPanel title="Recent referrals" description="Find a referral by patient, agent, branch, treatment, or visit date.">
      <View style={styles.searchBar}>
        <TextInput
          accessibilityLabel="Search referrals"
          role="searchbox"
          value={search}
          onChangeText={updateSearch}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder="Search referrals"
          placeholderTextColor={colors.inkMuted}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          style={[styles.searchInput, searchFocused && styles.searchFocused]}
        />
        {search ? <AdminAction label="Clear search" onPress={() => updateSearch('')} /> : null}
      </View>
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      {query.isError && query.data ? <AdminQueryError title="Could not refresh referrals" error={query.error} onRetry={() => { void query.refetch(); }} /> : null}
      {query.isLoading ? <AdminState loading title="Loading referrals" /> : query.isError && !query.data ? (
        <AdminQueryError title="Could not load referrals" error={query.error} onRetry={() => { void query.refetch(); }} />
      ) : records.length === 0 ? (
        <AdminState title={term ? 'No matching referrals' : 'No referrals yet'} detail={term ? 'Try another patient, agent, branch, or treatment.' : 'New referrals will appear here as they are recorded.'} />
      ) : (
        <>
          <View role={table ? 'table' : undefined} accessibilityLabel={table ? 'Recent referrals' : undefined} style={styles.table}>
            {table ? (
              <View role="row" style={[styles.tableRow, styles.tableHeading]}>
                <Text role="columnheader" style={[styles.columnHeading, styles.patientCell]}>Patient</Text>
                <Text role="columnheader" style={[styles.columnHeading, styles.agentCell]}>Referring agent</Text>
                <Text role="columnheader" style={[styles.columnHeading, styles.branchCell]}>Treatment and branch</Text>
                <Text role="columnheader" style={[styles.columnHeading, styles.dateCell]}>Visit and date added</Text>
                <Text role="columnheader" style={[styles.columnHeading, styles.treatmentCell]}>Payment and actions</Text>
              </View>
            ) : null}
            {records.map((referral) => (
              <ReferralRow key={referral.referral_id} referral={referral} table={table} styles={styles} onAction={(kind) => openDialog(kind, referral)} />
            ))}
          </View>
          <View style={styles.pagination}>
            <Text style={styles.muted} accessibilityLiveRegion="polite">
              {firstRecord + 1}–{firstRecord + records.length} of {matches.length.toLocaleString()} referrals
            </Text>
            {lastPage > 0 ? (
              <View role="group" accessibilityLabel="Referral pagination" style={styles.paginationButtons}>
                <AdminAction label="Previous" disabled={currentPage === 0} onPress={() => setPage(currentPage - 1)} />
                <AdminAction label="Next" disabled={currentPage === lastPage} onPress={() => setPage(currentPage + 1)} />
              </View>
            ) : null}
          </View>
        </>
      )}
      {active && selectedReferral && dialog?.kind === 'treatment' ? <AdminTreatmentDialog referral={selectedReferral} onClose={() => setDialog(null)} /> : null}
      {active && selectedReferral && dialog?.kind === 'branch' ? <AdminReferralBranchDialog referral={selectedReferral} onClose={() => setDialog(null)} /> : null}
      {active && selectedReferral && dialog?.kind === 'edit' ? (
        <AdminReferralEditDialog
          referral={selectedReferral}
          onClose={() => setDialog(null)}
          onSaved={() => saved('Referral record updated.')}
          onPaymentSaved={() => saved('Payment corrected. The commission is pending admin review.')}
        />
      ) : null}
      {active && selectedReferral && dialog?.kind === 'correct-payment' && selectedReferral.treatment ? (
        <AdminPaymentCorrectionDialog referral={selectedReferral} payment={selectedReferral.treatment} onClose={() => setDialog(null)} onSaved={() => saved('Payment corrected. The commission is pending admin review.')} />
      ) : null}
    </AdminPanel>
  );
}

function ReferralRow({ referral, table, styles, onAction }: {
  referral: AdminReferral; table: boolean; styles: ReportingStyles; onAction: (kind: ReferralDialog) => void;
}) {
  const date = formatReferralDate(referral.referral_date, referral.created_at);
  const addedDate = new Date(referral.created_at);
  const added = Number.isNaN(addedDate.getTime()) ? date : addedDateFormat.format(addedDate);
  const visit = referral.visit_date ? formatReferralDate(referral.visit_date) : 'Not scheduled';
  const partnerFlag = referral.self_referral ? 'Partner’s own number · no commission'
    : referral.patient_is_partner ? 'Also a referral partner' : null;
  const flag = partnerFlag ? <Text style={styles.flag}>{partnerFlag}</Text> : null;
  const status = referralStatuses.includes(referral.status) ? (
    <StatusBadge status={referral.status as ReferralStatus} />
  ) : (
    <Text style={styles.unknownStatus}>{referral.status.replaceAll('_', ' ') || 'Unknown'}</Text>
  );
  const branch = (
    <>
      <Text style={styles.cellTitle}>{referral.service_interest || 'Treatment not specified'}</Text>
      {referral.branch_name ? <Text style={styles.muted}>{referral.branch_name}</Text> : <AdminAction compact={table} label="Assign branch" onPress={() => onAction('branch')} />}
    </>
  );
  const actions = (
    <>
      {referral.treatment ? (
        <>
          <Text style={styles.cellTitle}>{formatMoney(referral.treatment.amount_minor_units, 'INR')}</Text>
          <Text style={styles.muted}>{referralTreatmentSummary(referral.treatment)}</Text>
        </>
      ) : null}
      <View style={styles.rowActions}>
        <AdminAction compact={table} label="Edit record" onPress={() => onAction('edit')} />
        {referral.treatment ? (referral.treatment.can_edit ? <AdminAction compact={table} label="Correct payment" onPress={() => onAction('correct-payment')} /> : null)
          : <AdminAction compact={table} label="Record payment" onPress={() => onAction('treatment')} />}
      </View>
    </>
  );

  if (!table) {
    return (
      <View style={styles.referralCard}>
        <View style={styles.referralHeader}>
          <View style={styles.patientCell}>
            <Text style={styles.cellTitle}>{referral.patient_name}</Text>
            <Text style={styles.muted}>{referral.patient_phone_e164}</Text>
            {flag}
          </View>
          {status}
        </View>
        <View style={styles.mobileMetadata}>
          <View style={styles.patientCell}>
            <Text style={styles.label}>Referring agent</Text>
            <Text style={styles.cellTitle}>{referral.agent_name}</Text>
            <Text style={styles.muted}>{referral.agent_code}</Text>
          </View>
          <View style={styles.patientCell}>
            <Text style={styles.label}>Treatment required</Text>
            {branch}
          </View>
        </View>
        <View style={styles.mobileMetadata}>
          <View style={styles.patientCell}>
            <Text style={styles.label}>Visit date</Text>
            <Text style={styles.cellTitle}>{visit}</Text>
            <Text style={styles.muted}>Added {added}</Text>
            {date !== added ? <Text style={styles.muted}>Referral date {date}</Text> : null}
          </View>
          <View style={styles.patientCell}>{actions}</View>
        </View>
      </View>
    );
  }

  return (
    <View role="row" style={[styles.tableRow, styles.recordRow]}>
      <View role="cell" style={styles.patientCell}>
        <Text style={styles.cellTitle}>{referral.patient_name}</Text>
        <Text style={styles.muted}>{referral.patient_phone_e164}</Text>
        {flag}
        {status}
      </View>
      <View role="cell" style={styles.agentCell}>
        <Text style={styles.cellTitle}>{referral.agent_name}</Text>
        <Text style={styles.muted}>{referral.agent_code}</Text>
      </View>
      <View role="cell" style={styles.branchCell}>
        {branch}
      </View>
      <View role="cell" style={styles.dateCell}>
        <Text style={styles.cellTitle}>{visit}</Text>
        <Text style={styles.muted}>Added {added}</Text>
        {date !== added ? <Text style={styles.muted}>Referral date {date}</Text> : null}
      </View>
      <View role="cell" style={styles.treatmentCell}>{actions}</View>
    </View>
  );
}

export function AdminBranches({ query, ready }: { query: ReturnType<typeof useBranchFinancials>; ready: boolean }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const { width } = useWindowDimensions();
  const wide = width >= TABLE_MIN_WIDTH;
  const [branchId, setBranchId] = useState<string | null>(null);
  const [addBranch, setAddBranch] = useState(false);
  const [createdName, setCreatedName] = useState('');
  const branches = query.data ?? [];
  const selectedBranch = branches.find((branch) => branch.branch_id === branchId);
  const visibleBranches = selectedBranch ? [selectedBranch] : branches;

  return (
    <AdminPanel title="Branch activity" action={<AdminAction label="Add branch" onPress={() => { setCreatedName(''); setAddBranch(true); }} />}>
      {addBranch ? (
        <AdminAddBranchDialog onClose={() => setAddBranch(false)} onCreated={(branch) => {
          setCreatedName(branch.name);
          setAddBranch(false);
        }} />
      ) : null}
      {createdName ? <InlineNotice tone="success">{createdName} was added and is available for referrals.</InlineNotice> : null}
      {ready && query.isError && query.data ? <AdminQueryError title="Could not refresh branch performance" error={query.error} onRetry={() => { void query.refetch(); }} /> : null}
      {!ready ? <AdminState title="Choose a valid date range" detail="Enter both dates to view branch performance." /> : query.isLoading ? (
        <AdminState loading title="Loading branch performance" />
      ) : query.isError && !query.data ? (
        <AdminQueryError title="Could not load branch performance" error={query.error} onRetry={() => { void query.refetch(); }} />
      ) : branches.length === 0 ? (
        <AdminState title="No branches available" detail="Use Add branch to make your first clinic location available for referrals." />
      ) : (
        <>
          {branches.length > 1 ? (
            <View role="group" style={styles.branchFilters} accessibilityLabel="Filter by branch">
              {[{ branch_id: null, name: 'All branches' }, ...branches].map((branch) => {
                const selected = (selectedBranch?.branch_id ?? null) === branch.branch_id;
                return (
                  <Pressable
                    key={branch.branch_id ?? 'all'}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => setBranchId(branch.branch_id)}
                    style={({ pressed }) => [styles.branchFilter, selected && styles.branchFilterSelected, pressed && styles.pressed]}
                  >
                    <Text style={[styles.label, selected && styles.branchFilterTextSelected]}>{branch.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          <View style={[styles.branchGrid, wide && styles.branchGridWide]}>
            {visibleBranches.map((branch) => (
              <BranchReport key={branch.branch_id} branch={branch} colors={colors} styles={styles} wide={wide} />
            ))}
          </View>
        </>
      )}
    </AdminPanel>
  );
}

function BranchReport({ branch, colors, styles, wide }: { branch: BranchFinancial; colors: ThemeColors; styles: ReportingStyles; wide: boolean }) {
  const activity = [
    ['Registered patients', branch.registered_patients.toLocaleString()],
    ['Referrals received', branch.referrals_received.toLocaleString()],
    ['Successful conversions', branch.successful_conversions.toLocaleString()],
    ['Conversion rate', `${branch.conversion_percent}%`],
  ];
  const ledger = [
    { label: 'Verified payments', value: branch.verified_payments, formatted: branch.verified_payments.toLocaleString('en-IN') },
    { label: 'Patient Kezza Coins issued', value: branch.patient_loyalty_points_issued, formatted: branch.patient_loyalty_points_issued.toLocaleString('en-IN') },
    { label: 'Commission generated', value: branch.commission_generated_minor_units, formatted: formatMoney(branch.commission_generated_minor_units, branch.currency) },
    { label: 'Commission paid', value: branch.commission_paid_minor_units, formatted: formatMoney(branch.commission_paid_minor_units, branch.currency) },
    { label: 'Commission pending', value: branch.pending_commission_minor_units, formatted: formatMoney(branch.pending_commission_minor_units, branch.currency) },
  ].filter((entry) => entry.value !== 0);
  const unassigned = branch.branch_id === 'unassigned';

  return (
    <View style={[styles.branchCard, wide && styles.branchCardWide]}>
      <View style={styles.branchHeader}>
        <View style={styles.patientCell}>
          <Text style={styles.branchTitle}>{branch.name}</Text>
          {!unassigned ? <Text style={styles.muted}>{[branch.city, branch.code].filter(Boolean).join(' · ')}</Text> : null}
        </View>
        <Text style={[styles.branchStatus, branch.is_active && { color: colors.green, backgroundColor: colors.greenSoft }]}>
          {unassigned ? 'Branch not set' : branch.is_active ? 'Active' : 'Inactive'}
        </Text>
      </View>

      <View style={styles.branchRevenue}>
        <Text style={styles.revenueLabel}>Verified revenue</Text>
        <Text style={styles.revenueValue}>{formatMoney(branch.verified_revenue_minor_units, branch.currency)}</Text>
      </View>

      <View style={styles.activityGrid}>
        {activity.map(([label, value]) => (
          <View key={label} style={styles.activityCell}>
            <Text style={styles.muted}>{label}</Text>
            <Text style={styles.activityValue}>{value}</Text>
          </View>
        ))}
      </View>

      {ledger.length > 0 ? (
        <View style={styles.ledger}>
          {ledger.map(({ label, formatted }) => (
            <View key={label} style={styles.ledgerRow}>
              <Text style={[styles.muted, styles.patientCell]}>{label}</Text>
              <Text style={styles.ledgerValue}>{formatted}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const webInput: TextStyle | undefined = Platform.select({ web: { outlineWidth: 0 } });

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    searchBar: { flexDirection: 'row', alignItems: 'center', gap: Space.sm, maxWidth: 420 },
    searchInput: { flex: 1, minWidth: 0, minHeight: 42, borderWidth: 1, borderColor: colors.inputLine, borderRadius: 6, paddingHorizontal: Space.md, backgroundColor: colors.surface, color: colors.ink, fontSize: 14, ...webInput },
    searchFocused: { borderColor: colors.focus, borderWidth: 2, paddingHorizontal: Space.md - 1 },
    pressed: { opacity: 0.67 },
    table: { borderWidth: 1, borderColor: colors.line, borderRadius: 6, overflow: 'hidden' },
    tableRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.md, paddingHorizontal: Space.lg },
    tableHeading: { backgroundColor: colors.subtle, paddingVertical: Space.md },
    recordRow: { minHeight: 66, paddingVertical: Space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    patientCell: { flex: 1.25, minWidth: 0, alignItems: 'flex-start' },
    agentCell: { flex: 1.08, minWidth: 0 },
    branchCell: { flex: 1.4, minWidth: 0, gap: Space.xs },
    treatmentCell: { flex: 1.15, minWidth: 132, gap: Space.xs },
    rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.xs, marginTop: Space.xs },
    dateCell: { flex: 1, minWidth: 100 },
    cellTitle: { color: colors.ink, fontWeight: '600', fontSize: 13, lineHeight: 19 },
    columnHeading: { color: colors.inkMuted, fontSize: 11, fontWeight: '700', lineHeight: 16, letterSpacing: 0.2 },
    label: { color: colors.inkMuted, fontWeight: '600', fontSize: 12, lineHeight: 17 },
    muted: { color: colors.inkMuted, fontSize: 12, lineHeight: 17 },
    flag: { color: colors.tealDark, fontSize: 12, lineHeight: 17, fontWeight: '700' },
    unknownStatus: { color: colors.inkMuted, textTransform: 'capitalize', fontSize: 12, fontWeight: '700' },
    referralCard: { padding: Space.md, gap: Space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    referralHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.sm },
    mobileMetadata: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.md },
    pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: Space.sm },
    paginationButtons: { flexDirection: 'row', gap: Space.sm },
    branchFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
    branchFilter: { maxWidth: '100%', justifyContent: 'center', minHeight: 38, paddingVertical: Space.sm, paddingHorizontal: Space.md, borderWidth: 1, borderColor: colors.line, borderRadius: 6, backgroundColor: colors.surface },
    branchFilterSelected: { backgroundColor: colors.softTeal, borderColor: colors.teal },
    branchFilterTextSelected: { color: colors.tealDark },
    branchGrid: { gap: Space.md },
    branchGridWide: { flexDirection: 'row', flexWrap: 'wrap' },
    branchCard: { minWidth: 0, gap: Space.md, borderWidth: 1, borderColor: colors.line, borderRadius: 6, padding: Space.md, backgroundColor: colors.surface },
    branchCardWide: { flexGrow: 1, flexBasis: '46%' },
    branchHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.sm },
    branchTitle: { color: colors.ink, fontSize: 16, fontWeight: '700', lineHeight: 22 },
    branchStatus: { color: colors.inkMuted, backgroundColor: colors.subtle, overflow: 'hidden', borderRadius: 4, paddingVertical: 4, paddingHorizontal: Space.sm, fontSize: 11, fontWeight: '600' },
    branchRevenue: { paddingVertical: Space.sm, gap: Space.xs, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    revenueLabel: { color: colors.inkMuted, fontWeight: '600', fontSize: 12 },
    revenueValue: { color: colors.ink, fontWeight: '600', fontSize: 24, fontVariant: ['tabular-nums'] },
    activityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
    activityCell: { flexGrow: 1, flexBasis: '46%', minWidth: 0, paddingVertical: Space.xs, gap: Space.xs },
    activityValue: { color: colors.ink, fontWeight: '600', fontSize: 16, fontVariant: ['tabular-nums'] },
    ledger: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: Space.sm, gap: Space.sm },
    ledgerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
    ledgerValue: { color: colors.ink, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  });
}
