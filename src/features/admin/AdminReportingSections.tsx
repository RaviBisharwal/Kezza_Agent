import { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextStyle } from 'react-native';
import { StatusBadge } from '@/components/StatusBadge';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { formatReferralDate } from '@/features/referrals/dates';
import type { ReferralStatus } from '@/features/referrals/types';
import { formatMoney } from '@/lib/format';
import { AdminAction, AdminPanel, AdminQueryError, AdminState } from './AdminUI';
import { useAdminReferrals, type useBranchFinancials } from './hooks';
import type { AdminReferral, BranchFinancial } from './types';

const PAGE_SIZE = 12;
const TABLE_MIN_WIDTH = 1120;
const referralStatuses: readonly string[] = ['registered', 'contacted', 'consultation_booked', 'converted', 'not_converted', 'rejected'] satisfies readonly ReferralStatus[];

type ReportingStyles = ReturnType<typeof createStyles>;

export function AdminReferrals() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const { width } = useWindowDimensions();
  const table = width >= TABLE_MIN_WIDTH;
  const query = useAdminReferrals();
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [page, setPage] = useState(0);
  const term = search.trim().toLowerCase();

  const matches = useMemo(() => {
    const records = query.data ?? [];
    if (!term) return records;
    return records.filter((record) => [
      record.patient_name, record.patient_phone_e164, record.agent_name,
      record.agent_code, record.branch_name, record.service_interest,
    ].some((value) => value?.toLowerCase().includes(term)));
  }, [query.data, term]);

  const lastPage = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const firstRecord = currentPage * PAGE_SIZE;
  const records = matches.slice(firstRecord, firstRecord + PAGE_SIZE);

  function updateSearch(value: string) {
    setSearch(value);
    setPage(0);
  }

  return (
    <AdminPanel title="Recent referrals" description="Search up to 200 records by patient, agent, branch, or treatment.">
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

      {query.isLoading ? <AdminState loading title="Loading referrals" /> : query.isError ? (
        <AdminQueryError title="Could not load referrals" error={query.error} onRetry={() => { void query.refetch(); }} />
      ) : records.length === 0 ? (
        <AdminState title={term ? 'No matching referrals' : 'No referrals yet'} detail={term ? 'Try another patient, agent, branch, or treatment.' : 'New referrals will appear here as they are recorded.'} />
      ) : (
        <>
          <View role={table ? 'table' : undefined} accessibilityLabel={table ? 'Recent referrals' : undefined} style={styles.table}>
            {table ? (
              <View role="row" style={[styles.tableRow, styles.tableHeading]}>
                <Text role="columnheader" style={[styles.label, styles.patientCell]}>Patient</Text>
                <Text role="columnheader" style={[styles.label, styles.agentCell]}>Referring agent</Text>
                <Text role="columnheader" style={[styles.label, styles.branchCell]}>Branch and treatment</Text>
                <Text role="columnheader" style={[styles.label, styles.statusCell]}>Status</Text>
                <Text role="columnheader" style={[styles.label, styles.dateCell]}>Referral date</Text>
              </View>
            ) : null}
            {records.map((referral) => (
              <ReferralRow key={referral.referral_id} referral={referral} table={table} styles={styles} />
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
    </AdminPanel>
  );
}

function ReferralRow({ referral, table, styles }: { referral: AdminReferral; table: boolean; styles: ReportingStyles }) {
  const date = formatReferralDate(referral.referral_date, referral.created_at);
  const status = referralStatuses.includes(referral.status) ? (
    <StatusBadge status={referral.status as ReferralStatus} />
  ) : (
    <Text style={styles.unknownStatus}>{referral.status.replaceAll('_', ' ') || 'Unknown'}</Text>
  );

  if (!table) {
    return (
      <View style={styles.referralCard}>
        <View style={styles.referralHeader}>
          <View style={styles.patientCell}>
            <Text style={styles.cellTitle}>{referral.patient_name}</Text>
            <Text style={styles.muted}>{referral.patient_phone_e164}</Text>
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
            <Text style={styles.label}>Branch and treatment</Text>
            <Text style={styles.cellTitle}>{referral.branch_name || 'Unassigned'}</Text>
            {referral.service_interest ? <Text style={styles.muted}>{referral.service_interest}</Text> : null}
          </View>
        </View>
        <Text style={styles.muted}>Referral date {date}</Text>
      </View>
    );
  }

  return (
    <View role="row" style={[styles.tableRow, styles.recordRow]}>
      <View role="cell" style={styles.patientCell}>
        <Text style={styles.cellTitle}>{referral.patient_name}</Text>
        <Text style={styles.muted}>{referral.patient_phone_e164}</Text>
      </View>
      <View role="cell" style={styles.agentCell}>
        <Text style={styles.cellTitle}>{referral.agent_name}</Text>
        <Text style={styles.muted}>{referral.agent_code}</Text>
      </View>
      <View role="cell" style={styles.branchCell}>
        <Text style={styles.cellTitle}>{referral.branch_name || 'Unassigned'}</Text>
        {referral.service_interest ? <Text style={styles.muted}>{referral.service_interest}</Text> : null}
      </View>
      <View role="cell" style={styles.statusCell}>{status}</View>
      <Text role="cell" style={[styles.muted, styles.dateCell]}>{date}</Text>
    </View>
  );
}

export function AdminBranches({ query, ready }: { query: ReturnType<typeof useBranchFinancials>; ready: boolean }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const { width } = useWindowDimensions();
  const wide = width >= TABLE_MIN_WIDTH;
  const [branchId, setBranchId] = useState<string | null>(null);
  const branches = query.data ?? [];
  const selectedBranch = branches.find((branch) => branch.branch_id === branchId);
  const visibleBranches = selectedBranch ? [selectedBranch] : branches;

  return (
    <AdminPanel title="Branch financials">
      {!ready ? <AdminState title="Choose a valid date range" detail="Enter both dates to view branch performance." /> : query.isLoading ? (
        <AdminState loading title="Loading branch performance" />
      ) : query.isError ? (
        <AdminQueryError title="Could not load branch performance" error={query.error} onRetry={() => { void query.refetch(); }} />
      ) : branches.length === 0 ? (
        <AdminState title="No branches available" detail="Branch reports will appear here when locations are configured." />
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
    ['Verified payments', branch.verified_payments.toLocaleString()],
    ['Commission generated', formatMoney(branch.commission_generated_minor_units, branch.currency)],
    ['Commission paid', formatMoney(branch.commission_paid_minor_units, branch.currency)],
    ['Pending approvals', branch.pending_approvals.toLocaleString()],
    ['Commission pending', formatMoney(branch.pending_commission_minor_units, branch.currency)],
    ['Patient loyalty points', branch.patient_loyalty_points_issued.toLocaleString()],
  ];

  return (
    <View style={[styles.branchCard, wide && styles.branchCardWide]}>
      <View style={styles.branchHeader}>
        <View style={styles.patientCell}>
          <Text style={styles.branchTitle}>{branch.name}</Text>
          <Text style={styles.muted}>{[branch.city, branch.code].filter(Boolean).join(' · ')}</Text>
        </View>
        <Text style={[styles.branchStatus, branch.is_active && { color: colors.green, backgroundColor: colors.greenSoft }]}>
          {branch.is_active ? 'Active' : 'Inactive'}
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

      <View style={styles.ledger}>
        {ledger.map(([label, value]) => (
          <View key={label} style={styles.ledgerRow}>
            <Text style={[styles.muted, styles.patientCell]}>{label}</Text>
            <Text style={styles.ledgerValue}>{value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const webInput: TextStyle | undefined = Platform.select({ web: { outlineWidth: 0 } });

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    searchBar: { flexDirection: 'row', alignItems: 'center', gap: Space.sm, maxWidth: 420 },
    searchInput: { flex: 1, minWidth: 0, minHeight: 42, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: Space.md, backgroundColor: colors.canvas, color: colors.ink, fontSize: 14, ...webInput },
    searchFocused: { borderColor: colors.teal, borderWidth: 2, paddingHorizontal: Space.md - 1 },
    pressed: { opacity: 0.67 },
    table: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, overflow: 'hidden' },
    tableRow: { flexDirection: 'row', alignItems: 'center', gap: Space.md, paddingHorizontal: Space.md },
    tableHeading: { backgroundColor: colors.canvas, paddingVertical: Space.md },
    recordRow: { minHeight: 62, paddingVertical: Space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    patientCell: { flex: 1.25, minWidth: 0 },
    agentCell: { flex: 1.08, minWidth: 0 },
    branchCell: { flex: 1.22, minWidth: 0 },
    statusCell: { width: 136 },
    dateCell: { width: 90 },
    cellTitle: { color: colors.ink, fontWeight: '700', fontSize: 13, lineHeight: 19 },
    label: { color: colors.inkMuted, fontWeight: '700', fontSize: 12, lineHeight: 17 },
    muted: { color: colors.inkMuted, fontSize: 12, lineHeight: 17 },
    unknownStatus: { color: colors.inkMuted, textTransform: 'capitalize', fontSize: 12, fontWeight: '700' },
    referralCard: { padding: Space.md, gap: Space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    referralHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.sm },
    mobileMetadata: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.md },
    pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: Space.sm },
    paginationButtons: { flexDirection: 'row', gap: Space.sm },
    branchFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
    branchFilter: { maxWidth: '100%', justifyContent: 'center', minHeight: 38, paddingVertical: Space.sm, paddingHorizontal: Space.md, borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.surface },
    branchFilterSelected: { backgroundColor: colors.softTeal, borderColor: colors.teal },
    branchFilterTextSelected: { color: colors.tealDark },
    branchGrid: { gap: Space.md },
    branchGridWide: { flexDirection: 'row', flexWrap: 'wrap' },
    branchCard: { minWidth: 0, gap: Space.md, borderWidth: 1, borderColor: colors.line, borderRadius: 14, padding: Space.md, backgroundColor: colors.surface },
    branchCardWide: { flexGrow: 1, flexBasis: '46%' },
    branchHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.sm },
    branchTitle: { color: colors.ink, fontSize: 16, fontWeight: '800', lineHeight: 22 },
    branchStatus: { color: colors.inkMuted, backgroundColor: colors.canvas, overflow: 'hidden', borderRadius: 7, paddingVertical: 4, paddingHorizontal: Space.sm, fontSize: 11, fontWeight: '700' },
    branchRevenue: { borderRadius: 10, backgroundColor: colors.softTeal, padding: Space.md, gap: Space.xs },
    revenueLabel: { color: colors.tealDark, fontWeight: '700', fontSize: 12 },
    revenueValue: { color: colors.ink, fontWeight: '800', fontSize: 22, fontVariant: ['tabular-nums'] },
    activityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
    activityCell: { flexGrow: 1, flexBasis: '46%', minWidth: 0, backgroundColor: colors.canvas, borderRadius: 9, padding: Space.sm, gap: Space.xs },
    activityValue: { color: colors.ink, fontWeight: '800', fontSize: 16, fontVariant: ['tabular-nums'] },
    ledger: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: Space.sm, gap: Space.sm },
    ledgerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
    ledgerValue: { color: colors.ink, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  });
}
