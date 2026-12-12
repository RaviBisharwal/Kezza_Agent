import { useState } from 'react';
import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { AuthLayout } from '@/components/AuthLayout';
import { Icon } from '@/components/Icon';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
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
    <AuthLayout variant="admin" icon="shield" title="Admin Access" description="Secure login for authorized staff only." backLabel="Mobile sign in">
      <FormField
        label="Email address"
        value={email}
        onChangeText={handleEmailChange}
        placeholder="admin@kezza.com"
        keyboardType="email-address"
        autoComplete="email"
        autoCapitalize="none"
        leadingIcon="mail"
        inverse
      />

      <FormField
        label="Password"
        value={password}
        onChangeText={handlePasswordChange}
        placeholder="••••••••"
        autoComplete="current-password"
        secureTextEntry={!showPassword}
        leadingIcon="lock"
        inverse
        rightElement={
          <Pressable
            onPress={() => setShowPassword((visible) => !visible)}
            accessibilityRole="button"
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
            hitSlop={10}
            style={({ pressed }) => [styles.passwordToggle, pressed && styles.passwordTogglePressed]}
          >
            <Icon name={showPassword ? 'eye-off' : 'eye'} size={19} color={colors.inkMuted} />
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
        leadingIcon="key"
        inverse
      />

      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <Button onPress={submit} icon="forward" loading={submission.pending}>Log in to Admin Panel</Button>
      <Button variant="inverse" onPress={() => setShowRecovery((open) => !open)}>Forgot password?</Button>
      {showRecovery ? (
        <InlineNotice>Contact your Kezza account administrator to verify your identity and reset your password.{' '}
          <Text accessibilityRole="link" style={styles.recoveryLink} onPress={() => {
            void Linking.openURL('mailto:support@kezza.co.in').catch(() => setError('Could not open email. Contact support@kezza.co.in.'));
          }}>Email Kezza support</Text>
        </InlineNotice>
      ) : null}
      <View style={styles.access}>
        <View style={styles.accessIcon}><Icon name="users" size={18} color={colors.onCard} /></View>
        <View style={styles.accessCopy}>
          <Text style={styles.accessTitle}>Role-based access</Text>
          <Text style={styles.accessText}>This page is for administrator accounts. Clinic staff who sign in with a mobile number use mobile sign-in instead.</Text>
        </View>
      </View>
    </AuthLayout>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  passwordToggle: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  passwordTogglePressed: { backgroundColor: colors.subtle },
  recoveryLink: { textDecorationLine: 'underline' },
  access: { flexDirection: 'row', gap: Space.md, padding: Space.md, borderRadius: Radius.panel, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(255,255,255,0.08)' },
  accessIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' },
  accessCopy: { flex: 1, gap: 2 },
  accessTitle: { color: colors.onCard, fontSize: 14, fontWeight: '700' },
  accessText: { color: colors.onCardMuted, fontSize: 13, lineHeight: 18 },
}); }
