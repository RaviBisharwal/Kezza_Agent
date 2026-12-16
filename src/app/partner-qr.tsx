import { StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { QrCode } from '@/components/QrCode';
import { BackBar, Card, goBack, PageHeading, Screen } from '@/components/Screen';
import { Skeleton } from '@/components/Skeleton';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useReferralSharing } from '@/features/referrals/sharing';
import { getErrorMessage } from '@/lib/errors';

const QR_SIZE = 232;

/** The partner's referral link as a QR code, with the partner code beneath it. */
export default function PartnerQrScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const sharing = useReferralSharing();
  const { query, link, partnerCode, copied, actionError, copyInstead } = sharing;

  return (
    <Screen header={<BackBar label="Home" onPress={() => goBack('/(tabs)')} />}>
      <PageHeading title="My QR Code" subtitle="New patients and partners can scan this with their phone camera to sign up with your referral." centered />
      <Card style={styles.card}>
        {query.isLoading ? (
          <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading your QR code…">
            <Skeleton width={QR_SIZE} height={QR_SIZE} radius={Radius.panel} />
          </View>
        ) : null}
        {query.isError ? (
          <>
            <InlineNotice tone="error">{getErrorMessage(query.error, 'Could not load your referral link.')}</InlineNotice>
            <Button variant="secondary" loading={query.isRefetching} onPress={() => void query.refetch()}>Try again</Button>
          </>
        ) : null}
        {link ? <View style={styles.qrFrame}><QrCode value={link} size={QR_SIZE} label="QR code for your referral link" /></View> : null}
        {partnerCode ? (
          <View style={styles.codeBlock}>
            <Text style={styles.codeLabel}>Partner code</Text>
            <Text selectable style={styles.code}>{partnerCode}</Text>
          </View>
        ) : null}
      </Card>
      <Button icon="forward" disabled={!link} onPress={() => void sharing.shareLink()}>
        {copied === 'link' ? 'Link copied' : copyInstead ? 'Copy referral link' : 'Share referral link'}
      </Button>
      <Button variant="secondary" disabled={!partnerCode} onPress={() => void sharing.copyText(partnerCode, 'code')}>
        {copied === 'code' ? 'Partner code copied' : 'Copy partner code'}
      </Button>
      {actionError ? (
        <InlineNotice tone="error">{actionError.message} <Text selectable>{actionError.text}</Text></InlineNotice>
      ) : null}
    </Screen>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    card: { alignItems: 'center', gap: Space.lg, paddingVertical: Space.xl },
    qrFrame: { padding: Space.sm, borderRadius: Radius.panel + 4, borderWidth: 1, borderColor: colors.line, backgroundColor: '#FFFFFF' },
    codeBlock: { alignItems: 'center', gap: Space.xs },
    codeLabel: { color: colors.inkMuted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.6 },
    code: { color: colors.tealDark, fontSize: 22, fontWeight: '800', letterSpacing: 1, fontVariant: ['tabular-nums'] },
  });
}
