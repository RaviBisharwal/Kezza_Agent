import { router } from 'expo-router';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { KezzaBrand } from '@/components/KezzaBrand';
import { Reveal } from '@/components/Reveal';
import { Card, Screen } from '@/components/Screen';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useAppointmentClock, useAppointments, usePatientDashboard } from '@/features/patient/hooks';
import { AppointmentSummary, formatPoints, PatientActivityList, PatientBalance, PatientError, PatientLoading } from '@/features/patient/PatientUI';
import { useAuthStore } from '@/store/auth-store';

const visitsRoute = '/(patient)/patient/appointments';
const walletRoute = '/(patient)/patient/wallet';

export default function PatientHome() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const name = useAuthStore((state) => state.user?.fullName);
  const dashboard = usePatientDashboard();
  const appointments = useAppointments(true);
  const now = useAppointmentClock();
  const upcoming = appointments.data?.filter((item) => (
    item.status !== 'completed' && item.status !== 'cancelled' && Date.parse(item.starts_at) >= now
  )).sort((first, second) => Date.parse(first.starts_at) - Date.parse(second.starts_at))[0];

  function refresh() {
    void dashboard.refetch();
    void appointments.refetch();
  }

  return (
    <Screen refreshControl={
      <RefreshControl refreshing={dashboard.isRefetching || appointments.isRefetching} onRefresh={refresh} tintColor={colors.tealDark} />
    }>
      <Reveal offset={8}>
        <View style={styles.brand}><KezzaBrand compact /></View>
        <View style={styles.greeting}>
          <View aria-hidden style={styles.avatar}><Text style={styles.avatarText}>{name?.trim().charAt(0).toUpperCase()}</Text></View>
          <View style={styles.greetingCopy}>
            <Text style={styles.muted}>Welcome back</Text>
            <Text accessibilityRole="header" style={styles.name}>{name ?? 'Kezza patient'}</Text>
            {dashboard.data?.preferred_branch ? <Text style={styles.muted}>{dashboard.data.preferred_branch}</Text> : null}
          </View>
        </View>
      </Reveal>
      {dashboard.isLoading ? <PatientLoading label="Loading your wallet…" /> : null}
      {dashboard.isError ? <PatientError error={dashboard.error} onRetry={() => void dashboard.refetch()} /> : null}
      {dashboard.data ? (
        <Reveal delay={40}>
          <View style={styles.group}>
            <PatientBalance
              points={dashboard.data.total_points}
              credit={dashboard.data.credit_minor_units}
              currency={dashboard.data.currency}
              onOpen={() => router.navigate(walletRoute)}
            />
            <View style={styles.statRow}>
              <Card style={styles.stat}><Text style={styles.muted}>Coins earned</Text><Text style={styles.statValue}>{formatPoints(dashboard.data.earned_points)}</Text></Card>
              <Card style={styles.stat}><Text style={styles.muted}>Coins redeemed</Text><Text style={styles.statValue}>{formatPoints(dashboard.data.redeemed_points)}</Text></Card>
            </View>
          </View>
        </Reveal>
      ) : null}
      <View style={styles.group}>
        <Button icon="add" onPress={() => router.navigate(visitsRoute)}>Book consultation</Button>
        <Button variant="soft" onPress={() => router.navigate('/(patient)/patient/refer')}>Refer a friend</Button>
      </View>
      <Card>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Upcoming appointment</Text>
        {appointments.isLoading ? <Text style={styles.muted}>Loading appointments…</Text> : null}
        {appointments.isError ? <PatientError error={appointments.error} onRetry={() => void appointments.refetch()} /> : null}
        {appointments.data ? upcoming
          ? <AppointmentSummary appointment={upcoming} />
          : <Text style={styles.muted}>No upcoming appointments.</Text> : null}
        <Button variant="quiet" icon="forward" onPress={() => router.navigate(visitsRoute)}>View appointments</Button>
      </Card>
      {dashboard.data ? <PatientActivityList entries={dashboard.data.recent_activity} title="Recent wallet activity" /> : null}
    </Screen>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    brand: { alignSelf: 'center', marginBottom: Space.lg },
    greeting: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    greetingCopy: { flex: 1, gap: Space.xs, minWidth: 0 },
    avatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.softTeal, alignItems: 'center', justifyContent: 'center' },
    avatarText: { color: colors.tealDark, fontWeight: '800', fontSize: 19 },
    name: { color: colors.ink, fontWeight: '800', fontSize: 20 },
    muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 18 },
    sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
    group: { gap: Space.sm },
    statRow: { flexDirection: 'row', gap: Space.sm },
    stat: { flex: 1, minWidth: 0, padding: Space.md, gap: Space.xs },
    statValue: { color: colors.ink, fontWeight: '800', fontSize: 19, fontVariant: ['tabular-nums'] },
  });
}
