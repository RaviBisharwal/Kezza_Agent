const invitationPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let pendingCode: string | null = null;

export function isPatientInvitation(code: unknown): code is string {
  return typeof code === 'string' && invitationPattern.test(code);
}

export function rememberPatientInvitation(code: string) {
  if (isPatientInvitation(code)) pendingCode = code.toLowerCase();
}

export function readPatientInvitation() {
  return pendingCode;
}

export function clearPatientInvitation() {
  pendingCode = null;
}
