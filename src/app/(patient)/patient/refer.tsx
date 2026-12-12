import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { useState } from 'react';
import { Platform, RefreshControl, Share, Text } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { StatusBadge } from '@/components/StatusBadge';
import { useAppColors } from '@/constants/theme';
import { useCreatePatientInvitation, usePatientAttribution, usePatientInvitation } from '@/features/patient/hooks';
import { formatPoints, PatientError, PatientLoading } from '@/features/patient/PatientUI';
import { getErrorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';

export default function PatientReferralScreen() {
  const colors = useAppColors();
  const attribution = usePatientAttribution();
  const invitation = usePatientInvitation();
  const createInvitation = useCreatePatientInvitation();
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const data = attribution.data;
  const invitationLink = invitation.data?.code ? Linking.createURL('patient-invite', { queryParams: { code: invitation.data.code } }) : null;
  const textStyle = { color: colors.inkMuted, fontSize: 14, lineHeight: 20 };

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

  function refresh() {
    void attribution.refetch();
    void invitation.refetch();
  }

  return (
    <Screen refreshControl={<RefreshControl refreshing={attribution.isRefetching || invitation.isRefetching} onRefresh={refresh} tintColor={colors.tealDark} />}>
      <PageHeading title="Refer a friend" />
      {invitation.isLoading ? <PatientLoading label="Loading invitations…" /> : null}
      {invitation.isError ? <PatientError error={invitation.error} onRetry={() => void invitation.refetch()} /> : null}
      {invitation.data ? (
        <Card>
          <Text accessibilityRole="header" style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>Your invitation</Text>
          <Text style={textStyle}>Verified signups {formatPoints(invitation.data.successful_signups)}</Text>
          {invitationLink ? (
            <>
              <Text selectable style={textStyle}>{invitationLink}</Text>
              {Platform.OS !== 'web' ? <Button onPress={() => void shareLink()}>Share invitation</Button> : null}
              <Button variant="secondary" onPress={() => void copyLink()}>Copy invitation link</Button>
            </>
          ) : <Button loading={createInvitation.isPending} onPress={() => createInvitation.mutate()}>Create invitation link</Button>}
          {notice ? <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice> : null}
          {createInvitation.isError ? <InlineNotice tone="error">{getErrorMessage(createInvitation.error, 'Could not create an invitation link.')}</InlineNotice> : null}
        </Card>
      ) : null}
      {attribution.isLoading ? <PatientLoading label="Loading your referral…" /> : null}
      {attribution.isError ? <PatientError error={attribution.error} onRetry={() => void attribution.refetch()} /> : null}
      {data ? (
        <Card>
          <Text accessibilityRole="header" style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>How you joined</Text>
          {data.has_referral ? (
            <>
              {data.referring_agent_code ? <Text style={textStyle}>Referral partner {data.referring_agent_code}</Text> : null}
              {data.status ? <StatusBadge status={data.status} /> : null}
              {data.converted_at ? <Text style={textStyle}>Converted on {formatDate(data.converted_at)}</Text> : null}
            </>
          ) : <Text style={textStyle}>You registered directly with Kezza.</Text>}
        </Card>
      ) : null}
    </Screen>
  );
}
