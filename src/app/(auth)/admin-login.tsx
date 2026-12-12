import { useState } from 'react';
import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { AuthLayout } from '@/components/AuthLayout';
import { useAppColors, type ThemeColors } from '@/constants/theme';
import { useAdminLogin, useAuthSubmission } from '@/features/auth/hooks';
import { AppError, getErrorMessage } from '@/lib/errors';
import { useAuthStore } from '@/store/auth-store';

export default function AdminLoginScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [error, setError] = useState('');
  const adminLogin = useAdminLogin();
  const submission = useAuthSubmission();

  function handleEmailChange(value: string) {
    setEmail(value.trim());
    if (error) setError('');
  }

  function handlePasswordChange(value: string) {
    setPassword(value);
    if (error) setError('');
  }

  function submit() {
    setError('');
    if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 255) {
      setError('Enter a valid email address.');
      return;
    }
    if (!password || password.length > 128) {
      setError('Enter your administrator password.');
      return;
    }
    if (totpCode && !/^\d{6}$/.test(totpCode)) {
      setError('Enter the six-digit authenticator code.');
      return;
    }
    void submission.run(async () => {
      try {
        const result = await adminLogin.mutateAsync({ email, password, totp_code: totpCode || undefined });
        const user = result.user;
        if (user?.role !== 'admin') throw new AppError('The API returned an invalid administrator session. Try signing in again.');
        await useAuthStore.getState().signIn(result.access_token, user);
        router.replace('/admin');
      } catch (caught) {
        setPassword('');
        setTotpCode('');
        setShowPassword(false);
        setError(getErrorMessage(caught, 'Check your email, password and authenticator code.'));
      } finally {
        adminLogin.reset();
      }
    });
  }

  return (
    <AuthLayout variant="admin" title="Admin access" description="For authorized Kezza staff." backLabel="Mobile sign in">
      <FormField
        label="Email address"
        value={email}
        onChangeText={handleEmailChange}
        placeholder="admin@kezza.com"
        keyboardType="email-address"
        autoComplete="email"
        autoCapitalize="none"
      />

      <FormField
        label="Password"
        value={password}
        onChangeText={handlePasswordChange}
        placeholder="••••••••"
        autoComplete="current-password"
        secureTextEntry={!showPassword}
        rightElement={
          <Pressable
            onPress={() => setShowPassword((visible) => !visible)}
            accessibilityRole="button"
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
            hitSlop={8}
          >
            <Text style={styles.passwordToggle}>{showPassword ? 'Hide' : 'Show'}</Text>
          </Pressable>
        }
      />

      <FormField
        label="Authenticator code"
        value={totpCode}
        onChangeText={(value) => { setTotpCode(value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
        placeholder="6-digit code"
        keyboardType="number-pad"
        maxLength={6}
      />

      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <Button onPress={submit} icon="forward" loading={submission.pending}>Sign in to admin panel</Button>
      <Button variant="quiet" onPress={() => setShowRecovery((open) => !open)}>Forgot password?</Button>
      {showRecovery ? (
        <InlineNotice>Contact your Kezza account administrator to verify your identity and reset your password.{' '}
          <Text accessibilityRole="link" style={styles.recoveryLink} onPress={() => {
            void Linking.openURL('mailto:support@kezza.co.in').catch(() => setError('Could not open email. Contact support@kezza.co.in.'));
          }}>Email Kezza support</Text>
        </InlineNotice>
      ) : null}
    </AuthLayout>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  passwordToggle: { color: colors.tealDark, fontSize: 13, fontWeight: '700' },
  recoveryLink: { textDecorationLine: 'underline' },
}); }
