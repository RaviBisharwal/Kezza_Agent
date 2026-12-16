import { router, useLocalSearchParams } from 'expo-router';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, InlineNotice } from '@/components/Button';
import { parsePartnerCode, rememberPartnerCode } from '@/features/referrals/partner-code';
import { currentSessionHome, useAuthStore } from '@/store/auth-store';

/** Where a partner's QR code and referral link open. The sign-up form then starts with the partner's code. */
export default function JoinScreen() {
  const params = useLocalSearchParams<{ code?: string }>();
  const signedIn = useAuthStore((state) => state.user !== null);
  const code = parsePartnerCode(params.code);
  return (
    <AuthLayout
      icon="user-plus"
      title="Join Kezza Healthcare"
      description={code && !signedIn ? `Referral partner ${code} invited you. Verify your mobile number to create your account.` : undefined}
    >
      {signedIn ? <InlineNotice>This link is for creating a new account. You are already signed in.</InlineNotice> : null}
      {!signedIn && !code ? <InlineNotice tone="error">This referral link is incomplete. Ask your partner to send it again, or enter their code when you sign up.</InlineNotice> : null}
      <Button icon="forward" onPress={() => {
        if (code && !signedIn) rememberPartnerCode(code);
        router.replace(currentSessionHome());
      }}>{signedIn ? 'Go to your account' : 'Continue'}</Button>
    </AuthLayout>
  );
}
