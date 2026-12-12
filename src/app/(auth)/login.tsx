import { useState } from 'react';
import { router } from 'expo-router';
import { Image, Linking, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { AuthLayout } from '@/components/AuthLayout';
import { Space, useAppColors } from '@/constants/theme';
import { useAuthSubmission, useRequestOtp } from '@/features/auth/hooks';
import { beginPhoneVerification } from '@/features/auth/registration-proof';
import { getErrorMessage } from '@/lib/errors';
import { isIndianMobile, MOBILE_LENGTH_ERROR, toE164, useIndianMobileInput } from '@/lib/phone';

const CLINIC_TERMS = 'https://www.kezza.co.in/terms.html';

export default function LoginScreen() {
  const colors = useAppColors();
  const { number: phone, hasExtraDigits, update: updatePhone } = useIndianMobileInput();
  const [error, setError] = useState('');
  const requestOtp = useRequestOtp();
  const submission = useAuthSubmission();

  function handlePhoneChange(value: string) {
    updatePhone(value);
    if (error) setError('');
  }

  function submit() {
    setError('');
    if (hasExtraDigits) return;
    if (!isIndianMobile(phone)) { setError('Enter a valid 10-digit Indian mobile number.'); return; }
    void submission.run(async () => {
      try {
        const phoneE164 = toE164(phone);
        const result = await requestOtp.mutateAsync(phoneE164);
        beginPhoneVerification(phoneE164, result.resend_after_seconds ?? 60);
        router.push('/(auth)/verify');
      } catch (caught) { setError(getErrorMessage(caught, 'We could not send the verification code.')); }
    });
  }

  return (
    <AuthLayout
      title="Welcome to Kezza Healthcare"
      description="Book clinic visits, view your Kezza Coins and manage referrals."
      illustration={<Image source={require('@/assets/welcome-clinician.jpg')} style={styles.illustration} resizeMode="cover" accessible={false} />}
    >
      <FormField
        label="Mobile number"
        value={phone}
        onChangeText={handlePhoneChange}
        placeholder="9876543210"
        keyboardType="number-pad"
        autoComplete="tel-national"
        prefix="+91"
      />
      {hasExtraDigits ? <InlineNotice tone="error">{MOBILE_LENGTH_ERROR}</InlineNotice> : null}
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <Button onPress={submit} loading={submission.pending} disabled={hasExtraDigits} icon="forward">Continue with mobile number</Button>
      <Text style={[styles.legal, { color: colors.inkMuted }]}>
        View Kezza’s{' '}
        <Text accessibilityRole="link" style={{ color: colors.tealDark, textDecorationLine: 'underline' }} onPress={() => {
          void Linking.openURL(CLINIC_TERMS).catch(() => setError('Could not open the clinic policies.'));
        }}>Terms and Privacy Policy</Text>
      </Text>
      <View style={[styles.roleSwitch, { borderTopColor: colors.line }]}>
        <Button variant="quiet" disabled={submission.pending} onPress={() => router.push('/(auth)/admin-login')}>
          Administrator sign in
        </Button>
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  illustration: { width: '100%', aspectRatio: 3 },
  roleSwitch: { borderTopWidth: 1, paddingTop: Space.sm },
  legal: { textAlign: 'center', fontSize: 12, lineHeight: 18 },
});
