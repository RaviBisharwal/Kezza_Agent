import { useState } from 'react';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { usePatientDashboard, useClinicSchedulingAccess } from '@/features/patient/hooks';
import { AppearanceSettings } from '@/features/profile/AppearanceSettings';
import { DeleteAccountButton } from '@/features/profile/DeleteAccount';
import { getErrorMessage } from '@/lib/errors';
import { formatIndianPhone } from '@/lib/phone';
import { useAuthStore } from '@/store/auth-store';

export default function PatientProfileScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const dashboard = usePatientDashboard();
  const clinicScheduling = useClinicSchedulingAccess();
  const user = useAuthStore((state) => state.user);
  const signOut = useAuthStore((state) => state.signOut);
  const chooseApp = useAuthStore((state) => state.chooseApp);
  // A referral partner who also holds a patient wallet can switch back to the partner app.
  const isPartner = user?.role === 'agent';
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const details: { icon: IconName; label: string; value: string }[] = [
    ...(user?.phone ? [{ icon: 'phone' as const, label: 'Mobile number', value: formatIndianPhone(user.phone) }] : []),
    ...(user?.email ? [{ icon: 'mail' as const, label: 'Email', value: user.email }] : []),
    ...(dashboard.data?.preferred_branch ? [{ icon: 'map-pin' as const, label: 'Preferred clinic', value: dashboard.data.preferred_branch }] : []),
  ];

  async function submitSignOut() {
    setBusy(true);
    setError('');
    try {
      await signOut();
    } catch (caught) {
      setBusy(false);
      setError(getErrorMessage(caught, 'Could not sign out. Please try again.'));
    }
  }

  return (
    <Screen>
      <PageHeading title="My Profile" />
      <Card style={styles.identity}>
        <View aria-hidden style={styles.avatar}><Text style={styles.avatarText}>{user?.fullName?.trim().charAt(0).toUpperCase() || 'K'}</Text></View>
        <View style={styles.grow}>
          <Text accessibilityRole="header" style={styles.name}>{user?.fullName}</Text>
          <Text style={styles.text}>{isPartner ? 'Patient · Referral partner' : 'Patient · Kezza Member'}</Text>
        </View>
      </Card>
      {details.length ? (
        <Card>
          {details.map((detail, index) => (
            <View key={detail.label} accessible accessibilityLabel={`${detail.label}: ${detail.value}`} style={[styles.detail, index > 0 && styles.divided]}>
              <View aria-hidden style={styles.detailIcon}><Icon name={detail.icon} size={16} color={colors.tealDark} /></View>
              <View style={styles.grow}>
                <Text style={styles.detailLabel}>{detail.label}</Text>
                <Text style={styles.detailValue}>{detail.value}</Text>
              </View>
            </View>
          ))}
        </Card>
      ) : null}
      {isPartner ? <Button variant="secondary" icon="forward" onPress={() => void chooseApp('agent')}>Open partner app</Button> : null}
      {clinicScheduling.data ? <Button variant="secondary" icon="forward" onPress={() => router.navigate('/clinical')}>Clinic scheduling</Button> : null}
      <AppearanceSettings />
      {confirming ? (
        <Card>
          <Text style={styles.text}>You’ll need to verify your mobile number to sign in again.</Text>
          {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
          <Button loading={busy} onPress={() => void submitSignOut()}>Confirm sign out</Button>
          <Button variant="quiet" disabled={busy} onPress={() => setConfirming(false)}>Cancel</Button>
        </Card>
      ) : <Button variant="secondary" onPress={() => setConfirming(true)}>Sign out</Button>}
      <DeleteAccountButton />
    </Screen>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    identity: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    avatar: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    avatarText: { color: colors.tealDark, fontSize: 22, fontWeight: '800' },
    grow: { flex: 1, minWidth: 0, gap: 2 },
    name: { color: colors.ink, fontSize: 18, fontWeight: '800' },
    text: { color: colors.inkMuted, fontSize: 14, lineHeight: 20 },
    detail: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    divided: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: Space.md },
    detailIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    detailLabel: { color: colors.inkMuted, fontSize: 12, fontWeight: '600' },
    detailValue: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  });
}
