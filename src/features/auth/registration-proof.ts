import type { RegistrationRole } from './types';

// Keep the login phone and proof in memory so neither appears in navigation URLs.
let pending: { phone: string; resendAt: number; token?: string; roles?: RegistrationRole[] } | null = null;

export function beginPhoneVerification(phone: string, resendSeconds: number) {
  pending = { phone, resendAt: Date.now() + resendSeconds * 1000 };
}

export function pendingVerificationPhone() {
  return pending?.phone ?? '';
}

export function pendingResendTime() {
  return pending?.resendAt ?? 0;
}

export function holdRegistrationToken(phone: string, token: string, roles: RegistrationRole[]) {
  if (pending?.phone === phone) pending = { ...pending, token, roles };
}

export function allowedRegistrationRoles() {
  return pending?.roles ?? [];
}

export function readRegistrationToken(phone: string) {
  return pending?.phone === phone ? pending.token ?? null : null;
}

export function clearPhoneVerification() {
  pending = null;
}
