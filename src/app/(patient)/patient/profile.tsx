import { useState } from 'react';
import { router } from 'expo-router';
import { Text } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { useAppColors } from '@/constants/theme';
import { useClinicSchedulingAccess, usePatientDashboard } from '@/features/patient/hooks';
import { getErrorMessage } from '@/lib/errors';
import { useAuthStore } from '@/store/auth-store';

export default function PatientProfileScreen() {
  const colors = useAppColors();
  const dashboard = usePatientDashboard();
  const clinicScheduling = useClinicSchedulingAccess();
  const user = useAuthStore((state) => state.user);
  const signOut = useAuthStore((state) => state.signOut);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textStyle = { color: colors.inkMuted, fontSize: 14, lineHeight: 20 };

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
      <PageHeading title="My profile" />
      <Card>
        <Text accessibilityRole="header" style={{ color: colors.ink, fontWeight: '700', fontSize: 17 }}>{user?.fullName}</Text>
        <Text style={textStyle}>{user?.phone}</Text>
        {user?.email ? <Text style={textStyle}>{user.email}</Text> : null}
        {dashboard.data?.preferred_branch ? <Text style={textStyle}>Preferred clinic · {dashboard.data.preferred_branch}</Text> : null}
      </Card>
      {clinicScheduling.data ? <Button variant="secondary" icon="forward" onPress={() => router.navigate('/clinical')}>Clinic scheduling</Button> : null}
      {confirming ? (
        <Card>
          <Text style={textStyle}>You’ll need to verify your mobile number to sign in again.</Text>
          {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
          <Button loading={busy} onPress={() => void submitSignOut()}>Confirm sign out</Button>
          <Button variant="quiet" disabled={busy} onPress={() => setConfirming(false)}>Cancel</Button>
        </Card>
      ) : <Button variant="secondary" onPress={() => setConfirming(true)}>Sign out</Button>}
    </Screen>
  );
}
