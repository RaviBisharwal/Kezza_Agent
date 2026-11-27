import { StyleSheet, Text, View } from 'react-native';
import { useAppColors } from '@/constants/theme';
import { formatMoney } from '@/lib/format';
import { AdminAction, AdminPanel, AdminQueryError, AdminState } from './AdminUI';
import type { useAdminOverview, useBranchFinancials } from './hooks';
import type { AdminOverview } from './types';

const number = new Intl.NumberFormat('en-IN');

type OverviewProps = {
  overview: ReturnType<typeof useAdminOverview>;
  branches: ReturnType<typeof useBranchFinancials>;
  ready: boolean;
  filtered: boolean;
  onViewBranches: () => void;
  onViewCommissions: () => void;
};

export function AdminOverviewContent({ overview, branches, ready, filtered, onViewBranches, onViewCommissions }: OverviewProps) {
  if (!ready) return <AdminState title="Choose a date range" detail="Enter a valid start and end date to load the overview." />;

  return (
    <>
      {overview.isError ? <AdminQueryError title="Overview unavailable" error={overview.error} onRetry={() => void overview.refetch()} /> : null}
      {overview.isPending ? <AdminState title="Loading overview" detail="Fetching metrics for the selected date range." loading /> : null}
      {overview.data ? <KeyMetrics data={overview.data} /> : null}
      <View style={styles.split}>
        <BranchComparison query={branches} filtered={filtered} onViewBranches={onViewBranches} />
        <AdminPanel
          title="Approval queue"
          description="Commissions awaiting review for this period"
          style={styles.queuePanel}
        >
          {overview.data ? (
            <QueueSummary data={overview.data} />
          ) : <AdminState title={overview.isPending ? 'Loading totals' : 'Totals unavailable'} loading={overview.isPending} />}
          <AdminAction label="Review commissions" onPress={onViewCommissions} />
        </AdminPanel>
      </View>
      {overview.data ? <AdditionalMetrics data={overview.data} /> : null}
    </>
  );
}

function KeyMetrics({ data }: { data: AdminOverview }) {
  const colors = useAppColors();
  const exactRevenue = formatMoney(data.verified_payments_minor_units, data.currency);
  const headlineRevenue = exactRevenue.length > 10 ? formatMoney(data.verified_payments_minor_units, data.currency, 'compact') : exactRevenue;
  const metrics = [
    { label: 'Verified revenue', value: headlineRevenue, caption: headlineRevenue === exactRevenue ? 'From verified payments' : exactRevenue, icon: '₹', color: colors.tealDark, fill: colors.softTeal },
    { label: 'Total referrals', value: number.format(data.total_referrals), caption: `${number.format(data.open_referrals)} open referrals`, icon: '↗', color: colors.tealDark, fill: colors.softTeal },
    { label: 'Conversions', value: number.format(data.successful_conversions), caption: 'Successful referral conversions', icon: '✓', color: colors.green, fill: colors.greenSoft },
    { label: 'Patients', value: number.format(data.patients), caption: `${number.format(data.active_patients)} active patients`, icon: '+', color: colors.tealDark, fill: colors.softTeal },
  ];

  return (
    <View style={styles.metricGrid}>
      {metrics.map((metric) => (
        <AdminPanel key={metric.label} style={styles.metricCard}>
          <View style={styles.metricHeader}>
            <View style={[styles.metricIcon, { backgroundColor: metric.fill }]}>
              <Text aria-hidden style={[styles.metricGlyph, { color: metric.color }]}>{metric.icon}</Text>
            </View>
            <Text style={[styles.metricLabel, { color: colors.inkMuted }]}>{metric.label}</Text>
          </View>
          <Text style={[styles.metricValue, { color: colors.ink }]}>{metric.value}</Text>
          <Text style={[styles.caption, { color: colors.inkMuted }]}>{metric.caption}</Text>
        </AdminPanel>
      ))}
    </View>
  );
}

