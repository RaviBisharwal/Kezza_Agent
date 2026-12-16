import { memo, useMemo, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { RefreshNotice } from '@/components/RefreshNotice';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { StatusBadge } from '@/components/StatusBadge';
import { Radius, useAppColors, Space, type ThemeColors } from '@/constants/theme';
import { useAgentReferrals } from '@/features/referrals/hooks';
import { formatReferralDate } from '@/features/referrals/dates';
import type { Referral, ReferralStatus } from '@/features/referrals/types';
import { formatDate } from '@/lib/format';
import { getErrorMessage } from '@/lib/errors';
import { useManualRefresh } from '@/lib/refresh';

const filters: { label: string; value: 'all' | ReferralStatus }[] = [
  { label: 'All', value: 'all' }, { label: 'Registered', value: 'registered' }, { label: 'In progress', value: 'contacted' }, { label: 'Converted', value: 'converted' },
];

const PAGE_SIZE = 30;

export default function PatientsScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const referrals = useAgentReferrals();
  const { refreshing, refresh } = useManualRefresh([referrals]);
  const { referralId } = useLocalSearchParams<{ referralId?: string }>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | ReferralStatus>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const filtered = useMemo(() => {
    if (referralId) return (referrals.data ?? []).filter((item) => item.id === referralId);
    const term = search.trim().toLowerCase();
    const phoneTerm = /^[+\d\s().-]+$/.test(term) ? term.replace(/\D/g, '') : '';
    return (referrals.data ?? []).filter((item) => {
      const matchesSearch = `${item.patient_name} ${item.patient_phone_e164} ${item.service_interest ?? ''}`.toLowerCase().includes(term)
        || (phoneTerm.length > 0 && item.patient_phone_e164.replace(/\D/g, '').includes(phoneTerm));
      const matchesFilter = filter === 'all' || (filter === 'contacted' ? ['contacted', 'consultation_booked'].includes(item.status) : item.status === filter);
      return matchesSearch && matchesFilter;
    });
  }, [filter, referralId, referrals.data, search]);

  return (
    <Screen wide refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.teal} />}>
      <View style={styles.workspace}>
        <View style={styles.pageHeader}>
          <PageHeading title="Patients" subtitle="Patients you referred and where each one is." />
          <View style={styles.pageActions}>
            {referralId ? (
              <Button variant="secondary" onPress={() => {
                setSearch('');
                setFilter('all');
                router.setParams({ referralId: '' });
              }}>View all referrals</Button>
            ) : <Button icon="add" onPress={() => router.navigate('/add-patient')}>Add Patient</Button>}
          </View>
        </View>
        {referralId ? null : (
          <Card>
            <FormField label="Search referrals" value={search} onChangeText={(value) => { setSearch(value); setLimit(PAGE_SIZE); }} placeholder="Name, number, or service" />
            <View style={styles.filters}>{filters.map((item) => {
              const selected = filter === item.value;
              return <Pressable key={item.value} accessibilityRole="button" accessibilityState={{ selected }} aria-pressed={selected} onPress={() => { setFilter(item.value); setLimit(PAGE_SIZE); }} style={({ pressed }) => [styles.filter, selected && styles.filterSelected, pressed && styles.filterPressed]}><Text style={[styles.filterText, selected && styles.filterTextSelected]}>{item.label}</Text></Pressable>;
            })}</View>
          </Card>
        )}
        <RefreshNotice failed={[referrals.isRefetchError]} />
        {referrals.isLoadingError ? (
          <>
            <InlineNotice tone="error">{getErrorMessage(referrals.error, 'Could not load referrals.')}</InlineNotice>
            <Button variant="secondary" onPress={refresh} loading={refreshing}>Try again</Button>
          </>
        ) : null}
        {referralId && filtered.length === 0 && (referrals.data || referrals.isLoading) ? (
          <MissingReferral key={referralId} listUpdatedAt={referrals.dataUpdatedAt} failed={referrals.isError} />
        ) : referrals.isLoading ? <LoadingReferrals /> : !referrals.data ? null : filtered.length === 0 ? (
          <Card><Text style={styles.emptyTitle}>{(referrals.data ?? []).length ? 'No matching referrals' : 'No patients added yet'}</Text><Text style={styles.muted}>{(referrals.data ?? []).length ? 'Try a different search or status filter.' : 'Add a lead to create your first tracked referral.'}</Text></Card>
        ) : (
          <Card style={styles.results}>
            <View style={styles.resultsHeader}>
              <Text accessibilityRole="header" style={styles.resultsTitle}>{referralId ? 'Referral details' : 'Referral records'}</Text>
              {referralId ? null : <Text style={styles.muted}>{filtered.length} {filtered.length === 1 ? 'record' : 'records'}</Text>}
            </View>
            {filtered.slice(0, limit).map((item) => <PatientRecord key={item.id} item={item} />)}
            {filtered.length > limit ? (
              <View style={styles.patientRecord}><Button variant="secondary" onPress={() => setLimit(limit + PAGE_SIZE)}>Show more patients</Button></View>
            ) : null}
          </Card>
        )}
      </View>
    </Screen>
  );
}

