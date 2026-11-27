import { useState } from 'react';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { Button, InlineNotice } from '@/components/Button';
import { BackBar, Card, PageHeading, Screen, goBack } from '@/components/Screen';
import { FormField } from '@/components/FormField';
import { useAuthSubmission, useDevelopmentOtp, useVerifyOtp } from '@/features/auth/hooks';
import { getErrorMessage } from '@/lib/errors';
import { isIndianE164 } from '@/lib/phone';
import { useAuthStore } from '@/store/auth-store';

export default function VerifyScreen() {
  const params = useLocalSearchParams<{ phone?: string }>();
  const phone = typeof params.phone === 'string' ? params.phone : '';
  const devCode = useDevelopmentOtp(phone);

  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const verifyOtp = useVerifyOtp();
  const submission = useAuthSubmission();

  if (!isIndianE164(phone)) return <Redirect href="/(auth)/login" />;

  function submit() {
    setError('');
    if (!/^\d{6}$/.test(code)) { setError('Enter the six-digit code.'); return; }
    void submission.run(async () => {
      try {
        const result = await verifyOtp.mutateAsync({ phone_e164: phone, otp_code: code });

        if (result.status === 'needs_registration') {
          router.replace({ pathname: '/(auth)/register', params: { phone } });
          return;
        }

        const user = result.user;

        if (user?.role !== 'agent' || !user.agent_id || !result.access_token) {
          setError('This mobile number is not linked to an active agent account. Please use an agent number or contact Kezza support.');
          return;
        }
        await useAuthStore.getState().signIn(result.access_token, {
          id: user.id,
          fullName: user.full_name,
          phone: user.phone_e164,
          email: user.email ?? undefined,
          role: 'agent',
          agentId: user.agent_id,
          agentCode: user.agent_code ?? undefined,
        });
        router.replace('/(tabs)');
      } catch (caught) { setError(getErrorMessage(caught, 'That code could not be verified.')); }
    });
  }

  return (
    <Screen header={<BackBar label="Sign in" />}>
      <PageHeading
        eyebrow="Step 2 of 2"
        title="Verify your number"
        subtitle={`Enter the six-digit code sent to ${phone}.`}
      />
      {devCode ? <InlineNotice tone="info">Development verification code {devCode}</InlineNotice> : null}
      <Card>
        <FormField
          label="Verification code"
          value={code}
          onChangeText={(value) => { setCode(value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
          placeholder="123456"
          keyboardType="number-pad"
        />
        {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        <Button onPress={submit} loading={submission.pending}>
          Verify and sign in
        </Button>
        <Button variant="quiet" disabled={submission.pending} onPress={() => goBack('/(auth)/login')}>
          Change mobile number
        </Button>
      </Card>
    </Screen>
  );
}
