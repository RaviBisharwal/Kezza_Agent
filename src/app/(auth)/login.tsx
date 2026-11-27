import { useState } from 'react';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { FormField } from '@/components/FormField';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { useAuthSubmission, useRequestOtp } from '@/features/auth/hooks';
import { getErrorMessage } from '@/lib/errors';
import { isIndianMobile, MOBILE_LENGTH_ERROR, toE164, useIndianMobileInput } from '@/lib/phone';

export default function LoginScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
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
        await requestOtp.mutateAsync(phoneE164);
        router.push({ pathname: '/(auth)/verify', params: { phone: phoneE164 } });
      } catch (caught) { setError(getErrorMessage(caught, 'We could not send the verification code.')); }
    });
  }

  return (
    <Screen>
      <View style={styles.brand}><View style={styles.mark}><Text style={styles.markText}>K</Text></View><Text style={styles.brandName}>KEZZA <Text style={styles.brandAccent}>AGENT</Text></Text></View>
      <PageHeading eyebrow="Agent workspace" title="Welcome back" subtitle="Sign in to manage patient referrals and follow up with confidence." />
      <Card>
        <Text style={styles.cardTitle}>Secure sign in</Text>
        <Text style={styles.body}>We’ll send a one-time verification code to your mobile number.</Text>
        <FormField
          label="Mobile number"
          value={phone}
          onChangeText={handlePhoneChange}
          placeholder="9876543210"
          keyboardType="number-pad"
          prefix="+91"
        />
        <Text style={styles.helper}>Enter your 10-digit mobile number.</Text>
        {hasExtraDigits ? <InlineNotice tone="error">{MOBILE_LENGTH_ERROR}</InlineNotice> : null}
        {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        <Button onPress={submit} loading={submission.pending} disabled={hasExtraDigits}>Continue with OTP</Button>
      </Card>

      <View style={styles.adminDivider}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>MANAGEMENT</Text>
        <View style={styles.dividerLine} />
      </View>

      <Button
        variant="secondary"
        disabled={submission.pending}
        onPress={() => router.push('/(auth)/admin-login')}
      >
        Sign in as Administrator
      </Button>

      <Text style={styles.footnote}>Agent & Administrator workspaces · Secure session management.</Text>
    </Screen>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: Space.md, marginTop: Space.xxl, marginBottom: Space.md },
  mark: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.teal, alignItems: 'center', justifyContent: 'center' },
  markText: { color: colors.onTeal, fontSize: 25, fontWeight: '900' },
  brandName: { color: colors.ink, fontSize: 15, letterSpacing: 1.3, fontWeight: '900' },
  brandAccent: { color: colors.teal },
  cardTitle: { fontSize: 19, fontWeight: '800', color: colors.ink },
  body: { color: colors.inkMuted, fontSize: 14, lineHeight: 21 },
  helper: { color: colors.inkMuted, fontSize: 12, lineHeight: 18, marginTop: -Space.xs },
  adminDivider: { flexDirection: 'row', alignItems: 'center', gap: Space.md, marginVertical: Space.sm },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.line },
  dividerText: { color: colors.inkMuted, fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  footnote: { marginTop: 'auto', paddingTop: Space.xl, textAlign: 'center', color: colors.inkMuted, fontSize: 12, lineHeight: 18 },
}); }
