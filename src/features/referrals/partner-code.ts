import { usesBrowserSession } from '@/lib/api-transport';

const STORAGE_KEY = 'kezza_partner_code_v1';
const partnerCodePattern = /^AGT-[A-Z0-9]{6,36}$/;
let pendingCode: string | null = null;

/** The partner code in a referral link, or null when the link is incomplete. */
export function parsePartnerCode(value: unknown): string | null {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return partnerCodePattern.test(code) ? code : null;
}

/**
 * Keeps the code from a referral link until the person signs up. A phone's browser can reload the page while
 * they read the SMS code, so there it is also kept in the tab's storage.
 */
export function rememberPartnerCode(code: string) {
  pendingCode = code;
  if (!usesBrowserSession) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Without tab storage the code still applies until the page reloads.
  }
}

export function readPartnerCode() {
  if (pendingCode || !usesBrowserSession) return pendingCode;
  try {
    return parsePartnerCode(sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function clearPartnerCode() {
  pendingCode = null;
  if (!usesBrowserSession) return;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored.
  }
}
