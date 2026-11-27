import { useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { BackBar, Card, PageHeading, Screen } from '@/components/Screen';
import { FormField } from '@/components/FormField';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { useAdminLogin, useAuthSubmission } from '@/features/auth/hooks';
import { AppError, getErrorMessage } from '@/lib/errors';
import { useAuthStore } from '@/store/auth-store';

export default function AdminLoginScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
    if (password.length < 6 || password.length > 128) {
      setError('Password must be between 6 and 128 characters.');
      return;
    }
    void submission.run(async () => {
      try {
        const result = await adminLogin.mutateAsync({ email, password });
        const user = result.user;
        if (user?.role !== 'admin' || !result.access_token) throw new AppError('The API returned an invalid administrator session. Try signing in again.');
        await useAuthStore.getState().signIn(result.access_token, {
          id: user.id,
          fullName: user.full_name,
          phone: user.phone_e164,
          email: user.email ?? undefined,
          role: 'admin',
        });
        router.replace('/admin');
      } catch (caught) {
        setPassword('');
        setShowPassword(false);
        setError(getErrorMessage(caught, 'Invalid email or password. Please try again.'));
      } finally {
        adminLogin.reset();
      }
    });
  }

  return (
    <Screen header={<BackBar label="Admin sign in" />}>
      {/* Brand mark */}
      <View style={styles.brand}>
        <View style={styles.mark}>
          <Text style={styles.markText}>★</Text>
        </View>
        <Text style={styles.brandName}>
          KEZZA <Text style={styles.brandAccent}>ADMIN</Text>
        </Text>
      </View>

      <PageHeading
        eyebrow="Platform control"
        title="Administration portal"
        subtitle="Sign in with your administrator credentials to review commissions and manage platform operations."
      />

      <Card style={styles.card}>
        <Text style={styles.cardTitle}>Secure admin sign-in</Text>

        <FormField
          label="Email address"
          value={email}
          onChangeText={handleEmailChange}
          placeholder="admin@kezza.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />

        <FormField
          label="Password"
          value={password}
          onChangeText={handlePasswordChange}
          placeholder="••••••••"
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

        {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}

        <Button onPress={submit} loading={submission.pending}>
          Sign in to Admin Portal
        </Button>
      </Card>

      <Text style={styles.footnote}>
        Provisioned administrators only · Credentials are securely verified.
      </Text>
    </Screen>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: Space.md, marginTop: Space.sm, marginBottom: Space.xs },
  mark: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#111A34', alignItems: 'center', justifyContent: 'center' },
  markText: { color: colors.teal, fontSize: 20, fontWeight: '900' },
  brandName: { color: colors.ink, fontSize: 15, letterSpacing: 1.3, fontWeight: '900' },
  brandAccent: { color: colors.teal },
  card: { borderColor: colors.line, gap: Space.md },
  cardTitle: { fontSize: 19, fontWeight: '800', color: colors.ink },
  passwordToggle: { color: colors.tealDark, fontSize: 13, fontWeight: '700' },
  footnote: { textAlign: 'center', color: colors.inkMuted, fontSize: 12, lineHeight: 18, marginTop: Space.xl },
}); }