/** One row. Rows that did not change are skipped while the list is searched, filtered or refreshed. */
const PatientRecord = memo(function PatientRecord({ item }: { item: Referral }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return (
    <View style={styles.patientRecord}>
      <View style={styles.cardHead}>
        <View style={styles.patientIdentity}>
          <Text style={styles.name}>{item.patient_name}</Text>
          <Text style={styles.phone}>{item.patient_phone_e164}</Text>
        </View>
        <StatusBadge status={item.status} />
      </View>
      <View style={styles.metaRow}><Text style={styles.metaLabel}>Treatment required</Text><Text style={styles.metaValue}>{item.service_interest || 'Not specified'}</Text></View>
      <View style={styles.metaRow}><Text style={styles.metaLabel}>Visit date</Text><Text style={styles.metaValue}>{item.visit_date ? formatReferralDate(item.visit_date) : 'Not scheduled'}</Text></View>
      <View style={styles.metaRow}><Text style={styles.metaLabel}>Date added</Text><Text style={styles.metaValue}>{formatReferralDate(item.referral_date, item.created_at)}</Text></View>
      {item.converted_at ? <View style={styles.metaRow}><Text style={styles.metaLabel}>Converted</Text><Text style={styles.metaValue}>{formatDate(item.converted_at)}</Text></View> : null}
    </View>
  );
});

function LoadingReferrals() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  return <Card><Text style={styles.muted}>Loading referral records…</Text></Card>;
}

/**
 * An opened referral that is not in the list. It can be newer than the list, so one fresh copy
 * has to arrive before the referral is called unavailable; later refreshes leave the text alone.
 */
function MissingReferral({ listUpdatedAt, failed }: { listUpdatedAt: number; failed: boolean }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [openedWith] = useState(listUpdatedAt);
  if (listUpdatedAt === openedWith && !failed) return <LoadingReferrals />;
  return <Card><Text style={styles.emptyTitle}>Referral unavailable</Text><Text style={styles.muted}>Check your Patients list or contact the clinic for help.</Text></Card>;
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  workspace: { width: '100%', maxWidth: 880, alignSelf: 'center', gap: Space.lg },
  pageHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
  pageActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space.sm, maxWidth: '100%' },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
  filter: { paddingHorizontal: Space.md, minHeight: 40, justifyContent: 'center', borderRadius: Radius.control, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  filterSelected: { backgroundColor: colors.softTeal, borderColor: colors.teal },
  filterPressed: { opacity: 0.75 },
  filterText: { color: colors.inkMuted, fontSize: 12, fontWeight: '600' },
  filterTextSelected: { color: colors.tealDark },
  results: { padding: 0, gap: 0, overflow: 'hidden' },
  resultsHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Space.sm, padding: Space.lg, backgroundColor: colors.subtle },
  resultsTitle: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  patientRecord: { padding: Space.lg, gap: Space.sm, borderTopWidth: 1, borderColor: colors.line },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm },
  patientIdentity: { flex: 1, gap: Space.xs },
  name: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  phone: { color: colors.inkMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
  metaRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: Space.md },
  metaLabel: { color: colors.inkMuted, fontSize: 12 },
  metaValue: { color: colors.ink, fontSize: 12, fontWeight: '600', flex: 1, textAlign: 'right' },
  emptyTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
}); }
