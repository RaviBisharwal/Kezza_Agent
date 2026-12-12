import { router, useLocalSearchParams } from 'expo-router';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, InlineNotice } from '@/components/Button';
import { clearPatientInvitation, isPatientInvitation, rememberPatientInvitation } from '@/features/patient/invitation';
import { sessionHome, useAuthStore } from '@/store/auth-store';

export default function PatientInviteScreen() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const role = useAuthStore((state) => state.user?.role);
  const valid = isPatientInvitation(code);
  return (
    <AuthLayout title="Kezza invitation" description={valid && !role ? 'Verify your mobile number to create a patient account.' : undefined}>
      {role ? <InlineNotice>This invitation works when creating a new patient account.</InlineNotice> : null}
      {!role && !valid ? <InlineNotice tone="error">This invitation link is incomplete.</InlineNotice> : null}
      <Button onPress={() => {
        clearPatientInvitation();
        if (valid && !role) rememberPatientInvitation(code);
        router.replace(sessionHome[role ?? 'guest']);
      }}>{role ? 'Go to your account' : 'Continue to sign in'}</Button>
    </AuthLayout>
  );
}
