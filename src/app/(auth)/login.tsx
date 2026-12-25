import { useState } from 'react';
import { router } from 'expo-router';
import { Image, Linking, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { CoinMark } from '@/components/CoinCard';
import { FormField } from '@/components/FormField';
import { Icon, type IconName } from '@/components/Icon';
import { AuthLayout } from '@/components/AuthLayout';
import { LightColors, Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useAuthSubmission, useRequestOtp } from '@/features/auth/hooks';
import { beginPhoneVerification } from '@/features/auth/registration-proof';
import { getErrorMessage } from '@/lib/errors';
import { isIndianMobile, MOBILE_FORMAT_ERROR, MOBILE_LENGTH_ERROR, toE164, useIndianMobileInput } from '@/lib/phone';
import { useAuthStore } from '@/store/auth-store';

const CLINIC_TERMS = 'https://www.kezza.co.in/terms.html';
const TITLE = 'Welcome to Kezza Healthcare';
const DESCRIPTION = 'Your healthcare journey, rewards and referrals in one place.';
const FEATURES: { key: string; label: string; icon?: IconName }[] = [
  { key: 'treatment', label: 'Get Treatment', icon: 'stethoscope' },
  { key: 'coins', label: 'Earn Kezza Coins' },
  { key: 'refer', label: 'Refer & Reward', icon: 'users' },
];

export default function LoginScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const { text: phoneText, number: phone, hasExtraDigits, update: updatePhone } = useIndianMobileInput();
  const [error, setError] = useState('');
  const requestOtp = useRequestOtp();
  const submission = useAuthSubmission();
  const accountDeleted = useAuthStore((state) => state.accountDeleted);

  function handlePhoneChange(value: string) {
    updatePhone(value);
    if (error) setError('');
  }

  function submit() {
    setError('');
    if (hasExtraDigits) return;
    if (!isIndianMobile(phone)) { setError(MOBILE_FORMAT_ERROR); return; }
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
    <AuthLayout title={TITLE} description={DESCRIPTION} hero={<WelcomeHero />}>
      {accountDeleted ? <InlineNotice tone="success">Your account has been deleted.</InlineNotice> : null}
      <FormField
        label="Mobile number"
        value={phoneText}
        onChangeText={handlePhoneChange}
        placeholder="9876543210"
        keyboardType="phone-pad"
        autoComplete="tel-national"
        prefix="🇮🇳 +91"
      />
      {hasExtraDigits ? <InlineNotice tone="error">{MOBILE_LENGTH_ERROR}</InlineNotice> : null}
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <Button onPress={submit} loading={submission.pending} disabled={hasExtraDigits} icon="forward">Continue with Mobile Number</Button>
      <Text style={styles.legal}>
        By continuing, you agree to our{' '}
        <Text accessibilityRole="link" style={styles.link} onPress={() => {
          void Linking.openURL(CLINIC_TERMS).catch(() => setError('Could not open the clinic policies.'));
        }}>Terms & Conditions and Privacy Policy</Text>
      </Text>
      <View style={styles.roleSwitch}>
        <Button variant="quiet" disabled={submission.pending} onPress={() => router.navigate('/(auth)/admin-login')}>
          Administrator sign in
        </Button>
      </View>
    </AuthLayout>
  );
}

/** The welcome banner: the clinician on the left with the greeting beside her, then the three program highlights. */
function WelcomeHero() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const { width } = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  // Until the banner is measured, estimate its width from the panel (at most 480 wide, 20 padding a side).
  const heroWidth = measured || Math.min(width, 480) - 2 * Space.xl;
  const height = Math.round(Math.min(214, Math.max(168, heroWidth * 0.56)));
  // The photo is three times as wide as it is tall, with the clinician in its left third.
  const imageWidth = height * 3;
  const imageLeft = -0.1 * imageWidth;
  const textStart = 0.27 * imageWidth;

  return (
    <View style={styles.hero}>
      <View style={[styles.banner, { height }]} onLayout={(event) => setMeasured(event.nativeEvent.layout.width)}>
        <Image
          source={require('@/assets/welcome-clinician.jpg')}
          style={{ position: 'absolute', top: 0, left: imageLeft, width: imageWidth, height }}
          resizeMode="cover"
          accessible={false}
        />
        <View style={[styles.bannerCopy, { marginLeft: textStart }]}>
          <Text accessibilityRole="header" style={styles.title}>{TITLE}</Text>
          <Text style={styles.description}>{DESCRIPTION}</Text>
        </View>
      </View>
      <View style={styles.features}>
        {FEATURES.map((feature) => (
          <View key={feature.key} style={styles.feature}>
            <View style={styles.featureIcon}>
              {feature.icon ? <Icon name={feature.icon} size={20} color={colors.tealDark} /> : <CoinMark size={24} />}
            </View>
            <Text style={styles.featureLabel} numberOfLines={2}>{feature.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    hero: { width: '100%' },
    banner: { width: '100%', borderRadius: Radius.panel + 4, overflow: 'hidden', backgroundColor: '#EEF8F8', justifyContent: 'flex-start' },
    bannerCopy: { flex: 1, paddingTop: Space.lg, paddingRight: Space.md, gap: Space.sm },
    // The photo stays light in dark mode, so its text keeps the light-theme inks.
    title: { color: LightColors.ink, fontSize: 20, lineHeight: 25, fontWeight: '800', letterSpacing: -0.4 },
    description: { color: LightColors.inkMuted, fontSize: 12, lineHeight: 17 },
    features: { flexDirection: 'row', marginTop: -26, marginHorizontal: Space.md, paddingVertical: Space.md, paddingHorizontal: Space.xs, borderRadius: Radius.panel, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, boxShadow: '0 6px 18px rgba(18, 48, 68, 0.10)' },
    feature: { flex: 1, minWidth: 0, alignItems: 'center', gap: Space.xs + 2, paddingHorizontal: Space.xs },
    featureIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    featureLabel: { color: colors.ink, fontSize: 12, lineHeight: 15, fontWeight: '700', textAlign: 'center' },
    legal: { color: colors.inkMuted, textAlign: 'center', fontSize: 12, lineHeight: 18 },
    link: { color: colors.tealDark, textDecorationLine: 'underline', fontWeight: '600' },
    roleSwitch: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: Space.sm },
  });
}
