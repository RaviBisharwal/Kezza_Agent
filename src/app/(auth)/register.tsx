import { useState } from 'react';
import { Redirect, router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { AuthLayout } from '@/components/AuthLayout';
import { useAppColors, type ThemeColors } from '@/constants/theme';
import { useAuthSubmission, useRegisterAccount } from '@/features/auth/hooks';
import { allowedRegistrationRoles, clearPhoneVerification, pendingVerificationPhone, readRegistrationToken } from '@/features/auth/registration-proof';
import type { RegistrationRole } from '@/features/auth/types';
import { clearPatientInvitation, readPatientInvitation } from '@/features/patient/invitation';
import { getErrorMessage } from '@/lib/errors';
import { isIndianE164 } from '@/lib/phone';
import { sessionHome, useAuthStore } from '@/store/auth-store';

export default function RegisterScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const phone = pendingVerificationPhone();
  const roles = allowedRegistrationRoles();
  const registrationToken = readRegistrationToken(phone);
  const [name, setName] = useState('');
  const [role, setRole] = useState<RegistrationRole>(() => roles.includes('patient') ? 'patient' : 'agent');
  const [referralCode, setReferralCode] = useState('');
  const [invitation, setInvitation] = useState(readPatientInvitation);
  const [error, setError] = useState('');
  const registration = useRegisterAccount();
  const submission = useAuthSubmission();

  if (!isIndianE164(phone) || !registrationToken || roles.length === 0) return <Redirect href="/(auth)/login" />;

  function submit() {
    setError('');
    if (name.trim().length < 2) { setError('Enter your full name to continue.'); return; }
    if (!registrationToken) { setError('Your verification has expired. Go back and verify your mobile number again.'); return; }
    void submission.run(async () => {
      try {
        const result = await registration.mutateAsync({
          phone_e164: phone, full_name: name.trim(), role, registration_token: registrationToken,
          referral_code: referralCode.trim() || undefined,
          patient_invitation_code: role === 'patient' ? invitation ?? undefined : undefined,
        });
        const user = result.user;
        if (user?.role !== role) { setError('Kezza could not create an account for this number. Contact support.'); return; }
        await useAuthStore.getState().signIn(result.access_token, user);
        clearPatientInvitation();
        clearPhoneVerification();
        router.replace(sessionHome[user.role]);
      } catch (caught) { setError(getErrorMessage(caught, 'We could not create your account.')); }
      finally { registration.reset(); }
    });
  }

  return (
    <AuthLayout title="Create your account" description="Your mobile number is verified. Add your name to finish signing up." backLabel="Verify number">
      {roles.length > 1 ? <View style={styles.roles}>
        {roles.map((choice) => (
          <View key={choice} style={styles.role}>
            <Button variant={choice === role ? 'primary' : 'secondary'} onPress={() => { setRole(choice); setError(''); }}>
              {choice === 'patient' ? 'Patient' : 'Referral partner'}
            </Button>
          </View>
        ))}
      </View> : null}
      <FormField label="Full name" value={name} onChangeText={setName} placeholder="Enter your full name" autoCapitalize="words" maxLength={150} />
      <FormField label="Referral code (optional)" value={referralCode} onChangeText={setReferralCode} placeholder="AGT-XXXXXX" autoCapitalize="characters" maxLength={40} />
      {invitation && role === 'patient' ? <Button variant="quiet" onPress={() => { clearPatientInvitation(); setInvitation(null); setError(''); }}>Remove patient invitation</Button> : null}
      <Text style={styles.note}>Verified mobile number ends in {phone.slice(-4)}.</Text>
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <Button onPress={submit} loading={submission.pending}>Create account</Button>
    </AuthLayout>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  role: { flexGrow: 1, flexBasis: 130 },
  note: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
}); }
