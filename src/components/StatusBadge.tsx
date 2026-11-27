import { StyleSheet, Text, View } from 'react-native';
import { useAppColors } from '@/constants/theme';
import type { ReferralStatus } from '@/features/referrals/types';

const referralLabels: Record<ReferralStatus, string> = {
  registered: 'Registered',
  contacted: 'Contacted',
  consultation_booked: 'Consultation booked',
  converted: 'Converted',
  not_converted: 'Not converted',
  rejected: 'Closed',
};

export function StatusBadge({ status }: { status: ReferralStatus }) {
  const colors = useAppColors();
  const styles = createStyles();
  const positive = status === 'converted';
  const progress = status === 'contacted' || status === 'consultation_booked';
  const palette = positive
    ? { bg: colors.greenSoft, fg: colors.green }
    : progress
    ? { bg: colors.amberSoft, fg: colors.amber }
    : { bg: colors.softTeal, fg: colors.tealDark };
  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <Text style={[styles.text, { color: palette.fg }]}>{Object.prototype.hasOwnProperty.call(referralLabels, status) ? referralLabels[status] : 'Unknown status'}</Text>
    </View>
  );
}

export type CommissionStatus = 'pending' | 'approved' | 'paid' | 'reversed';

const commissionLabels: Record<CommissionStatus, string> = {
  pending: 'Pending approval',
  approved: 'Approved',
  paid: 'Paid',
  reversed: 'Reversed',
};

export function CommissionStatusBadge({ status }: { status: CommissionStatus | string }) {
  const colors = useAppColors();
  const styles = createStyles();
  const isApproved = status === 'approved';
  const isPaid = status === 'paid';
  const isPending = status === 'pending';
  const known = Object.prototype.hasOwnProperty.call(commissionLabels, status);
  const palette = isApproved
    ? { bg: colors.greenSoft, fg: colors.green }
    : isPaid
    ? { bg: colors.softTeal, fg: colors.tealDark }
    : isPending
    ? { bg: colors.amberSoft, fg: colors.amber }
    : status === 'reversed'
    ? { bg: colors.redSoft, fg: colors.red }
    : { bg: colors.canvas, fg: colors.inkMuted };

  const label = known ? commissionLabels[status as CommissionStatus] : 'Unknown status';

  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <Text style={[styles.text, { color: palette.fg }]}>{label}</Text>
    </View>
  );
}

function createStyles() { return StyleSheet.create({
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    alignSelf: 'flex-start',
  },
  text: {
    fontSize: 11,
    fontWeight: '800',
  },
}); }
