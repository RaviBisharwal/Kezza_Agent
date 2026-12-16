import { router } from 'expo-router';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { AppHeader } from '@/components/AppHeader';
import { QuickActions } from '@/components/QuickActions';
import { RefreshNotice } from '@/components/RefreshNotice';
import { Reveal } from '@/components/Reveal';
import { Card, Screen } from '@/components/Screen';
import { Skeleton } from '@/components/Skeleton';
import { StatTile } from '@/components/StatTile';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useAppointmentClock, useAppointments, usePatientDashboard, usePatientInvitation } from '@/features/patient/hooks';
import { AppointmentSummary, formatPoints, PatientActivityList, PatientBalance, PatientError, PatientLoading } from '@/features/patient/PatientUI';
import { useManualRefresh } from '@/lib/refresh';
import { useAuthStore } from '@/store/auth-store';

const visitsRoute = '/(patient)/patient/appointments';
const walletRoute = '/(patient)/patient/wallet';
const referRoute = '/(patient)/patient/refer';

function greeting(now: number) {
  const hour = new Date(now).getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export default function PatientHome() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const name = useAuthStore((state) => state.user?.fullName);
  const dashboard = usePatientDashboard();
  const invitation = usePatientInvitation();
  const appointments = useAppointments(true);
  const { refreshing, refresh } = useManualRefresh([dashboard, invitation, appointments]);
  const now = useAppointmentClock();
  const upcoming = appointments.data?.filter((item) => (
    item.status !== 'completed' && item.status !== 'cancelled' && Date.parse(item.starts_at) >= now
  )).sort((first, second) => Date.parse(first.starts_at) - Date.parse(second.starts_at))[0];
  const branch = dashboard.data?.preferred_branch;

  return (
    <Screen refreshControl={
      <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.tealDark} />
    }>
      <AppHeader action={{ icon: 'bell', label: 'Wallet activity', onPress: () => router.navigate(walletRoute) }} />
      <RefreshNotice failed={[dashboard.isRefetchError, invitation.isRefetchError, appointments.isRefetchError]} />
      <Reveal offset={8}>
        <View style={styles.greeting}>
          <View aria-hidden style={styles.avatar}><Text style={styles.avatarText}>{name?.trim().charAt(0).toUpperCase() || 'K'}</Text></View>
          <View style={styles.greetingCopy}>
            <Text style={styles.muted}>{greeting(now)},</Text>
            <Text accessibilityRole="header" style={styles.name} numberOfLines={1}>{name ?? 'Kezza patient'}</Text>
            <Text style={styles.member} numberOfLines={1}>Patient · Kezza Member{branch ? ` · ${branch}` : ''}</Text>
          </View>
        </View>
      </Reveal>

      {dashboard.isLoading ? <PatientLoading label="Loading your wallet…" /> : null}
      {dashboard.isLoadingError ? <PatientError error={dashboard.error} onRetry={() => void dashboard.refetch()} /> : null}
      {dashboard.data ? (
        <Reveal delay={40} style={styles.group}>
          <PatientBalance
            points={dashboard.data.total_points}
            credit={dashboard.data.credit_minor_units}
            currency={dashboard.data.currency}
            onOpen={() => router.navigate(walletRoute)}
          />
          <View style={styles.statRow}>
            <StatTile compact icon="coins" tone="gold" label="Total earned" value={formatPoints(dashboard.data.earned_points)} />
            <StatTile compact icon="gift" tone="red" label="Total redeemed" value={formatPoints(dashboard.data.redeemed_points)} />
            <StatTile compact icon="users" tone="green" label="Friends joined" value={invitation.data ? formatPoints(invitation.data.successful_signups) : '—'} />
          </View>
        </Reveal>
      ) : null}

      <Reveal delay={80}>
        <QuickActions actions={[
          { key: 'book', label: 'Book Consultation', icon: 'calendar', onPress: () => router.navigate(visitsRoute) },
          { key: 'refer', label: 'Refer a Friend', icon: 'user-plus', onPress: () => router.navigate(referRoute) },
          { key: 'wallet', label: 'My Wallet', icon: 'wallet', onPress: () => router.navigate(walletRoute) },
        ]} />
      </Reveal>

      <Reveal delay={120} style={styles.group}>
        <View style={styles.sectionHeader}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Upcoming Appointment</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="View all appointments" hitSlop={10} onPress={() => router.navigate(visitsRoute)}>
            {({ pressed }) => <Text style={[styles.link, pressed && styles.linkPressed]}>View All</Text>}
          </Pressable>
        </View>
        <Card>
          {appointments.isLoading ? (
            <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading appointments…" style={styles.group}>
              <Skeleton width="55%" height={14} />
              <Skeleton width="35%" height={12} />
              <Skeleton width="70%" height={12} />
            </View>
          ) : null}
          {appointments.isLoadingError ? <PatientError error={appointments.error} onRetry={() => void appointments.refetch()} /> : null}
          {appointments.data ? upcoming
            ? <AppointmentSummary appointment={upcoming} />
            : <Text style={styles.muted}>No upcoming appointments. Book a consultation to see it here.</Text> : null}
        </Card>
      </Reveal>

      {dashboard.data ? <PatientActivityList entries={dashboard.data.recent_activity} title="Recent activity" /> : null}
    </Screen>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    greeting: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    greetingCopy: { flex: 1, gap: 2, minWidth: 0 },
    avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.softTeal, borderWidth: 2, borderColor: colors.surface, alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 8px rgba(18, 48, 68, 0.12)' },
    avatarText: { color: colors.tealDark, fontWeight: '800', fontSize: 21 },
    name: { color: colors.ink, fontWeight: '800', fontSize: 20, lineHeight: 25 },
    member: { color: colors.inkMuted, fontSize: 12, lineHeight: 16 },
    muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 18 },
    sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
    sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
    link: { color: colors.tealDark, fontSize: 13, fontWeight: '700' },
    linkPressed: { opacity: 0.6 },
    group: { gap: Space.sm },
    statRow: { flexDirection: 'row', gap: Space.sm },
  });
}
