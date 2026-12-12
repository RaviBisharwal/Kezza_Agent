import { StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { CoinCard } from '@/components/CoinCard';
import { Icon } from '@/components/Icon';
import { Skeleton } from '@/components/Skeleton';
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

const slotDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const slotTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });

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
  return (
    <Card style={styles.loading}>
      <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.grow}>
        <Skeleton width="38%" height={12} />
        <Skeleton width="64%" height={24} />
        <Skeleton width="52%" height={12} />
      </View>
    </Card>
  );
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
  return (
    <CoinCard
      title="Your Kezza Coins"
      value={formatPoints(points)}
      caption={`${formatMoney(credit, currency)} treatment credit`}
      onPress={onOpen}
      actionLabel="Opens your wallet"
    />
  );
}

const activityLabels: Record<string, string> = {
  treatment_reward: 'Treatment reward',
  redemption: 'Used on a clinic bill',
  redemption_reversal: 'Coins returned',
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
          <View aria-hidden style={[styles.entryIcon, { backgroundColor: entry.points < 0 ? colors.redSoft : colors.greenSoft }]}>
            <Icon name={entry.points < 0 ? 'arrow-up-right' : 'arrow-down-left'} size={16} color={entry.points < 0 ? colors.danger : colors.success} />
          </View>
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
  const start = new Date(appointment.starts_at);
  const valid = !Number.isNaN(start.getTime());
  return (
    <View style={styles.appointment}>
      <View style={styles.row}>
        <View aria-hidden style={styles.doctorIcon}><Icon name="stethoscope" size={22} color={colors.tealDark} /></View>
        <View style={styles.grow}>
          <Text style={styles.entryTitle}>{appointment.doctor_name}</Text>
          <Text style={styles.muted}>{appointment.specialization} · {appointment.branch_name}</Text>
        </View>
        <Text style={[styles.badge, { backgroundColor, color }]}>{appointment.status}</Text>
      </View>
      {valid ? (
        <View style={styles.when}>
          <View style={styles.whenItem}><Icon name="calendar" size={14} color={colors.inkMuted} /><Text style={styles.whenText}>{slotDay.format(start)}</Text></View>
          <View style={styles.whenItem}><Icon name="clock" size={14} color={colors.inkMuted} /><Text style={styles.whenText}>{slotTime.format(start)} IST</Text></View>
        </View>
      ) : <Text style={styles.muted}>Schedule unavailable</Text>}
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
    entryIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
    appointment: { gap: Space.md },
    doctorIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    when: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.lg, paddingTop: Space.sm, borderTopWidth: 1, borderTopColor: colors.line },
    whenItem: { flexDirection: 'row', alignItems: 'center', gap: Space.xs + 2 },
    whenText: { color: colors.ink, fontSize: 13, fontWeight: '600' },
    loading: { paddingVertical: Space.lg },
    badge: { textTransform: 'capitalize', fontSize: 11, fontWeight: '700', paddingHorizontal: Space.sm, paddingVertical: Space.xs, borderRadius: Radius.control },
  });
}
