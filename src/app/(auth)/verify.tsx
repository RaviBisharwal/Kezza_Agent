import { isAxiosError } from 'axios';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { Redirect, router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { AuthLayout } from '@/components/AuthLayout';
import { goBack } from '@/components/Screen';
import { FormField } from '@/components/FormField';
import { Icon } from '@/components/Icon';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useAuthSubmission, useDevelopmentOtp, useRequestOtp, useVerifyOtp } from '@/features/auth/hooks';
import { clearPhoneVerification, holdRegistrationToken, pendingResendTime, pendingVerificationPhone } from '@/features/auth/registration-proof';
import { clearPatientInvitation } from '@/features/patient/invitation';
import { clearPartnerCode } from '@/features/referrals/partner-code';
import { getErrorMessage } from '@/lib/errors';
import { isIndianE164 } from '@/lib/phone';
import { currentSessionHome, useAuthStore } from '@/store/auth-store';

/** Formats whole seconds as mm:ss for the resend countdown. */
function countdown(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function VerifyScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const phone = pendingVerificationPhone();
  const devCode = useDevelopmentOtp(phone);

  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [shake, setShake] = useState(0);
  const [resendAt, setResendAt] = useState(pendingResendTime);
  const verifyOtp = useVerifyOtp();
  const requestOtp = useRequestOtp();
  const submission = useAuthSubmission();
  const sending = requestOtp.isPending;
  const maskedPhone = `+91 •••••• ${phone.slice(-4)}`;

  if (!isIndianE164(phone)) return <Redirect href="/(auth)/login" />;

  function startCountdown(seconds: number) {
    setResendAt(Date.now() + seconds * 1000);
  }

  function submit() {
    setError('');
    setNotice('');
    if (!/^\d{6}$/.test(code)) { setError('Enter the six-digit code.'); return; }
    void submission.run(async () => {
      try {
        const result = await verifyOtp.mutateAsync({ phone_e164: phone, otp_code: code });

        if (result.status === 'needs_registration') {
          if (!result.registration_token) { setError('We could not continue your registration. Request a new code and try again.'); return; }
          holdRegistrationToken(phone, result.registration_token, result.allowed_registration_roles ?? ['patient', 'agent']);
          router.replace('/(auth)/register');
          return;
        }

        const user = result.user;

        if (!user || user.role === 'admin') {
          setError('This mobile number could not be signed in. Contact Kezza support.');
          return;
        }
        await useAuthStore.getState().signIn(result.access_token ?? null, user);
        clearPartnerCode();
        clearPatientInvitation();
        clearPhoneVerification();
        router.replace(currentSessionHome());
      } catch (caught) {
        if (isAxiosError(caught) && caught.response?.status === 429) {
          const delay = Number(caught.response.headers['retry-after'] ?? 0);
          startCountdown(Number.isFinite(delay) ? delay : 0);
        }
        setError(getErrorMessage(caught, 'That code could not be verified.'));
        setShake((count) => count + 1);
      }
      finally { verifyOtp.reset(); }
    });
  }

  function resend() {
    if (resendAt > Date.now()) return;
    setError('');
    setNotice('');
    void submission.run(async () => {
      try {
        const result = await requestOtp.mutateAsync(phone);
        startCountdown(result.resend_after_seconds ?? 60);
        setCode('');
        setNotice(`A new code has been requested for ${maskedPhone}.`);
      } catch (caught) {
        if (isAxiosError(caught) && caught.response?.status === 429) {
          const delay = Number(caught.response.headers['retry-after']);
          if (Number.isFinite(delay) && delay > 0) startCountdown(delay);
        }
        setError(getErrorMessage(caught, 'We could not send a new code.'));
      }
    });
  }

  return (
    <AuthLayout title="Verify OTP" description={`Enter the 6-digit OTP sent to ${maskedPhone}`} backLabel="Sign in">
      {devCode ? <InlineNotice tone="info">Development verification code {devCode}</InlineNotice> : null}
      <FormField
        label="Verification code"
        value={code}
        onChangeText={(value) => { setCode(value.replace(/\D/g, '').slice(0, 6)); setError(''); setNotice(''); }}
        placeholder="6-digit code"
        keyboardType="number-pad"
        segments={6}
        maxLength={6}
        autoComplete="sms-otp"
        shake={shake}
      />
      <ResendCountdown key={resendAt} until={resendAt}>
        <Button variant="quiet" onPress={resend} loading={sending} disabled={submission.pending && !sending}>Resend OTP</Button>
      </ResendCountdown>
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <Button onPress={submit} icon="forward" loading={submission.pending && !sending} disabled={sending}>Verify OTP</Button>
      <Button variant="quiet" disabled={submission.pending} onPress={() => { clearPhoneVerification(); goBack('/(auth)/login'); }}>
        Change Mobile Number
      </Button>
      <View aria-hidden style={styles.art}>
        <View style={styles.artGlow}>
          <View style={styles.artShield}><Icon name="shield-check" size={46} color={colors.onTeal} /></View>
        </View>
        <Text style={styles.artNote}>Your code keeps your Kezza account secure.</Text>
      </View>
    </AuthLayout>
  );
}

/** Counts down to `until`, then shows its children. It ticks on its own, so typing the code stays smooth. */
function ResendCountdown({ until, children }: PropsWithChildren<{ until: number }>) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [clock, setClock] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((until - clock) / 1000));

  useEffect(() => {
    if (!remaining) return;
    // Wait for the moment the next second is due, so the display never skips one.
    const timer = setTimeout(() => setClock(Date.now()), Math.max(1, until - (remaining - 1) * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [remaining, until, clock]);

  if (!remaining) return children;
  return <Text accessibilityLiveRegion="polite" style={styles.resend}>Resend OTP in <Text style={styles.resendTime}>{countdown(remaining)}</Text></Text>;
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    resend: { color: colors.inkMuted, fontSize: 14, textAlign: 'center' },
    resendTime: { color: colors.ink, fontWeight: '800', fontVariant: ['tabular-nums'] },
    art: { alignItems: 'center', gap: Space.md, paddingTop: Space.sm },
    artGlow: { width: 112, height: 112, borderRadius: 56, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    artShield: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.teal },
    artNote: { color: colors.inkMuted, fontSize: 12, textAlign: 'center' },
  });
}
