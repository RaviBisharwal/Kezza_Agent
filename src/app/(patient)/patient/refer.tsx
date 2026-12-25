import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { useState } from 'react';
import { Platform, RefreshControl, Share, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { RefreshNotice } from '@/components/RefreshNotice';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { StatTile } from '@/components/StatTile';
import { StatusBadge } from '@/components/StatusBadge';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useCreatePatientInvitation, usePatientAttribution, usePatientInvitation } from '@/features/patient/hooks';
import { formatPoints, PatientError, PatientLoading } from '@/features/patient/PatientUI';
import { getErrorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { useManualRefresh } from '@/lib/refresh';
import { useAuthStore } from '@/store/auth-store';

export default function PatientReferralScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  // Referral partners invite people with their partner link, so their referrals and commission are tracked.
  const isPartner = useAuthStore((state) => state.user?.role === 'agent');
  const chooseApp = useAuthStore((state) => state.chooseApp);
  const attribution = usePatientAttribution();
  const invitation = usePatientInvitation(!isPartner);
  const { refreshing, refresh } = useManualRefresh(isPartner ? [attribution] : [attribution, invitation]);
  const createInvitation = useCreatePatientInvitation();
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const data = attribution.data;
  // The server's link uses the clinic's public web address, so it opens for people without the app.
  const invitationLink = invitation.data?.code
    ? invitation.data.link || Linking.createURL('patient-invite', { queryParams: { code: invitation.data.code } })
    : null;

  async function copyLink() {
    if (!invitationLink) return;
    try {
      if (!await Clipboard.setStringAsync(invitationLink)) throw new Error('Clipboard unavailable');
      setNotice({ tone: 'success', text: 'Invitation link copied.' });
    } catch {
      setNotice({ tone: 'error', text: 'Select the link to copy it.' });
    }
  }

  async function shareLink() {
    if (!invitationLink) return;
    try {
      await Share.share({ message: `Join me on Kezza Healthcare ${invitationLink}` });
    } catch (error) {
      setNotice({ tone: 'error', text: getErrorMessage(error, 'Could not open sharing. Copy the link to send it.') });
    }
  }

  return (
    <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.tealDark} />}>
      <PageHeading title="Refer a Friend" subtitle="Invite friends and family to Kezza Healthcare." />
      <RefreshNotice failed={[attribution.isRefetchError, invitation.isRefetchError]} />
      {isPartner ? (
        <Card>
          <View style={styles.head}>
            <View aria-hidden style={styles.headIcon}><Icon name="briefcase" size={22} color={colors.tealDark} /></View>
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={styles.title}>You’re a Kezza referral partner</Text>
              <Text style={styles.text}>Invite people with your partner link so your referrals and commission are tracked.</Text>
            </View>
          </View>
          <Button icon="forward" onPress={() => void chooseApp('agent')}>Open partner app</Button>
        </Card>
      ) : null}
      {!isPartner && invitation.isLoading ? <PatientLoading label="Loading invitations…" /> : null}
      {!isPartner && invitation.isLoadingError ? <PatientError error={invitation.error} onRetry={() => void invitation.refetch()} /> : null}
      {!isPartner && invitation.data ? (
        <Card>
          <View style={styles.head}>
            <View aria-hidden style={styles.headIcon}><Icon name="gift" size={24} color={colors.tealDark} /></View>
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={styles.title}>Your invitation</Text>
              <Text style={styles.text}>Friends who sign up with your link are counted here.</Text>
            </View>
          </View>
          <StatTile icon="users" tone="green" label="Verified signups" value={formatPoints(invitation.data.successful_signups)} />
          {invitationLink ? (
            <>
              <View style={styles.linkBox}>
                <Icon name="link" size={16} color={colors.inkMuted} />
                <Text selectable style={[styles.text, styles.grow]}>{invitationLink}</Text>
              </View>
              {Platform.OS !== 'web' ? <Button onPress={() => void shareLink()}>Share invitation</Button> : null}
              <Button variant="secondary" onPress={() => void copyLink()}>Copy invitation link</Button>
            </>
          ) : <Button loading={createInvitation.isPending} onPress={() => createInvitation.mutate()}>Create invitation link</Button>}
          {notice ? <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice> : null}
          {createInvitation.isError ? <InlineNotice tone="error">{getErrorMessage(createInvitation.error, 'Could not create an invitation link.')}</InlineNotice> : null}
        </Card>
      ) : null}
      {attribution.isLoading ? <PatientLoading label="Loading your referral…" /> : null}
      {attribution.isLoadingError ? <PatientError error={attribution.error} onRetry={() => void attribution.refetch()} /> : null}
      {data ? (
        <Card>
          <View style={styles.head}>
            <View aria-hidden style={styles.headIcon}><Icon name="user-check" size={22} color={colors.tealDark} /></View>
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={styles.title}>How you joined</Text>
              {data.has_referral ? (
                <>
                  {data.referring_agent_code ? <Text style={styles.text}>Referral partner {data.referring_agent_code}</Text> : null}
                  {data.converted_at ? <Text style={styles.text}>Converted on {formatDate(data.converted_at)}</Text> : null}
                </>
              ) : <Text style={styles.text}>You registered directly with Kezza.</Text>}
            </View>
          </View>
          {data.has_referral && data.status ? <StatusBadge status={data.status} /> : null}
        </Card>
      ) : null}
    </Screen>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    headIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    grow: { flex: 1, minWidth: 0, gap: 2 },
    title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
    text: { color: colors.inkMuted, fontSize: 14, lineHeight: 20 },
    linkBox: { flexDirection: 'row', alignItems: 'center', gap: Space.sm, padding: Space.md, borderRadius: Radius.control, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.inputLine, backgroundColor: colors.subtle },
  });
}
