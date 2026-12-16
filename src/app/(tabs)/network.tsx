import { useState } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { RefreshNotice } from '@/components/RefreshNotice';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { Skeleton } from '@/components/Skeleton';
import { StatTile } from '@/components/StatTile';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { usePartnerNetwork } from '@/features/referrals/hooks';
import { useReferralSharing } from '@/features/referrals/sharing';
import type { PartnerNetworkMember } from '@/features/referrals/types';
import { useAgentEarnings } from '@/features/wallet/hooks';
import { getErrorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { useManualRefresh } from '@/lib/refresh';

const count = new Intl.NumberFormat('en-IN');
const PAGE_SIZE = 30;

function statusLabel(status: string) {
  if (status === 'active') return 'Active';
  if (status === 'pending_verification') return 'Pending verification';
  const words = status.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default function NetworkScreen() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const network = usePartnerNetwork();
  const earnings = useAgentEarnings();
  const sharing = useReferralSharing();
  const { refreshing, refresh } = useManualRefresh([network, earnings, sharing.query]);
  const members = network.data ?? [];
  const [limit, setLimit] = useState(PAGE_SIZE);
  const sponsorCode = sharing.query.data?.sponsor_code;

  return (
    <Screen wide refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.tealDark} />}>
      <View style={styles.workspace}>
        <PageHeading title="Network" subtitle="Partners who joined Kezza with your partner code." />
        <RefreshNotice failed={[network.isRefetchError, earnings.isRefetchError, sharing.query.isRefetchError]} />
        <View style={styles.statRow}>
          <StatTile icon="users" label="Partners recruited" value={network.data ? count.format(members.length) : '—'} />
          <StatTile icon="trophy" tone="gold" label="Commission rate" value={earnings.data ? `${earnings.data.tier_percent}%` : '—'} />
        </View>

        <Card>
          <View style={styles.inviteHead}>
            <View aria-hidden style={styles.inviteIcon}><Icon name="user-plus" size={22} color={colors.tealDark} /></View>
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={styles.title}>Grow your network</Text>
              <Text style={styles.muted}>Share your partner code. Partners who sign up with it are linked to you.</Text>
            </View>
          </View>
          <View style={styles.codeRow}>
            <Text style={styles.codeLabel}>Partner code</Text>
            <Text selectable style={styles.code}>{sharing.partnerCode || '—'}</Text>
          </View>
          <Button icon="forward" disabled={!sharing.partnerCode} onPress={() => void sharing.sharePartnerCode()}>
            {sharing.copied === 'code' ? 'Partner code copied' : sharing.copyInstead ? 'Copy partner code' : 'Share partner code'}
          </Button>
          {sharing.actionError ? <InlineNotice tone="error">{sharing.actionError.message} <Text selectable>{sharing.actionError.text}</Text></InlineNotice> : null}
        </Card>

        {network.isLoadingError ? (
          <>
            <InlineNotice tone="error">{getErrorMessage(network.error, 'Could not load your network.')}</InlineNotice>
            <Button variant="secondary" loading={refreshing} onPress={refresh}>Try again</Button>
          </>
        ) : null}

        {network.isLoading ? (
          <Card>
            <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading your network…" style={styles.loading}>
              <Skeleton width="50%" height={14} />
              <Skeleton width="80%" height={12} />
              <Skeleton width="65%" height={12} />
            </View>
          </Card>
        ) : null}

        {network.data ? (
          <Card style={styles.list}>
            <View style={styles.listHeader}>
              <Text accessibilityRole="header" style={styles.title}>Your partners</Text>
              {members.length ? <Text style={styles.muted}>{count.format(members.length)} {members.length === 1 ? 'partner' : 'partners'}</Text> : null}
            </View>
            {members.length === 0 ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>No partners yet</Text>
                <Text style={styles.muted}>When someone signs up as a referral partner with your partner code, they appear here with the patients they add.</Text>
              </View>
            ) : members.slice(0, limit).map((member) => <MemberRow key={member.agent_code} member={member} />)}
            {members.length > limit ? (
              <View style={styles.member}><View style={styles.grow}><Button variant="secondary" onPress={() => setLimit(limit + PAGE_SIZE)}>Show more partners</Button></View></View>
            ) : null}
          </Card>
        ) : null}

        {sponsorCode !== undefined ? (
          <Card>
            <View style={styles.inviteHead}>
              <View aria-hidden style={styles.inviteIcon}><Icon name="user-check" size={22} color={colors.tealDark} /></View>
              <View style={styles.grow}>
                <Text accessibilityRole="header" style={styles.title}>How you joined</Text>
                <Text selectable style={styles.muted}>{sponsorCode ? `Referral partner ${sponsorCode}` : 'You registered directly with Kezza.'}</Text>
              </View>
            </View>
          </Card>
        ) : null}
      </View>
    </Screen>
  );
}

function MemberRow({ member }: { member: PartnerNetworkMember }) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const active = member.status === 'active';
  return (
    <View style={styles.member}>
      <View aria-hidden style={styles.avatar}><Text style={styles.avatarText}>{member.full_name.trim().charAt(0).toUpperCase() || 'P'}</Text></View>
      <View style={styles.grow}>
        <View style={styles.memberTop}>
          <Text style={styles.name} numberOfLines={1}>{member.full_name}</Text>
          <Text style={[styles.badge, active ? styles.activeBadge : styles.pendingBadge]}>{statusLabel(member.status)}</Text>
        </View>
        <Text style={styles.muted}>{member.agent_code} · Joined {formatDate(member.joined_at)}</Text>
        <Text style={styles.counts}>{count.format(member.total_referrals)} {member.total_referrals === 1 ? 'patient' : 'patients'} · {count.format(member.converted_count)} converted</Text>
      </View>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    workspace: { width: '100%', maxWidth: 740, alignSelf: 'center', gap: Space.lg },
    statRow: { flexDirection: 'row', gap: Space.sm },
    inviteHead: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    inviteIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    grow: { flex: 1, minWidth: 0, gap: 2 },
    title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
    muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
    codeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md, padding: Space.md, borderRadius: Radius.control, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.inputLine, backgroundColor: colors.subtle },
    codeLabel: { color: colors.inkMuted, fontSize: 12, fontWeight: '600' },
    code: { color: colors.tealDark, fontSize: 17, fontWeight: '800', letterSpacing: 0.6 },
    loading: { gap: Space.sm },
    list: { padding: 0, gap: 0, overflow: 'hidden' },
    listHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm, padding: Space.lg, backgroundColor: colors.subtle },
    empty: { padding: Space.lg, gap: Space.xs, borderTopWidth: 1, borderTopColor: colors.line },
    emptyTitle: { color: colors.ink, fontSize: 15, fontWeight: '700' },
    member: { flexDirection: 'row', gap: Space.md, padding: Space.lg, borderTopWidth: 1, borderTopColor: colors.line },
    avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    avatarText: { color: colors.tealDark, fontSize: 16, fontWeight: '800' },
    memberTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm },
    name: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '700' },
    badge: { fontSize: 11, fontWeight: '700', paddingHorizontal: Space.sm, paddingVertical: 3, borderRadius: Radius.control, overflow: 'hidden' },
    activeBadge: { color: colors.green, backgroundColor: colors.greenSoft },
    pendingBadge: { color: colors.amber, backgroundColor: colors.goldSoft },
    counts: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  });
}
