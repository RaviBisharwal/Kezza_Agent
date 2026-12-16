import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { Platform, Share } from 'react-native';
import { useAgentReferralCode } from './hooks';

export type CopyKind = 'code' | 'link';

/**
 * Copy and share actions for the partner's referral link and partner code, shared by the
 * partner home, the QR code screen and the network tab. Browsers without a share sheet copy instead.
 */
export function useReferralSharing() {
  const query = useAgentReferralCode();
  const [copied, setCopied] = useState<CopyKind | null>(null);
  const [actionError, setActionError] = useState<{ message: string; text: string } | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const link = query.data?.referral_link ?? '';
  const partnerCode = query.data?.agent_code ?? '';
  const copyInstead = Platform.OS === 'web' && typeof globalThis.navigator?.share !== 'function';

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  async function copyText(text: string, kind: CopyKind) {
    if (!text) return;
    clearTimeout(copyTimer.current);
    setCopied(null);
    setActionError(null);
    try {
      if (!await Clipboard.setStringAsync(text)) throw new Error('Clipboard unavailable');
      setCopied(kind);
      copyTimer.current = setTimeout(() => setCopied(null), 1800);
    } catch {
      setActionError({ message: `Could not copy the ${kind}. Select it to copy manually.`, text });
    }
  }

  async function share(message: string, text: string, kind: CopyKind) {
    if (!text) return;
    if (copyInstead) {
      await copyText(text, kind);
      return;
    }
    setActionError(null);
    try {
      await Share.share({ message });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setActionError({ message: 'Could not open sharing. Select the text to copy it manually.', text });
    }
  }

  return {
    query,
    link,
    partnerCode,
    copied,
    actionError,
    copyInstead,
    copyText,
    shareLink: () => share(`Join Kezza with my referral link: ${link}`, link, 'link'),
    sharePartnerCode: () => share(
      `Join me as a Kezza Healthcare referral partner: ${link}\nWhen you sign up, choose "Referral partner". My partner code is ${partnerCode}.`,
      partnerCode,
      'code',
    ),
  };
}
