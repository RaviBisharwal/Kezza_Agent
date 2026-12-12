import { isAxiosError } from 'axios';
import { useRef, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { GlassDisclosure } from '@/components/GlassDisclosure';
import { BackBar, Card, PageHeading, Screen } from '@/components/Screen';
import { Radius, useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { DuplicateReferralError, useCreateReferralLead, useReferralBranches } from '@/features/referrals/hooks';
import { formatReferralDate } from '@/features/referrals/dates';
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
  const [visitDate, setVisitDate] = useState('');
  const [branchId, setBranchId] = useState('');
  const [branchPickerOpen, setBranchPickerOpen] = useState(false);
  const [sheetExportConsent, setSheetExportConsent] = useState(false);
  const [error, setError] = useState('');
  const [serviceError, setServiceError] = useState('');
  const [duplicate, setDuplicate] = useState<{ phone: string; error: DuplicateReferralError }>();
  const referralConflict = duplicate?.phone === phone ? duplicate.error : undefined;
  const createLead = useCreateReferralLead();
  const branches = useReferralBranches();
  const selectedBranch = branches.data?.find((branch) => branch.branch_id === branchId);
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
    if (submitting.current || hasExtraDigits || referralConflict) return;
    setError('');
    setServiceError('');
    if (name.trim().length < 2) { setError("Enter the patient's full name."); return; }
    if (!isIndianMobile(phone)) { setError('Enter a valid 10-digit Indian mobile number.'); return; }
    if (!visitDate) { setError('Select the patient’s planned visit date.'); return; }
    if (!service) { setServiceError('Select one service category and subservice.'); return; }
    if (!consent) { setError('Confirm that the patient agreed to have their details shared with Kezza.'); return; }
    submitting.current = true;
    try {
      await createLead.mutateAsync({
        patient_name: name.trim(),
        patient_phone_e164: toE164(phone),
        service_interest: service,
        visit_date: visitDate,
        preferred_branch_id: branchId || undefined,
        follow_up_consent: true,
        sheet_export_consent: sheetExportConsent,
      });
    } catch (caught) {
      if (caught instanceof DuplicateReferralError) {
        setDuplicate({ phone, error: caught });
        return;
      }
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
        <PageHeading title="Patient added" subtitle="You can track this referral in Patients." />
        <Card>
          <View style={styles.successHeading}>
            <View style={styles.successMark} accessibilityElementsHidden><Text style={styles.successIcon}>✓</Text></View>
            <Text accessibilityRole="header" style={styles.sectionTitle}>{createLead.data.patient_name}</Text>
          </View>
          <Text style={styles.muted}>Visit date: {formatReferralDate(createLead.data.visit_date)}</Text>
          {createLead.data.service_interest ? <Text style={styles.muted}>Treatment required: {createLead.data.service_interest}</Text> : null}
          {typeof createLead.data.referral_points_awarded === 'number' ? (
            <Text style={styles.muted}>+{createLead.data.referral_points_awarded} Kezza Coins added to your wallet.</Text>
          ) : null}
          {createLead.data.sheet_export_state === 'queued' ? <Text style={styles.muted}>Queued for Google Sheets sync.</Text> : null}
          {createLead.data.sheet_export_state === 'awaiting_configuration' ? <Text style={styles.muted}>Google Sheets consent saved. Sync will start once the clinic connects its sheet.</Text> : null}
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
          setVisitDate('');
          setBranchId('');
          setBranchPickerOpen(false);
          setSheetExportConsent(false);
        }}>Add another patient</Button>
      </Screen>
    );
  }

  return (
    <Screen header={<BackBar onPress={dismissModal} label="Overview" />}>
      <PageHeading title="Add patient" />
      <Card>
        <Text accessibilityRole="header" style={styles.sectionHeader}>Patient details</Text>
        <FormField label="Patient full name" value={name} onChangeText={setName} placeholder="Enter full name" autoCapitalize="words" maxLength={150} />
        <FormField label="Mobile number" value={phone} onChangeText={handlePhoneChange} placeholder="9876543210" keyboardType="phone-pad" prefix="+91" />
        {hasExtraDigits ? <InlineNotice tone="error">{MOBILE_LENGTH_ERROR}</InlineNotice> : null}
        <ReferralDateField title="Planned visit date" value={visitDate} onChange={(date) => { setVisitDate(date); setError(''); }} />
        {branches.data?.length ? (
          <GlassDisclosure
            title={selectedBranch ? `Branch: ${selectedBranch.name}` : 'Preferred branch (optional)'}
            expanded={branchPickerOpen}
            onPress={() => setBranchPickerOpen((open) => !open)}
          >
            {[{ branch_id: '', name: 'Decide later', city: '' }, ...branches.data].map((branch) => (
              <Pressable
                key={branch.branch_id}
                accessibilityRole="button"
                accessibilityState={{ selected: branch.branch_id === branchId }}
                onPress={() => { setBranchId(branch.branch_id); setBranchPickerOpen(false); }}
                style={({ pressed }) => [styles.optionRow, branch.branch_id === branchId && styles.optionRowSelected, pressed && styles.pressed]}
              >
                <Text style={styles.optionText}>{branch.name}{branch.city && branch.city.trim().toLowerCase() !== branch.name.trim().toLowerCase() ? ` · ${branch.city}` : ''}</Text>
                {branch.branch_id === branchId ? <Text style={styles.optionCheck}>✓</Text> : null}
              </Pressable>
            ))}
          </GlassDisclosure>
        ) : null}
      </Card>
      <Card>
        <Text accessibilityRole="header" style={styles.sectionHeader}>Treatment required</Text>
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
                                style={({ pressed }) => [styles.optionRow, optionSelected && styles.optionRowSelected, pressed && styles.pressed]}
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
            <Pressable onPress={() => { setServiceFamilyId(''); setServiceCategoryId(''); setServiceOption(''); setError(''); setServiceError(''); }} accessibilityRole="button" style={styles.clearButton}>
              <Text style={styles.clearSelection}>Clear</Text>
            </Pressable>
          </View>
        ) : null}
        {serviceError ? <InlineNotice tone="error">{serviceError}</InlineNotice> : null}
      </Card>
      <Card>
        <Text accessibilityRole="header" style={styles.sectionHeader}>Patient consent</Text>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent((c) => !c)} style={({ pressed }) => [styles.consentRow, pressed && styles.pressed]}>
          <View style={[styles.checkbox, consent && styles.checked]}>{consent ? <Text style={styles.check}>✓</Text> : null}</View>
          <Text style={styles.consentText}>The patient has agreed that I may share these details with Kezza for referral follow-up.</Text>
        </Pressable>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: sheetExportConsent }} onPress={() => setSheetExportConsent((checked) => !checked)} style={({ pressed }) => [styles.consentRow, styles.consentRowDivider, pressed && styles.pressed]}>
          <View style={[styles.checkbox, sheetExportConsent && styles.checked]} aria-hidden>{sheetExportConsent ? <Text style={styles.check}>✓</Text> : null}</View>
          <View style={styles.consentCopy}>
            <Text style={styles.consentTitle}>Patient agrees to Google Sheets export (optional)</Text>
            <Text style={styles.consentDetails}>Kezza may send the patient’s name, mobile number, treatment and visit date to the clinic’s Google Sheet with the referring agent’s name.</Text>
          </View>
        </Pressable>
      </Card>
      <View style={styles.actions}>
        {referralConflict ? (
          <InlineNotice tone={referralConflict.referralId ? 'info' : 'error'}>{referralConflict.message}</InlineNotice>
        ) : error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        <View style={styles.actionRow}>
          <Button variant="secondary" onPress={dismissModal}>Cancel</Button>
          {referralConflict?.referralId ? (
            <Button onPress={() => router.dismissTo({ pathname: '/(tabs)/patients', params: { referralId: referralConflict.referralId } })}>
              Open existing referral
            </Button>
          ) : (
            <Button onPress={submit} loading={createLead.isPending} disabled={hasExtraDigits || !!referralConflict}>Save patient referral</Button>
          )}
        </View>
      </View>
    </Screen>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  sectionTitle: { color: colors.ink, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  sectionHeader: { color: colors.ink, fontSize: 16, fontWeight: '700', paddingBottom: Space.md, borderBottomWidth: 1, borderColor: colors.line },
  familyList: { gap: 7 },
  familyText: { flex: 1, gap: 3 },
  optionList: { gap: 4 },
  optionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm, minHeight: 40, borderWidth: 1, borderColor: colors.line, borderRadius: Radius.control, paddingHorizontal: Space.md, paddingVertical: Space.sm, backgroundColor: colors.surface },
  optionRowSelected: { borderColor: colors.teal, backgroundColor: colors.softTeal },
  optionText: { flex: 1, color: colors.ink, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  optionTextSelected: { color: colors.tealDark },
  optionCheck: { color: colors.tealDark, fontSize: 15, fontWeight: '700' },
  selectedService: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md, backgroundColor: colors.subtle, borderColor: colors.line, borderWidth: 1, borderRadius: Radius.control, padding: Space.md },
  selectedServiceLabel: { color: colors.tealDark, fontSize: 12, fontWeight: '600' },
  selectedServiceText: { color: colors.ink, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  clearButton: { minHeight: 36, paddingHorizontal: Space.xs, justifyContent: 'center' },
  clearSelection: { color: colors.tealDark, fontSize: 13, fontWeight: '600' },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.md, paddingVertical: Space.xs },
  consentRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingTop: Space.md },
  checkbox: { width: 20, height: 20, borderRadius: 4, borderWidth: 1, borderColor: colors.inkMuted, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  checked: { backgroundColor: colors.teal, borderColor: colors.teal },
  check: { color: colors.onTeal, fontSize: 13, fontWeight: '700' },
  consentText: { flex: 1, color: colors.ink, fontSize: 13, lineHeight: 19 },
  consentCopy: { flex: 1, gap: Space.xs },
  consentTitle: { color: colors.ink, fontSize: 13, lineHeight: 19, fontWeight: '700' },
  consentDetails: { color: colors.inkMuted, fontSize: 12, lineHeight: 18 },
  successHeading: { flexDirection: 'row', gap: Space.md, alignItems: 'center' },
  successMark: { backgroundColor: colors.greenSoft, width: 32, height: 32, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  successIcon: { color: colors.green, fontSize: 17, fontWeight: '700' },
  actions: { gap: Space.md },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: Space.sm },
  pressed: { opacity: 0.72 },
  muted: { color: colors.inkMuted, fontSize: 14, lineHeight: 20 },
}); }
