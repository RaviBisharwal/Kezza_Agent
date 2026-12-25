import { usesBrowserSession } from '@/lib/api-transport';

const STORAGE_KEY = 'kezza_patient_invitation_v1';
const invitationPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let pendingCode: string | null = null;

export function isPatientInvitation(code: unknown): code is string {
  return typeof code === 'string' && invitationPattern.test(code);
}

/**
 * Keeps the code from a patient's invitation link until the friend signs up, so the inviter is credited.
 * A phone's browser can reload the page while they read the SMS code, so there it is also kept in the tab's
 * storage, like a partner's referral code.
 */
export function rememberPatientInvitation(code: string) {
  if (!isPatientInvitation(code)) return;
  pendingCode = code.toLowerCase();
  if (!usesBrowserSession) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, pendingCode);
  } catch {
    // Without tab storage the invitation still applies until the page reloads.
  }
}

export function readPatientInvitation() {
  if (pendingCode || !usesBrowserSession) return pendingCode;
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    return isPatientInvitation(stored) ? stored.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function clearPatientInvitation() {
  pendingCode = null;
  if (!usesBrowserSession) return;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored.
  }
}
