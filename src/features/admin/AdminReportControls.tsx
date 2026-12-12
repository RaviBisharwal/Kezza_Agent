import { Pressable, StyleSheet, Text, View } from 'react-native';
import { FormField } from '@/components/FormField';
import { useAppColors } from '@/constants/theme';
import { currentReferralDate, parseReferralDate } from '@/features/referrals/dates';
import { AdminPanel, AdminQueryError } from './AdminUI';
import type { useAdminAgents } from './hooks';

const periods = [
  ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['quarter', 'This quarter'], ['custom', 'Custom'],
] as const;

export type ReportPeriod = typeof periods[number][0];

const reportLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

export function getReportDates(period: ReportPeriod, customStart: string, customEnd: string, today = currentReferralDate()) {
  if (period === 'custom') {
    const ready = parseReferralDate(customStart) !== null && parseReferralDate(customEnd) !== null && customStart <= customEnd;
    return { startDate: customStart, endDate: customEnd, ready };
  }
  const end = new Date(`${today}T00:00:00Z`);
  const day = end.getUTCDate();
  const month = end.getUTCMonth();
  const start = new Date(end);
  if (period === 'week') start.setUTCDate(day - ((end.getUTCDay() + 6) % 7));
  if (period === 'month') start.setUTCDate(1);
  if (period === 'quarter') start.setUTCMonth(Math.floor(month / 3) * 3, 1);
  return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10), ready: true };
}

type DateControlsProps = {
  period: ReportPeriod;
  onPeriodChange: (period: ReportPeriod) => void;
  customStart: string;
  customEnd: string;
  onStartChange: (start: string) => void;
  onEndChange: (end: string) => void;
  range: ReturnType<typeof getReportDates>;
};

export function AdminDateControls({ period, onPeriodChange, customStart, customEnd, onStartChange, onEndChange, range }: DateControlsProps) {
  const colors = useAppColors();
  const start = range.ready ? reportLabel.format(new Date(range.startDate)) : '';
  const end = range.ready ? reportLabel.format(new Date(range.endDate)) : '';
  return (
    <AdminPanel style={styles.datePanel}>
      <View style={styles.toolbar}>
        <View style={styles.dateCopy}>
          <Text style={[styles.label, { color: colors.ink }]}>Date range</Text>
          {range.ready ? <Text style={[styles.note, { color: colors.inkMuted }]}>{start === end ? start : `${start} – ${end}`} · IST</Text> : null}
        </View>
        <View style={[styles.presets, { borderColor: colors.line, backgroundColor: colors.subtle }]} accessibilityLabel="Report date range">
          {periods.map(([id, label]) => {
            const selected = period === id;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                aria-pressed={selected}
                onPress={() => onPeriodChange(id)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  styles.preset,
                  {
                    backgroundColor: selected ? colors.surface : hovered ? colors.softTeal : 'transparent',
                    borderColor: selected ? colors.inputLine : 'transparent',
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.presetLabel, { color: selected ? colors.tealDark : colors.inkMuted }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {period === 'custom' ? (
        <>
          <View style={styles.fields}>
            <View style={styles.field}><FormField compact label="From" value={customStart} onChangeText={onStartChange} placeholder="YYYY-MM-DD" maxLength={10} /></View>
            <View style={styles.field}><FormField compact label="Through" value={customEnd} onChangeText={onEndChange} placeholder="YYYY-MM-DD" maxLength={10} /></View>
          </View>
          {!range.ready ? <Text accessibilityLiveRegion="polite" style={[styles.note, { color: colors.inkMuted }]}>Enter two valid dates in YYYY-MM-DD format, with From on or before Through.</Text> : null}
        </>
      ) : null}
    </AdminPanel>
  );
}

type BranchControlsProps = {
  agents: ReturnType<typeof useAdminAgents>;
  treatment: string;
  onTreatmentChange: (value: string) => void;
  agentSearch: string;
  agentId: string;
  onAgentSearchChange: (value: string) => void;
  onAgentSelect: (id: string, label: string) => void;
  onClear: () => void;
};

export function AdminBranchControls({ agents, treatment, onTreatmentChange, agentSearch, agentId, onAgentSearchChange, onAgentSelect, onClear }: BranchControlsProps) {
  const colors = useAppColors();
  const search = agentSearch.trim().toLocaleLowerCase();
  const matches = search && !agentId
    ? (agents.data ?? []).filter((agent) => `${agent.full_name} ${agent.agent_code}`.toLocaleLowerCase().includes(search)).slice(0, 6)
    : [];
  const canReset = treatment.length > 0 || agentSearch.length > 0 || agentId.length > 0;
  return (
    <AdminPanel title="Branch report filters" style={styles.datePanel} action={canReset ? (
      <Pressable accessibilityRole="button" onPress={onClear} style={styles.reset}>
        <Text style={[styles.presetLabel, { color: colors.tealDark }]}>Clear filters</Text>
      </Pressable>
    ) : undefined}>
      <View style={styles.fields}>
        <View style={styles.field}>
          <FormField compact label="Treatment" value={treatment} onChangeText={onTreatmentChange} placeholder="All treatments" maxLength={120} />
        </View>
        <View style={styles.field}>
          <FormField compact label="Referring agent" value={agentSearch} onChangeText={onAgentSearchChange} placeholder="Search by name or code" />
        </View>
      </View>
      {agents.isError ? <AdminQueryError title="Agent filter unavailable" error={agents.error} onRetry={() => void agents.refetch()} /> : null}
      {search && !agentId && !agents.isError ? (
        matches.length ? (
          <View style={[styles.results, { borderColor: colors.line }]}>
            {matches.map((agent) => (
              <Pressable
                key={agent.agent_id}
                accessibilityRole="button"
                onPress={() => onAgentSelect(agent.agent_id, `${agent.full_name} · ${agent.agent_code}`)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.result, { backgroundColor: pressed || hovered ? colors.softTeal : colors.surface }]}
              >
                <Text style={[styles.label, { color: colors.ink }]}>{agent.full_name}</Text>
                <Text style={[styles.note, { color: colors.inkMuted }]}>{agent.agent_code}</Text>
              </Pressable>
            ))}
          </View>
        ) : <Text style={[styles.note, { color: colors.inkMuted }]}>{agents.isPending ? 'Loading agents…' : 'No matching agents.'}</Text>
      ) : null}
      {agentId ? <Text style={[styles.note, { color: colors.tealDark }]}>Agent filter applied</Text> : null}
    </AdminPanel>
  );
}

const styles = StyleSheet.create({
  datePanel: { paddingVertical: 12, paddingHorizontal: 16, gap: 12 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  dateCopy: { flexGrow: 1, gap: 3 },
  label: { fontSize: 13, fontWeight: '600' },
  note: { fontSize: 12, lineHeight: 17 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%', gap: 2, padding: 3, borderWidth: 1, borderRadius: 7 },
  preset: { minHeight: 38, borderRadius: 5, paddingHorizontal: 10, justifyContent: 'center', borderWidth: 1 },
  presetLabel: { fontSize: 12, fontWeight: '600' },
  pressed: { opacity: 0.72 },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  field: { flexBasis: 205, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  reset: { paddingVertical: 8, paddingHorizontal: 6 },
  results: { borderWidth: 1, borderRadius: 6, overflow: 'hidden' },
  result: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, gap: 10, minHeight: 44 },
});
