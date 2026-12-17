import { useState } from 'react';
import { Redirect, router } from 'expo-router';
import { Pressable, StyleSheet, Text, View, type PressableStateCallbackType } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { AuthLayout } from '@/components/AuthLayout';
import { Icon, type IconName } from '@/components/Icon';
import { PressMotion } from '@/components/PressMotion';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useAuthSubmission, useRegisterAccount } from '@/features/auth/hooks';
import { allowedRegistrationRoles, clearPhoneVerification, pendingVerificationPhone, readRegistrationToken } from '@/features/auth/registration-proof';
import type { RegistrationRole } from '@/features/auth/types';
import { clearPatientInvitation, readPatientInvitation } from '@/features/patient/invitation';
import { clearPartnerCode, readPartnerCode } from '@/features/referrals/partner-code';
import { getErrorMessage } from '@/lib/errors';
import { isIndianE164 } from '@/lib/phone';
import { currentSessionHome, useAuthStore } from '@/store/auth-store';

type PressState = PressableStateCallbackType & { focused?: boolean };

/** Shown in this order, whatever order the API lists the allowed roles in. */
const ROLE_CHOICES: Record<RegistrationRole, { label: string; detail: string; icon: IconName }> = {
  agent: { label: 'Referral partner', detail: 'Refer patients and earn commission', icon: 'share-2' },
  patient: { label: 'Patient', detail: 'Book visits and earn Kezza Coins', icon: 'user' },
};

export default function RegisterScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const phone = pendingVerificationPhone();
  const allowedRoles = allowedRegistrationRoles();
  const roles = (Object.keys(ROLE_CHOICES) as RegistrationRole[]).filter((choice) => allowedRoles.includes(choice));
  const registrationToken = readRegistrationToken(phone);
  const [name, setName] = useState('');
  const [referralCode, setReferralCode] = useState(() => readPartnerCode() ?? '');
  const [invitation, setInvitation] = useState(readPatientInvitation);
  // New accounts start as a referral partner. Someone who opened a partner's QR code or a patient's
  // invitation is usually a patient, and would otherwise sign up as a partner without noticing.
  const [role, setRole] = useState<RegistrationRole>(() => {
    const preferred = referralCode || invitation ? 'patient' : 'agent';
    return roles.includes(preferred) ? preferred : roles[0] ?? 'patient';
  });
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
        clearPartnerCode();
        clearPatientInvitation();
        clearPhoneVerification();
        router.replace(currentSessionHome());
      } catch (caught) { setError(getErrorMessage(caught, 'We could not create your account.')); }
      finally { registration.reset(); }
    });
  }

  return (
    <AuthLayout icon="user-plus" title="Create your account" description="Your mobile number is verified. Add your name to finish signing up." backLabel="Verify number">
      {roles.length > 1 ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Account type" style={styles.roles}>
          {roles.map((choice) => {
            const option = ROLE_CHOICES[choice];
            const selected = choice === role;
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                aria-checked={selected}
                accessibilityLabel={`${option.label}. ${option.detail}`}
                onPress={() => { setRole(choice); setError(''); }}
                style={({ focused }: PressState) => [styles.roleCell, focused && styles.focused]}
              >
                {({ pressed }) => (
                  <PressMotion pressed={pressed} scale={0.97} style={[styles.role, selected && styles.roleSelected]}>
                    <View style={styles.roleTop}>
                      <View style={[styles.roleIcon, selected && styles.roleIconSelected]}>
                        <Icon name={option.icon} size={20} color={selected ? colors.onTeal : colors.tealDark} />
                      </View>
                      <View style={[styles.radio, selected && styles.radioSelected]}>
                        {selected ? <Icon name="check" size={13} color={colors.onTeal} /> : null}
                      </View>
                    </View>
                    <Text style={styles.roleLabel}>{option.label}</Text>
                    <Text style={styles.roleDetail}>{option.detail}</Text>
                  </PressMotion>
                )}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <FormField label="Full name" value={name} onChangeText={setName} placeholder="Enter your full name" autoCapitalize="words" maxLength={150} leadingIcon="user" />
      <FormField label="Referral code (optional)" value={referralCode} onChangeText={setReferralCode} placeholder="AGT-XXXXXX" autoCapitalize="characters" maxLength={40} leadingIcon="tag" />
      {role === 'patient' && referralCode.trim() ? <Text style={styles.note}>With a referral code, the clinic also keeps your name and mobile number in its Google Sheet for follow-up.</Text> : null}
      {invitation && role === 'patient' ? <Button variant="quiet" onPress={() => { clearPatientInvitation(); setInvitation(null); setError(''); }}>Remove patient invitation</Button> : null}
      <Text style={styles.note}>Verified mobile number ends in {phone.slice(-4)}.</Text>
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <Button onPress={submit} icon="forward" loading={submission.pending}>Create account</Button>
    </AuthLayout>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm + 2 },
  roleCell: { flexGrow: 1, flexBasis: 140, borderRadius: Radius.panel },
  role: { gap: Space.xs, padding: Space.md, minHeight: 124, borderRadius: Radius.panel, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface },
  roleSelected: { borderColor: colors.tealDark, backgroundColor: colors.softTeal },
  roleTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: Space.xs },
  roleIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
  roleIconSelected: { backgroundColor: colors.teal },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.inputLine, alignItems: 'center', justifyContent: 'center' },
  radioSelected: { borderColor: colors.teal, backgroundColor: colors.teal },
  roleLabel: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  roleDetail: { color: colors.inkMuted, fontSize: 12, lineHeight: 16 },
  focused: { outlineColor: colors.focus, outlineWidth: 2, outlineStyle: 'solid', outlineOffset: 2 },
  note: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
}); }
