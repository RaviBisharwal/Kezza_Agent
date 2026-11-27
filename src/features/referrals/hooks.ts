import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { AppError } from '@/lib/errors';
import { parseReferralDate } from './dates';
import type { CreateLeadPayload, Referral, ReferralCodeInfo } from './types';

export const referralKeys = {
  list: ['agent-referrals'] as const,
  code: ['agent-referral-code'] as const,
};

function isReferral(value: unknown): value is Referral {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<Referral>;
  return typeof row.id === 'string'
    && typeof row.patient_name === 'string'
    && typeof row.patient_phone_e164 === 'string'
    && typeof row.referring_agent_id === 'string'
    && typeof row.created_at === 'string'
    && (row.referral_date == null || (typeof row.referral_date === 'string' && parseReferralDate(row.referral_date) !== null))
    && (row.converted_at == null || typeof row.converted_at === 'string')
    && (row.service_interest == null || typeof row.service_interest === 'string')
    && typeof row.status === 'string';
}

function isReferralCodeInfo(value: unknown): value is ReferralCodeInfo {
  if (!value || typeof value !== 'object') return false;
  const summary = value as Partial<ReferralCodeInfo>;
  return typeof summary.agent_code === 'string'
    && typeof summary.referral_link === 'string'
    && Number.isFinite(summary.total_referrals)
    && Number.isFinite(summary.converted_count);
}

export function useAgentReferrals() {
  return useQuery({
    queryKey: referralKeys.list,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/referrals', { signal });
      if (!Array.isArray(data) || !data.every(isReferral)) throw new AppError('The API returned invalid referral records.');
      return data;
    },
  });
}

export function useAgentReferralCode() {
  return useQuery({
    queryKey: referralKeys.code,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/referrals/my-code', { signal });
      if (!isReferralCodeInfo(data)) throw new AppError('The API returned an invalid referral code summary.');
      return data;
    },
  });
}

export function useCreateReferralLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateLeadPayload) => {
      const { data } = await api.post<unknown>('/referrals/lead', payload);
      if (!isReferral(data)) throw new AppError('The API did not return a usable referral. Check your Patients list before trying again.');
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: referralKeys.list });
      void queryClient.invalidateQueries({ queryKey: referralKeys.code });
      void queryClient.invalidateQueries({ queryKey: ['agent-rewards'] });
    },
  });
}
