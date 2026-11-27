import { isAxiosError } from 'axios';
import { useRef, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { GlassDisclosure } from '@/components/GlassDisclosure';
import { BackBar, Card, PageHeading, Screen } from '@/components/Screen';
import { useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { useCreateReferralLead } from '@/features/referrals/hooks';
import { currentReferralDate, formatReferralDate } from '@/features/referrals/dates';
import { ReferralDateField } from '@/features/referrals/ReferralDateField';
import { getErrorMessage } from '@/lib/errors';
import { isIndianMobile, MOBILE_LENGTH_ERROR, toE164, useIndianMobileInput } from '@/lib/phone';
import { SERVICE_FAMILIES } from '@/constants/services';

function dismissModal() {
  // add-patient is a modal — router.dismiss() is the correct API.
  // Falls back to replace so the app never shows a dead GO_BACK error.
  if (router.canDismiss()) {
    router.dismiss();
  } else {
    router.replace('/(tabs)');
  }
}

export default function AddPatientScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [name, setName] = useState('');
  const { number: phone, hasExtraDigits, update: updatePhone } = useIndianMobileInput();
  const [serviceFamilyId, setServiceFamilyId] = useState('');
  const [serviceCategoryId, setServiceCategoryId] = useState('');
  const [serviceOption, setServiceOption] = useState('');
  const [consent, setConsent] = useState(false);
  const [referralDate, setReferralDate] = useState(currentReferralDate);
  const [sheetExportConsent, setSheetExportConsent] = useState(false);
  const [error, setError] = useState('');
  const [serviceError, setServiceError] = useState('');
  const createLead = useCreateReferralLead();
  const submitting = useRef(false);
  const selectedFamily = SERVICE_FAMILIES.find((item) => item.id === serviceFamilyId);
  const selectedCategory = selectedFamily?.categories.find((item) => item.id === serviceCategoryId);
  const familyLabel = selectedFamily?.id === 'hair' ? 'Hair' : selectedFamily?.id === 'skin' ? 'Skin' : selectedFamily?.id === 'weight' ? 'Weight & body' : selectedFamily?.id === 'pmu' ? 'PMU' : '';
  const service = selectedCategory?.options.includes(serviceOption)
    ? [familyLabel, selectedCategory.label, serviceOption].join(' > ')
    : '';

  function handlePhoneChange(value: string) {
    updatePhone(value);
    if (error) setError('');
  }

  async function submit() {
    if (submitting.current || hasExtraDigits) return;
    setError('');
    setServiceError('');
    if (name.trim().length < 2) { setError("Enter the patient's full name."); return; }
    if (!isIndianMobile(phone)) { setError('Enter a valid 10-digit Indian mobile number.'); return; }
    if (!service) { setServiceError('Select one service category and subservice.'); return; }
    if (!consent) { setError('Confirm that the patient agreed to have their details shared with Kezza.'); return; }
    submitting.current = true;
    try {
      await createLead.mutateAsync({
        patient_name: name.trim(),
        patient_phone_e164: toE164(phone),
        service_interest: service,
        referral_date: referralDate,
        sheet_export_consent: sheetExportConsent,
      });
    } catch (caught) {
      const endpointMissing = isAxiosError(caught) && caught.response?.status === 404;
      setError(endpointMissing
        ? 'This Kezza server cannot save referrals. Open the current app link or contact your administrator.'
        : getErrorMessage(caught, 'The patient referral could not be saved.'));
    } finally {
      submitting.current = false;
    }
  }

  if (createLead.isSuccess) {
    return (
      <Screen header={<BackBar onPress={dismissModal} label="Overview" />}>
        <PageHeading eyebrow="Referral created" title="Patient added" subtitle="The referral is now linked to your agent account." />
        <Card>
          <Text style={styles.successMark}>✓</Text>
          <Text style={styles.successTitle}>{createLead.data.patient_name}</Text>
          <Text style={styles.muted}>Referral date: {formatReferralDate(createLead.data.referral_date, createLead.data.created_at)}</Text>
          {createLead.data.service_interest ? <Text style={styles.muted}>Service interest: {createLead.data.service_interest}</Text> : null}
          <Text style={styles.muted}>Status: Registered</Text>
          {typeof createLead.data.referral_points_awarded === 'number' ? (
            <Text style={styles.muted}>+{createLead.data.referral_points_awarded} Kezza Points added to your wallet.</Text>
          ) : null}
          {createLead.data.sheet_export_state === 'queued' ? <Text style={styles.muted}>Queued for Google Sheets sync.</Text> : null}
          {createLead.data.sheet_export_state === 'awaiting_configuration' ? <Text style={styles.muted}>Google Sheets consent saved. Sync will start once the clinic connects its sheet.</Text> : null}
          <Text style={styles.muted}>You can track this referral in your Patients list.</Text>
        </Card>
        <Button onPress={dismissModal}>Done</Button>
        <Button variant="secondary" onPress={() => {
          createLead.reset();
          setName('');
          updatePhone('');
          setServiceFamilyId('');
          setServiceCategoryId('');
          setServiceOption('');
          setConsent(false);
          setReferralDate(currentReferralDate());
          setSheetExportConsent(false);
        }}>Add another patient</Button>
      </Screen>
    );
  }

  return (
    <Screen header={<BackBar onPress={dismissModal} label="Overview" />}>
      <PageHeading eyebrow="New referral" title="Add a patient" subtitle="Create a tracked referral for a patient who has agreed to be contacted by Kezza." />
      <Card>
        <FormField label="Patient full name" value={name} onChangeText={setName} placeholder="Enter full name" autoCapitalize="words" maxLength={150} />
        <FormField label="Mobile number" value={phone} onChangeText={handlePhoneChange} placeholder="9876543210" keyboardType="phone-pad" prefix="+91" />
        <Text style={styles.fieldHint}>Enter 10 digits. We’ll save the number with the +91 country code.</Text>
        {hasExtraDigits ? <InlineNotice tone="error">{MOBILE_LENGTH_ERROR}</InlineNotice> : null}
        <ReferralDateField value={referralDate} onChange={setReferralDate} />
        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Service interest</Text>
          <Text style={styles.requiredBadge}>Required</Text>
        </View>
        <View style={styles.familyList}>
          {SERVICE_FAMILIES.map((family) => {
            const familyOpen = family.id === serviceFamilyId;
            return (
              <GlassDisclosure
                key={family.id}
                title={family.label}
                expanded={familyOpen}
                onPress={() => {
                  setServiceFamilyId((current) => current === family.id ? '' : family.id);
                  setServiceCategoryId('');
                  setServiceOption('');
                  setError('');
                  setServiceError('');
                }}
              >
                {familyOpen ? family.categories.map((category) => {
                  const categoryOpen = category.id === serviceCategoryId;
                  return (
                    <GlassDisclosure
                      key={category.id}
                      title={category.label}
                      expanded={categoryOpen}
                      compact
                      onPress={() => {
                        setServiceCategoryId((current) => current === category.id ? '' : category.id);
                        setServiceOption('');
                        setError('');
                        setServiceError('');
                      }}
                    >
                      {categoryOpen ? (
                        <View style={styles.optionList}>
                          {category.options.map((option) => {
                            const optionSelected = serviceOption === option;
                            return (
                              <Pressable
                                key={option}
                                accessibilityRole="button"
                                accessibilityState={{ selected: optionSelected }}
                                onPress={() => { setServiceOption((current) => current === option ? '' : option); setError(''); setServiceError(''); }}
                                style={[styles.optionRow, optionSelected && styles.optionRowSelected]}
                              >
                                <Text style={[styles.optionText, optionSelected && styles.optionTextSelected]}>{option}</Text>
                                {optionSelected ? <Text style={styles.optionCheck}>✓</Text> : null}
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : null}
                    </GlassDisclosure>
                  );
                }) : null}
              </GlassDisclosure>
            );
          })}
        </View>
        {service ? (
          <View style={styles.selectedService}>
            <View style={styles.familyText}>
              <Text style={styles.selectedServiceLabel}>Selected service</Text>
              <Text style={styles.selectedServiceText}>{service}</Text>
            </View>
            <Pressable onPress={() => { setServiceFamilyId(''); setServiceCategoryId(''); setServiceOption(''); setError(''); setServiceError(''); }} accessibilityRole="button">
              <Text style={styles.clearSelection}>Clear</Text>
            </Pressable>
          </View>
        ) : null}
        {serviceError ? <InlineNotice tone="error">{serviceError}</InlineNotice> : null}
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent((c) => !c)} style={styles.consentRow}>
          <View style={[styles.checkbox, consent && styles.checked]}>{consent ? <Text style={styles.check}>✓</Text> : null}</View>
          <Text style={styles.consentText}>The patient has agreed that I may share these details with Kezza for referral follow-up.</Text>
        </Pressable>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: sheetExportConsent }} onPress={() => setSheetExportConsent((checked) => !checked)} style={styles.consentRow}>
          <View style={[styles.checkbox, sheetExportConsent && styles.checked]} aria-hidden>{sheetExportConsent ? <Text style={styles.check}>✓</Text> : null}</View>
          <View style={styles.consentCopy}>
            <Text style={styles.consentTitle}>Patient agrees to Google Sheets export (optional)</Text>
            <Text style={styles.consentDetails}>Kezza may send their name, mobile number, service interest and referral date to its configured Google Sheet.</Text>
          </View>
        </Pressable>
        {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        <Button onPress={submit} loading={createLead.isPending} disabled={hasExtraDigits}>Save patient referral</Button>
        <Button variant="quiet" onPress={dismissModal}>Cancel</Button>
      </Card>
    </Screen>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  fieldHint: { color: colors.inkMuted, fontSize: 12, lineHeight: 18, marginTop: -Space.sm },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Space.sm },
  sectionTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  requiredBadge: { color: colors.tealDark, fontSize: 10, fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase', backgroundColor: colors.softTeal, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5 },
  familyList: { gap: 7 },
  familyText: { flex: 1, gap: 3 },
  optionList: { gap: 4 },
  optionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm, minHeight: 34, borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingHorizontal: Space.sm + 2, paddingVertical: 6, backgroundColor: colors.surface },
  optionRowSelected: { borderColor: colors.teal, backgroundColor: colors.softTeal },
  optionText: { flex: 1, color: colors.ink, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  optionTextSelected: { color: colors.tealDark },
  optionCheck: { color: colors.tealDark, fontSize: 15, fontWeight: '900' },
  selectedService: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md, backgroundColor: colors.softTeal, borderRadius: 11, padding: Space.md },
  selectedServiceLabel: { color: colors.tealDark, fontSize: 10, letterSpacing: 0.7, fontWeight: '900', textTransform: 'uppercase' },
  selectedServiceText: { color: colors.ink, fontSize: 12, lineHeight: 17, fontWeight: '700' },
  clearSelection: { color: colors.tealDark, fontSize: 12, fontWeight: '800' },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.md, paddingVertical: Space.xs },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: colors.teal, borderColor: colors.teal },
  check: { color: colors.onTeal, fontSize: 14, fontWeight: '900' },
  consentText: { flex: 1, color: colors.ink, fontSize: 13, lineHeight: 19 },
  consentCopy: { flex: 1, gap: Space.xs },
  consentTitle: { color: colors.ink, fontSize: 13, lineHeight: 19, fontWeight: '700' },
  consentDetails: { color: colors.inkMuted, fontSize: 12, lineHeight: 18 },
  successMark: { color: colors.green, backgroundColor: colors.greenSoft, overflow: 'hidden', width: 44, height: 44, borderRadius: 22, textAlign: 'center', textAlignVertical: 'center', fontSize: 25, fontWeight: '900' },
  successTitle: { color: colors.ink, fontSize: 19, fontWeight: '800' },
  muted: { color: colors.inkMuted, fontSize: 14, lineHeight: 20 },
}); }
