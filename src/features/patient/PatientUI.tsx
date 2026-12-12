import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Card } from '@/components/Screen';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { formatDate, formatMoney } from '@/lib/format';
import type { Appointment, PatientActivity } from './types';

const count = new Intl.NumberFormat('en-IN');
const scheduleDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function formatPoints(value: number) {
  return count.format(value);
}

export function formatSlot(startsAt: string) {
  const time = new Date(startsAt);
  return Number.isNaN(time.getTime()) ? 'Schedule unavailable' : scheduleDate.format(time);
}

export function PatientLoading({ label }: { label: string }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return <Card style={styles.row}><ActivityIndicator color={colors.tealDark} /><Text style={styles.muted}>{label}</Text></Card>;
}

export function PatientError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <>
      <InlineNotice tone="error">{getErrorMessage(error, 'Could not load this information.')}</InlineNotice>
      <Button variant="secondary" onPress={onRetry}>Try again</Button>
    </>
  );
}

export function PatientBalance({ points, credit, currency, onOpen }: {
  points: number;
  credit: number;
  currency: string;
  onOpen?: () => void;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <Card style={styles.balanceCard}>
      <View style={styles.row}>
        <View aria-hidden style={styles.coin}><Text style={styles.coinMark}>K</Text></View>
        <View style={styles.balanceText}>
          <Text style={styles.onBalance}>Available Kezza Coins</Text>
          <Text style={styles.balanceNumber}>{formatPoints(points)}</Text>
          <Text style={styles.onBalance}>{formatMoney(credit, currency)} treatment credit</Text>
        </View>
      </View>
      {onOpen ? <Button variant="secondary" icon="forward" onPress={onOpen}>View wallet</Button> : null}
    </Card>
  );
}

const activityLabels: Record<string, string> = {
  treatment_reward: 'Treatment reward',
  redemption: 'Reward redemption',
  manual_adjustment: 'Clinic adjustment',
  refund_reversal: 'Refund reversal',
};

export function PatientActivityList({ entries, title = 'Coin activity' }: {
  entries: PatientActivity[];
  title?: string;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {entries.length === 0 ? <Text style={styles.muted}>Wallet activity will appear here.</Text> : entries.map((entry) => (
        <View key={entry.id} style={[styles.row, styles.entry]}>
          <View style={styles.grow}>
            <Text style={styles.entryTitle}>{Object.hasOwn(activityLabels, entry.event_type) ? activityLabels[entry.event_type] : 'Wallet transaction'}</Text>
            {entry.created_at ? <Text style={styles.muted}>{formatDate(entry.created_at)}</Text> : null}
          </View>
          <Text style={[styles.entryTitle, { color: entry.points < 0 ? colors.red : colors.green }]}>
            {entry.points > 0 ? '+' : ''}{formatPoints(entry.points)}
          </Text>
        </View>
      ))}
    </Card>
  );
}

export function AppointmentSummary({ appointment }: { appointment: Appointment }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const cancelled = appointment.status === 'cancelled';
  const confirmed = appointment.status === 'confirmed';
  const backgroundColor = confirmed ? colors.greenSoft : cancelled ? colors.redSoft : colors.softTeal;
  const color = confirmed ? colors.green : cancelled ? colors.red : colors.tealDark;
  return (
    <View style={styles.row}>
      <View style={styles.grow}>
        <Text style={styles.entryTitle}>{appointment.doctor_name}</Text>
        <Text style={styles.muted}>{appointment.specialization} · {appointment.branch_name}</Text>
        <Text style={styles.muted}>{formatSlot(appointment.starts_at)} IST</Text>
      </View>
      <Text style={[styles.badge, { backgroundColor, color }]}>{appointment.status}</Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    grow: { flex: 1, minWidth: 0, gap: Space.xs },
    muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
    title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
    entryTitle: { color: colors.ink, fontSize: 14, fontWeight: '700' },
    entry: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: Space.md },
    balanceCard: { backgroundColor: colors.sidebar, borderColor: colors.sidebarLine, borderRadius: Radius.panel + 4 },
    balanceText: { flex: 1, gap: Space.xs, minWidth: 0 },
    balanceNumber: { color: colors.sidebarInk, fontSize: 31, fontWeight: '800', fontVariant: ['tabular-nums'] },
    onBalance: { color: colors.sidebarInk, fontSize: 13 },
    coin: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#E7BE5C', borderWidth: 2, borderColor: '#F5DB8A', alignItems: 'center', justifyContent: 'center' },
    coinMark: { color: '#432A0B', fontSize: 22, fontWeight: '800' },
    badge: { textTransform: 'capitalize', fontSize: 11, fontWeight: '700', paddingHorizontal: Space.sm, paddingVertical: Space.xs, borderRadius: Radius.control },
  });
}
