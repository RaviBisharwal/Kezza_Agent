import { isAxiosError } from 'axios';
import { useDeferredValue, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { ProgressBar } from '@/components/ProgressBar';
import { Radius, Space, useAppColors } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { newRequestId } from '@/lib/request-id';
import { AdminAction, AdminPanel, AdminQueryError, AdminState } from './AdminUI';
import { useAgentPointCycle, useAgentPointCycles, useGrantAgentPoints, useResetPointCycle } from './hooks';
import type { AgentPointCycleRow, AgentPointGrantRequest, PointResetRecord, PointResetRequest } from './types';
import type { PointCycle } from '@/features/wallet/types';

const PAGE_SIZE = 20;
// Below this window width the list and the details take turns instead of sharing a row.
const TWO_COLUMN_WIDTH = 1100;
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const points = (hundredths: number) => number.format(hundredths / 100);
const cyclesCompleted = (count: number) => `${number.format(count)} ${count === 1 ? 'cycle' : 'cycles'} completed`;
const statusLabels: Record<string, string> = {
  active: 'Active', inactive: 'Inactive', suspended: 'Suspended', pending_verification: 'Pending verification',
};

function remaining(cycle: PointCycle) {
  return cycle.remaining_hundredths ?? cycle.threshold_hundredths - cycle.current_hundredths;
}

export function AdminAgentPoints({ onScrollTop }: { onScrollTop?: () => void }) {
  const colors = useAppColors();
  const { width } = useWindowDimensions();
  const twoColumns = width >= TWO_COLUMN_WIDTH;
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<AgentPointCycleRow | null>(null);
  const term = useDeferredValue(search.trim());
  const agents = useAgentPointCycles(term, page, PAGE_SIZE);
  const rows = agents.data?.slice(0, PAGE_SIZE) ?? [];
  const hasNext = (agents.data?.length ?? 0) > PAGE_SIZE;

  function open(agent: AgentPointCycleRow | null) {
    setSelected(agent);
    if (!twoColumns) onScrollTop?.();
  }

  const list = (
    <AdminPanel title="Referral agents" description="Points in each agent’s current 1,00,000-point cycle." style={twoColumns && styles.listColumn}>
      <FormField
        label="Search"
        placeholder="Name or agent code"
        value={search}
        onChangeText={(text) => { setSearch(text); setPage(0); }}
        maxLength={150}
        compact
      />
      {agents.isPending ? <AdminState title="Loading referral agents" loading /> : null}
      {agents.isError ? <AdminQueryError title="Could not load referral agents" error={agents.error} onRetry={() => void agents.refetch()} /> : null}
      {agents.isSuccess && rows.length === 0 ? <AdminState title={term ? 'No agents match this search' : 'No referral agents yet'} /> : null}
      {rows.length ? (
        <View style={styles.rows}>
          {rows.map((agent) => (
            <AgentRow key={agent.agent_id} agent={agent} selected={selected?.agent_id === agent.agent_id} onPress={() => open(agent)} />
          ))}
        </View>
      ) : null}
      {page > 0 || hasNext ? (
        <View style={styles.pager}>
          {/* Off only while another page loads. The list also refetches every few seconds, which must not block paging. */}
          <AdminAction label="Previous" onPress={() => setPage(page - 1)} disabled={page === 0 || agents.isPlaceholderData} compact />
          <Text style={[styles.meta, { color: colors.inkMuted }]}>Page {page + 1}</Text>
          <AdminAction label="Next" onPress={() => setPage(page + 1)} disabled={!hasNext || agents.isPlaceholderData} compact />
        </View>
      ) : null}
    </AdminPanel>
  );

  // The details keep the same place in the tree in both layouts, so resizing never discards a typed reason.
  return (
    <View style={twoColumns ? styles.columns : styles.stack}>
      {twoColumns || !selected ? list : null}
      {twoColumns || selected ? (
        <View style={twoColumns ? styles.detailColumn : styles.stack}>
          {twoColumns ? null : <AdminAction label="← All agents" onPress={() => open(null)} compact />}
          {selected
            ? <AgentCycle key={selected.agent_id} agent={selected} />
            : <AdminPanel><AdminState title="Choose an agent" detail="Their current cycle, lifetime points and reset history appear here." /></AdminPanel>}
        </View>
      ) : null}
    </View>
  );
}

function AgentRow({ agent, selected, onPress }: { agent: AgentPointCycleRow; selected: boolean; onPress: () => void }) {
  const colors = useAppColors();
  const cycle = agent.point_cycle;
  const status = agent.status === 'active' ? null : statusLabels[agent.status] ?? agent.status;
  const meta = [agent.agent_code, status, cycle.completed_cycles ? cyclesCompleted(cycle.completed_cycles) : null].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${agent.full_name}, ${meta}, ${points(cycle.current_hundredths)} of ${points(cycle.threshold_hundredths)} points`}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        { borderColor: selected ? colors.teal : colors.line, backgroundColor: selected ? colors.softTeal : hovered || pressed ? colors.subtle : colors.surface },
      ]}
    >
      <View style={styles.rowHead}>
        <View style={styles.rowTop}>
          <Text numberOfLines={1} style={[styles.name, styles.rowName, { color: colors.ink }]}>{agent.full_name}</Text>
          <Text style={[styles.rowPoints, { color: colors.ink }]}>
            {points(cycle.current_hundredths)}
            <Text style={[styles.meta, { color: colors.inkMuted }]}> / {points(cycle.threshold_hundredths)}</Text>
          </Text>
        </View>
        <Text style={[styles.meta, { color: colors.inkMuted }]}>{meta}</Text>
      </View>
      <ProgressBar value={Math.min(1, cycle.current_hundredths / cycle.threshold_hundredths)} label={`${agent.full_name} cycle progress`} height={4} />
    </Pressable>
  );
}

function AgentCycle({ agent }: { agent: AgentPointCycleRow }) {
  const colors = useAppColors();
  const cycle = useAgentPointCycle(agent.agent_id);
  const reset = useResetPointCycle(agent.agent_id);
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<PointResetRequest | null>(null);
  const [cleared, setCleared] = useState<number | null>(null);
  const data = cycle.data;
  const remainingPoints = data ? remaining(data) : 0;
  const owed = data ? Math.max(0, remainingPoints - Math.max(0, data.threshold_hundredths - data.current_hundredths)) : 0;
  const goalReached = data ? data.current_hundredths >= data.threshold_hundredths : false;

  function review() {
    if (!data || data.current_hundredths === 0 || reason.trim().length < 3) return;
    reset.reset();
    setCleared(null);
    setDraft({
      request_id: newRequestId(), reason: reason.trim(),
      expected_current_hundredths: data.current_hundredths, expected_version: data.version,
    });
  }

  function confirm() {
    if (!draft) return;
    // A failed confirmation keeps the same request id, so retrying can never reset twice.
    reset.mutate(draft, {
      onSuccess: () => {
        setCleared(draft.expected_current_hundredths);
        setDraft(null);
        setReason('');
      },
      onError: (error) => {
        // The hook refreshes the figures; the admin reviews them again before any reset.
        if (isAxiosError(error) && error.response?.status === 409) setDraft(null);
      },
    });
  }

  function cancel() {
    setDraft(null);
    reset.reset();
  }

  return (
    <View style={styles.stack}>
      <AdminPanel title={agent.full_name} description={`${agent.agent_code} · ${statusLabels[agent.status] ?? agent.status}`}>
        {cycle.isPending ? <AdminState title="Loading point cycle" loading /> : null}
        {cycle.isError ? <AdminQueryError title="Could not load this point cycle" error={cycle.error} onRetry={() => void cycle.refetch()} /> : null}
        {data ? (
          <>
            <View style={[styles.hero, { backgroundColor: colors.sidebar }]}>
              <Text style={[styles.heroLabel, { color: colors.sidebarMuted }]}>Current cycle</Text>
              <Text style={[styles.heroValue, { color: colors.sidebarInk }]}>
                {points(data.current_hundredths)}
                <Text style={[styles.heroOf, { color: colors.sidebarMuted }]}> of {points(data.threshold_hundredths)} points</Text>
              </Text>
              <ProgressBar value={Math.min(1, data.current_hundredths / data.threshold_hundredths)} label="Current cycle progress" height={8} onDark />
              <Text style={[styles.heroNote, { color: colors.sidebarInk }]}>
                {remainingPoints === 0
                  ? 'Target of 1,00,000 points reached · ready to reset'
                  : `${points(remainingPoints)} points to complete this cycle`}
              </Text>
              {owed > 0 ? (
                <Text style={[styles.heroNote, { color: colors.sidebarMuted }]}>
                  Includes {points(owed)} points refunded or corrected after the last completed cycle.
                </Text>
              ) : null}
            </View>
            <View style={styles.facts}>
              <Fact label="Lifetime points" value={points(data.lifetime_hundredths)} />
              <Fact label="Cycles completed" value={number.format(data.completed_cycles)} />
            </View>
            {cleared !== null ? (
              <InlineNotice tone="success">Cycle reset. {points(cleared)} points were cleared, and {agent.full_name} starts again from 0.</InlineNotice>
            ) : null}
            {reset.isError ? (
              <InlineNotice tone="error">{getErrorMessage(reset.error, 'The reset was not confirmed. Try again; it is applied only once.')}</InlineNotice>
            ) : null}
            {data.current_hundredths > 0 ? (
              <View style={[styles.resetBox, { borderTopColor: colors.line }]}>
                <Text accessibilityRole="header" style={[styles.subheading, { color: colors.ink }]}>
                  {goalReached ? 'Reset completed cycle' : 'Reset this cycle early'}
                </Text>
                <Text style={[styles.body, { color: colors.inkMuted }]}>
                  {goalReached
                    ? 'Marks the 1,00,000-point cycle complete and resets the current cycle to 0. Lifetime points, wallet coins and commissions don’t change.'
                    : 'Sets the current cycle to 0. Lifetime points, wallet coins and commissions don’t change.'}
                </Text>
                {draft ? (
                  <>
                    <InlineNotice>
                      Reset {points(draft.expected_current_hundredths)} points for {agent.full_name} to 0? Your name and reason are saved in the reset history.
                    </InlineNotice>
                    <View style={styles.actions}>
                      <AdminAction label="Cancel" onPress={cancel} disabled={reset.isPending} />
                      <AdminAction label={reset.isPending ? 'Resetting…' : 'Confirm reset'} onPress={confirm} disabled={reset.isPending} primary />
                    </View>
                  </>
                ) : (
                  <>
                    <FormField
                      label="Reason"
                      placeholder="For example, cycle reward handed over"
                      value={reason}
                      onChangeText={setReason}
                      maxLength={255}
                      compact
                    />
                    <View style={styles.actions}>
                      <AdminAction label="Review reset" onPress={review} disabled={reason.trim().length < 3} primary />
                    </View>
                  </>
                )}
              </View>
            ) : cleared === null ? <AdminState title="Nothing to reset" detail="This cycle is at 0 points." /> : null}
          </>
        ) : null}
      </AdminPanel>
      <AgentPointsGrantPanel key={`grant-${agent.agent_id}`} agent={agent} />
      {data ? (
        <AdminPanel title="Reset history" description="Cycle resets recorded by administrators.">
          {data.history.length === 0 ? <AdminState title="No resets yet" /> : null}
          {data.history.map((row) => <HistoryRow key={row.id} row={row} />)}
        </AdminPanel>
      ) : null}
    </View>
  );
}

function AgentPointsGrantPanel({ agent }: { agent: AgentPointCycleRow }) {
  const colors = useAppColors();
  const grant = useGrantAgentPoints(agent.agent_id);
  const [pointsInput, setPointsInput] = useState('');
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<AgentPointGrantRequest | null>(null);
  const [granted, setGranted] = useState<number | null>(null);
  const grantKey = useRef<{ points: number; reason: string; id: string } | null>(null);

  const pointsValue = Number(pointsInput);
  const trimmedReason = reason.trim();
  const validPoints = /^\d+$/.test(pointsInput) && pointsValue >= 1 && pointsValue <= 1_000_000;
  const canReview = validPoints && trimmedReason.length >= 3;

  function review() {
    if (!canReview) return;
    grant.reset();
    setGranted(null);
    if (grantKey.current?.points !== pointsValue || grantKey.current.reason !== trimmedReason) {
      grantKey.current = { points: pointsValue, reason: trimmedReason, id: newRequestId() };
    }
    setDraft({ request_id: grantKey.current.id, points: pointsValue, reason: trimmedReason });
  }

  function confirm() {
    if (!draft) return;
    grant.mutate(draft, {
      onSuccess: () => {
        grantKey.current = null;
        setGranted(draft.points);
        setDraft(null);
        setPointsInput('');
        setReason('');
      },
      onError: (error) => {
        if (isAxiosError(error) && error.response?.status === 409) {
          grantKey.current = null;
          setDraft(null);
        }
      },
    });
  }

  function cancel() {
    setDraft(null);
    grant.reset();
  }

  return (
    <AdminPanel
      title="Add reward points"
      description="Update this agent’s reward points with an audit reason (super admin only)."
    >
      {granted !== null ? (
        <InlineNotice tone="success">
          Added {number.format(granted)} reward points to {agent.full_name}. Current cycle and lifetime points updated.
        </InlineNotice>
      ) : null}
      {grant.isError ? (
        <InlineNotice tone="error">
          {getErrorMessage(grant.error, 'Could not add reward points. Try again.')}
        </InlineNotice>
      ) : null}
      {draft ? (
        <>
          <InlineNotice>
            Add {number.format(draft.points)} reward points to {agent.full_name} ({agent.agent_code})? Reason: “{draft.reason}”
          </InlineNotice>
          <View style={styles.actions}>
            <AdminAction label="Cancel" onPress={cancel} disabled={grant.isPending} />
            <AdminAction label={grant.isPending ? 'Adding…' : 'Confirm points'} onPress={confirm} disabled={grant.isPending} primary />
          </View>
        </>
      ) : (
        <>
          <FormField
            label="Points to add"
            value={pointsInput}
            onChangeText={setPointsInput}
            placeholder="1–10,00,000"
            keyboardType="number-pad"
            maxLength={7}
            editable={!grant.isPending}
            compact
          />
          {pointsInput && !validPoints ? (
            <Text style={[styles.meta, { color: colors.red }]}>Enter a whole number from 1 to 10,00,000.</Text>
          ) : null}
          <FormField
            label="Audit reason"
            value={reason}
            onChangeText={setReason}
            placeholder="For example, treatment bonus or adjustment"
            maxLength={255}
            editable={!grant.isPending}
            compact
          />
          <View style={styles.actions}>
            <AdminAction label="Review points" onPress={review} disabled={!canReview || grant.isPending} primary />
          </View>
        </>
      )}
    </AdminPanel>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const colors = useAppColors();
  return (
    <View style={[styles.fact, { borderColor: colors.line, backgroundColor: colors.subtle }]}>
      <Text style={[styles.meta, { color: colors.inkMuted }]}>{label}</Text>
      <Text style={[styles.factValue, { color: colors.ink }]}>{value}</Text>
    </View>
  );
}

function HistoryRow({ row }: { row: PointResetRecord }) {
  const colors = useAppColors();
  const title = row.kind === 'automatic'
    ? `Automatic reset · ${cyclesCompleted(row.completed_cycles)}`
    : row.completed_cycles > 0
      ? `Cycle reset by ${row.actor_name ?? 'an admin'} · ${cyclesCompleted(row.completed_cycles)}`
      : `Early reset by ${row.actor_name ?? 'an admin'}`;
  return (
    <View style={[styles.historyRow, { borderTopColor: colors.line }]}>
      <Text style={[styles.name, { color: colors.ink }]}>{title}</Text>
      <Text style={[styles.meta, { color: colors.inkMuted }]}>
        Cycle points {points(row.before_hundredths)} → {points(row.after_hundredths)} · {when.format(new Date(row.created_at))}
      </Text>
      {row.reason ? <Text style={[styles.body, { color: colors.ink }]}>“{row.reason}”</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.lg },
  listColumn: { flexGrow: 1, flexShrink: 1, flexBasis: 340, minWidth: 0 },
  detailColumn: { flexGrow: 1.4, flexShrink: 1, flexBasis: 460, minWidth: 0 },
  stack: { gap: Space.lg },
  rows: { gap: Space.sm },
  row: { borderWidth: 1, borderRadius: Radius.control, padding: Space.md, gap: Space.sm },
  rowHead: { gap: 2 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
  rowName: { flexShrink: 1, minWidth: 0 },
  name: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 17 },
  rowPoints: { fontSize: 14, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm },
  hero: { borderRadius: Radius.panel, padding: Space.xl, gap: Space.sm },
  heroLabel: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  heroValue: { fontSize: 34, lineHeight: 40, fontWeight: '800', fontVariant: ['tabular-nums'], letterSpacing: -0.6 },
  heroOf: { fontSize: 14, fontWeight: '600', letterSpacing: 0 },
  heroNote: { fontSize: 13, lineHeight: 19 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.md },
  fact: { flexGrow: 1, flexBasis: 140, borderWidth: 1, borderRadius: Radius.control, padding: Space.md, gap: 2 },
  factValue: { fontSize: 18, lineHeight: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  resetBox: { borderTopWidth: 1, paddingTop: Space.lg, gap: Space.md },
  subheading: { fontSize: 15, lineHeight: 21, fontWeight: '700' },
  body: { fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
  historyRow: { borderTopWidth: 1, paddingTop: Space.md, gap: Space.xs },
});