function BranchComparison({ query, filtered, onViewBranches }: { query: ReturnType<typeof useBranchFinancials>; filtered: boolean; onViewBranches: () => void }) {
  const colors = useAppColors();
  const branches = [...(query.data ?? [])].sort((a, b) => b.referrals_received - a.referrals_received || a.name.localeCompare(b.name)).slice(0, 5);
  const max = Math.max(1, ...branches.flatMap((branch) => [branch.referrals_received, branch.successful_conversions]));
  const hasActivity = branches.some((branch) => branch.referrals_received > 0 || branch.successful_conversions > 0);
  const referralColor = colors.tealDark;
  const conversionColor = colors.green;

  return (
    <AdminPanel
      title="Branch comparison"
      description={filtered ? 'Referrals and conversions with branch filters applied' : 'Top branches by referral volume'}
      action={<AdminAction label="View branches" onPress={onViewBranches} />}
      style={styles.chartPanel}
    >
      {query.isError ? <AdminQueryError title="Branch comparison unavailable" error={query.error} onRetry={() => void query.refetch()} /> : null}
      {query.isPending ? <AdminState title="Loading branch comparison" loading /> : null}
      {query.data && !hasActivity ? (
        <AdminState title={branches.length ? 'No referral activity in this period' : 'No branches to compare'} detail="Try a different date range or check the branch filters." />
      ) : null}
      {hasActivity ? (
        <View style={styles.chart}>
          <View style={styles.legend}>
            <Legend color={referralColor} label="Referrals" />
            <Legend color={conversionColor} label="Conversions" />
          </View>
          {branches.map((branch) => (
            <View key={branch.branch_id} style={styles.chartRow} accessible accessibilityLabel={`${branch.name}, ${number.format(branch.referrals_received)} referrals, ${number.format(branch.successful_conversions)} conversions`}>
              <Text style={[styles.branchName, { color: colors.ink }]}>{branch.name}</Text>
              <View style={styles.bars}>
                <ChartBar count={branch.referrals_received} max={max} color={referralColor} />
                <ChartBar count={branch.successful_conversions} max={max} color={conversionColor} />
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </AdminPanel>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  const colors = useAppColors();
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={[styles.caption, { color: colors.inkMuted }]}>{label}</Text>
    </View>
  );
}

function ChartBar({ count, max, color }: { count: number; max: number; color: string }) {
  const colors = useAppColors();
  return (
    <View style={styles.barRow}>
      <View style={[styles.track, { backgroundColor: colors.canvas }]}>
        <View style={[styles.bar, { width: `${(count / max) * 100}%`, backgroundColor: color }]} />
      </View>
      <Text style={[styles.barNumber, { color: colors.inkMuted }]}>{number.format(count)}</Text>
    </View>
  );
}

function QueueSummary({ data }: { data: AdminOverview }) {
  const colors = useAppColors();
  return (
    <View style={[styles.queueSummary, { backgroundColor: colors.amberSoft }]}>
      <Text style={[styles.queueValue, { color: colors.ink }]}>{number.format(data.pending_commissions)} <Text style={[styles.queueUnit, { color: colors.amber }]}>pending</Text></Text>
      <Text style={[styles.caption, { color: colors.amber }]}>{formatMoney(data.pending_commission_minor_units, data.currency)} awaiting approval</Text>
    </View>
  );
}

function AdditionalMetrics({ data }: { data: AdminOverview }) {
  const colors = useAppColors();
  const groups = [
    { title: 'Agent network', rows: [
      ['Total agents', number.format(data.total_agents)], ['Active agents', number.format(data.active_agents)],
      ['Inactive agents', number.format(data.inactive_agents)], ['Active branches', number.format(data.active_branches)],
    ] },
    { title: 'Commission activity', rows: [
      ['Awaiting approval', formatMoney(data.pending_commission_minor_units, data.currency)],
      ['Paid', formatMoney(data.paid_commissions_minor_units, data.currency)],
    ] },
    { title: 'Patient loyalty points', rows: [
      ['Issued', number.format(data.loyalty_points_issued)], ['Available', number.format(data.loyalty_points_available)],
      ['Redeemed', number.format(data.loyalty_points_redeemed)],
    ] },
  ];
  return (
    <View style={styles.metricGrid}>
      {groups.map((group) => (
        <AdminPanel key={group.title} title={group.title} style={styles.detailPanel}>
          {group.rows.map(([label, value]) => (
            <View key={label} style={[styles.detailRow, { borderTopColor: colors.line }]}>
              <Text style={[styles.caption, { color: colors.inkMuted }]}>{label}</Text>
              <Text style={[styles.detailValue, { color: colors.ink }]}>{value}</Text>
            </View>
          ))}
        </AdminPanel>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  split: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start' },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metricCard: { flexBasis: 157, flexGrow: 1, gap: 8, padding: 15 },
  metricHeader: { flexDirection: 'row', gap: 9, alignItems: 'center' },
  metricIcon: { width: 33, height: 33, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  metricGlyph: { fontSize: 16, fontWeight: '800' },
  metricLabel: { fontSize: 13, fontWeight: '700', flexShrink: 1 },
  metricValue: { fontSize: 27, fontWeight: '800', fontVariant: ['tabular-nums'], letterSpacing: -0.8 },
  caption: { fontSize: 12, lineHeight: 17 },
  chartPanel: { flexGrow: 2, flexShrink: 1, flexBasis: 440 },
  queuePanel: { flexGrow: 1, flexShrink: 1, flexBasis: 245 },
  chart: { gap: 12 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 15 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  chartRow: { gap: 4 },
  branchName: { fontSize: 13, fontWeight: '700' },
  bars: { gap: 3 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  track: { flex: 1, height: 7, borderRadius: 8, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 8 },
  barNumber: { minWidth: 34, textAlign: 'right', fontSize: 11, fontVariant: ['tabular-nums'] },
  queueSummary: { borderRadius: 10, padding: 13, gap: 3 },
  queueValue: { fontSize: 23, fontWeight: '800', fontVariant: ['tabular-nums'] },
  queueUnit: { fontSize: 14, fontWeight: '700' },
  detailPanel: { flexBasis: 230, flexGrow: 1, gap: 9 },
  detailRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, paddingTop: 8 },
  detailValue: { fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' },
});
