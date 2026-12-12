import { useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Reveal } from '@/components/Reveal';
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
      {/* Blocks rise in reading order. Figures for a newly chosen date range ease in as they load; live refreshes leave them in place. */}
      {overview.data ? <Reveal offset={8}><KeyMetrics data={overview.data} /></Reveal> : null}
      <Reveal delay={70}>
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
            <AdminAction label="Review commissions" onPress={onViewCommissions} primary />
          </AdminPanel>
        </View>
      </Reveal>
      {overview.data ? <Reveal delay={140}><AdditionalMetrics data={overview.data} /></Reveal> : null}
    </>
  );
}

function KeyMetrics({ data }: { data: AdminOverview }) {
  const colors = useAppColors();
  const { fontScale } = useWindowDimensions();
  const [bandWidth, setBandWidth] = useState(0);
  const wide = bandWidth >= 680 * Math.max(1, fontScale);
  const exactRevenue = formatMoney(data.verified_payments_minor_units, data.currency);
  // Two tiles share a row on phones; below about 310 px of band (or with a larger font) a 10-character
  // amount such as ₹99,999.00 no longer fits on one line, so the headline uses the short form.
  const narrowTiles = bandWidth > 0 && bandWidth < 310 * Math.max(1, fontScale);
  const headlineRevenue = exactRevenue.length > (narrowTiles ? 8 : 10)
    ? formatMoney(data.verified_payments_minor_units, data.currency, 'compact')
    : exactRevenue;
  const metrics = [
    { label: 'Verified revenue', value: headlineRevenue, caption: headlineRevenue === exactRevenue ? null : exactRevenue },
    { label: 'Total referrals', value: number.format(data.total_referrals), caption: `${number.format(data.open_referrals)} open` },
    { label: 'Conversions', value: number.format(data.successful_conversions), caption: null },
    { label: 'Patients', value: number.format(data.patients), caption: `${number.format(data.active_patients)} active` },
  ];

  return (
    <View
      role="group"
      accessibilityLabel="Key clinic metrics"
      onLayout={({ nativeEvent }) => setBandWidth(nativeEvent.layout.width)}
      style={[styles.metricBand, { backgroundColor: colors.surface, borderColor: colors.line }]}
    >
      {metrics.map((metric, index) => (
        <View key={metric.label} style={[
          styles.metricCell,
          !wide && styles.metricCellCompact,
          { borderColor: colors.line },
          (wide ? index > 0 : index % 2 === 1) && styles.metricVerticalRule,
          !wide && index > 1 && styles.metricHorizontalRule,
        ]}>
          <Text style={[styles.metricLabel, { color: colors.inkMuted }]}>{metric.label}</Text>
          <Text style={[styles.metricValue, !wide && styles.metricValueCompact, { color: colors.ink }]}>{metric.value}</Text>
          {metric.caption ? <Text style={[styles.caption, { color: colors.inkMuted }]}>{metric.caption}</Text> : null}
        </View>
      ))}
    </View>
  );
}

function BranchComparison({ query, filtered, onViewBranches }: { query: ReturnType<typeof useBranchFinancials>; filtered: boolean; onViewBranches: () => void }) {
  const colors = useAppColors();
  const branches = (query.data ?? [])
    .filter((branch) => branch.branch_id !== 'unassigned')
    .sort((a, b) => b.referrals_received - a.referrals_received || a.name.localeCompare(b.name))
    .slice(0, 5);
  const max = Math.max(1, ...branches.flatMap((branch) => [branch.referrals_received, branch.successful_conversions]));
  const hasActivity = branches.some((branch) => branch.referrals_received > 0 || branch.successful_conversions > 0);
  const referralColor = colors.teal;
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
        <AdminState
          title={branches.length ? 'No clinic referral activity in this period' : 'No clinic branches to compare'}
          detail={branches.length ? 'Choose another date range to see branch activity.' : 'Add a clinic location in Branches to start comparing activity.'}
        />
      ) : null}
      {hasActivity ? (
        <View style={styles.chart}>
          <View style={styles.legend}>
            <Legend color={referralColor} label="Referrals" />
            <Legend color={conversionColor} label="Conversions" />
          </View>
          {branches.map((branch) => (
            <View key={branch.branch_id} style={[styles.chartRow, { borderTopColor: colors.line }]} accessible accessibilityLabel={`${branch.name}, ${number.format(branch.referrals_received)} referrals, ${number.format(branch.successful_conversions)} conversions`}>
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
      <View style={[styles.track, { backgroundColor: colors.subtle }]}>
        <View style={[styles.bar, { width: `${(count / max) * 100}%`, backgroundColor: color }]} />
      </View>
      <Text style={[styles.barNumber, { color: colors.inkMuted }]}>{number.format(count)}</Text>
    </View>
  );
}

function QueueSummary({ data }: { data: AdminOverview }) {
  const colors = useAppColors();
  const pending = data.pending_commissions > 0;
  return (
    <View style={[styles.queueSummary, { backgroundColor: colors.subtle, borderColor: colors.line }]}>
      <Text style={[styles.queueValue, { color: colors.ink }]}>
        {number.format(data.pending_commissions)} <Text style={[styles.queueUnit, { color: pending ? colors.amber : colors.inkMuted }]}>pending</Text>
      </Text>
      <Text style={[styles.caption, { color: colors.inkMuted }]}>{formatMoney(data.pending_commission_minor_units, data.currency)} awaiting approval</Text>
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
    { title: 'Patient Kezza Coins', rows: [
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
  split: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' },
  metricBand: { flexDirection: 'row', flexWrap: 'wrap', borderWidth: 1, borderRadius: 8, overflow: 'hidden' },
  metricCell: { flexBasis: 0, flexGrow: 1, minWidth: 0, paddingHorizontal: 18, paddingVertical: 16, gap: 5 },
  metricCellCompact: { flexBasis: '50%', flexGrow: 0, paddingHorizontal: 12, paddingVertical: 12 },
  metricVerticalRule: { borderLeftWidth: 1 },
  metricHorizontalRule: { borderTopWidth: 1 },
  metricLabel: { fontSize: 13, fontWeight: '600' },
  metricValue: { fontSize: 29, lineHeight: 36, fontWeight: '700', fontVariant: ['tabular-nums'], letterSpacing: -0.7 },
  metricValueCompact: { fontSize: 23, lineHeight: 30, letterSpacing: -0.4 },
  caption: { fontSize: 12, lineHeight: 17 },
  chartPanel: { flexGrow: 2, flexShrink: 1, flexBasis: 440 },
  queuePanel: { flexGrow: 1, flexShrink: 1, flexBasis: 245 },
  chart: { gap: 10 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 15, marginBottom: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 2 },
  chartRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  branchName: { width: '27%', maxWidth: 140, fontSize: 13, fontWeight: '600' },
  bars: { flex: 1, minWidth: 0, gap: 4 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  track: { flex: 1, height: 7, borderRadius: 2, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 2 },
  barNumber: { minWidth: 34, textAlign: 'right', fontSize: 11, fontVariant: ['tabular-nums'] },
  queueSummary: { borderRadius: 6, padding: 14, gap: 4, borderWidth: 1 },
  queueValue: { fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  queueUnit: { fontSize: 14, fontWeight: '600' },
  detailPanel: { flexBasis: 230, flexGrow: 1, gap: 9 },
  detailRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, paddingTop: 8 },
  detailValue: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' },
});
