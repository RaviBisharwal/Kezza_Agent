import { useMutation, useMutationState } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { AgentAuthResponse, OtpRequestResponse, OtpVerifyResponse, RegistrationRole } from './types';

const otpRequestKey = ['auth', 'otp-request'] as const;

export function useAuthSubmission() {
  const running = useRef(false);
  const [pending, setPending] = useState(false);

  async function run(submit: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    try {
      await submit();
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return { pending, run };
}

export function useRequestOtp() {
  return useMutation({
    mutationKey: otpRequestKey,
    mutationFn: async (phone_e164: string) => (await api.post<OtpRequestResponse>('/auth/otp/request', { phone_e164 })).data,
  });
}

export function useDevelopmentOtp(phone: string) {
  const codes = useMutationState({
    filters: { mutationKey: otpRequestKey, exact: true, status: 'success' },
    select: (mutation) => mutation.state.variables === phone
      ? { code: (mutation.state.data as OtpRequestResponse | undefined)?.dev_code }
      : null,
  });
  return codes.filter(Boolean).at(-1)?.code;
}

export function useVerifyOtp() {
  return useMutation({
    // The response carries a session or registration credential; do not keep it in the cache.
    gcTime: 0,
    mutationFn: async (payload: { phone_e164: string; otp_code: string }) => (await api.post<OtpVerifyResponse>('/auth/otp/verify', payload)).data,
  });
}

export function useRegisterAccount() {
  return useMutation({
    gcTime: 0,
    mutationFn: async (payload: { phone_e164: string; full_name: string; role: RegistrationRole; registration_token: string; referral_code?: string; patient_invitation_code?: string }) =>
      (await api.post<AgentAuthResponse>('/auth/register', payload)).data,
  });
}

export function useAdminLogin() {
  return useMutation({
    gcTime: 0,
    mutationFn: async (payload: { email: string; password: string; totp_code?: string }) =>
      (await api.post<AgentAuthResponse>('/auth/admin/login', payload)).data,
  });
}
