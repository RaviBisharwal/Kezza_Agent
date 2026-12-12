import Feather from '@expo/vector-icons/Feather';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps } from 'react';

// Feather supplies the line icons. These few have no Feather equivalent.
const community = {
  wallet: 'wallet-outline',
  qr: 'qrcode',
  stethoscope: 'stethoscope',
  coins: 'hand-coin-outline',
  trophy: 'trophy-outline',
  'shield-check': 'shield-check-outline',
  rupee: 'currency-inr',
} as const satisfies Record<string, ComponentProps<typeof MaterialCommunityIcons>['name']>;

type CommunityName = keyof typeof community;
export type IconName = ComponentProps<typeof Feather>['name'] | CommunityName;

function isCommunity(name: IconName): name is CommunityName {
  return Object.hasOwn(community, name);
}

/** Decorative line icon; the control or text next to it carries the accessible name. */
export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color: string }) {
  return isCommunity(name)
    ? <MaterialCommunityIcons aria-hidden name={community[name]} size={size} color={color} />
    : <Feather aria-hidden name={name} size={size} color={color} />;
}
