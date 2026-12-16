import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { api } from '@/lib/api';
import { AppError, getErrorMessage } from '@/lib/errors';
import { LIVE_REFRESH_MS, useScreenActive } from '@/lib/refresh';
import { useAuthStore } from '@/store/auth-store';
import { parseReferralDate } from './dates';
import type { CreateLeadPayload, PartnerNetworkMember, Referral, ReferralBranch, ReferralCodeInfo } from './types';

export const referralKeys = {
  list: ['agent-referrals'] as const,
  code: ['agent-referral-code'] as const,
  branches: ['referral-branches'] as const,
  network: ['partner-network'] as const,
};

export class DuplicateReferralError extends AppError {
  constructor(message: string, readonly referralId?: string) {
    super(message);
  }
}

function isReferral(value: unknown): value is Referral {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<Referral>;
  return typeof row.id === 'string'
    && typeof row.patient_name === 'string'
    && typeof row.patient_phone_e164 === 'string'
    && typeof row.referring_agent_id === 'string'
    && typeof row.created_at === 'string'
    && (row.referral_date == null || (typeof row.referral_date === 'string' && parseReferralDate(row.referral_date) !== null))
    && (row.visit_date == null || (typeof row.visit_date === 'string' && parseReferralDate(row.visit_date) !== null))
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
    && Number.isFinite(summary.converted_count)
    && (summary.sponsor_code == null || typeof summary.sponsor_code === 'string');
}

/**
 * Patients and partners change when the clinic or another partner acts, so their lists refresh on
 * their own, like the wallet, while a signed-in partner has the screen in front.
 */
function useLiveList() {
  const isPartner = useAuthStore((state) => Boolean(state.user?.agentId));
  const screenActive = useScreenActive();
  return {
    enabled: isPartner && screenActive,
    staleTime: 0,
    // A list that never loaded keeps its error and "Try again" on screen instead of flashing back to loading.
    refetchInterval: (query: { state: { data?: unknown } }) => query.state.data === undefined ? false as const : LIVE_REFRESH_MS,
  };
}

export function useAgentReferrals() {
  return useQuery({
    ...useLiveList(),
    queryKey: referralKeys.list,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/referrals', { signal });
      if (!Array.isArray(data) || !data.every(isReferral)) throw new AppError('The API returned invalid referral records.');
      return data;
    },
  });
}

function isPartnerNetworkMember(value: unknown): value is PartnerNetworkMember {
  if (!value || typeof value !== 'object') return false;
  const member = value as Partial<PartnerNetworkMember>;
  return typeof member.agent_code === 'string'
    && typeof member.full_name === 'string'
    && typeof member.status === 'string'
    && typeof member.joined_at === 'string'
    && Number.isSafeInteger(member.total_referrals)
    && Number.isSafeInteger(member.converted_count);
}

/** Partners who joined with the signed-in partner's code. */
export function usePartnerNetwork() {
  return useQuery({
    ...useLiveList(),
    queryKey: referralKeys.network,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/referrals/network', { signal });
      if (!Array.isArray(data) || !data.every(isPartnerNetworkMember)) throw new AppError('The API returned an invalid partner network.');
      return data;
    },
  });
}

export function isReferralBranch(value: unknown): value is ReferralBranch {
  if (!value || typeof value !== 'object') return false;
  const branch = value as Partial<ReferralBranch>;
  return typeof branch.branch_id === 'string' && typeof branch.name === 'string'
    && typeof branch.code === 'string' && typeof branch.city === 'string';
}

export function useReferralBranches(enabled = true) {
  return useQuery({
    queryKey: referralKeys.branches,
    enabled,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/referrals/branches', { signal });
      if (!Array.isArray(data) || !data.every(isReferralBranch)) throw new AppError('The API returned invalid clinic branches.');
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
      try {
        const { data } = await api.post<unknown>('/referrals/lead', payload);
        if (!isReferral(data)) throw new AppError('The API did not return a usable referral. Check your Patients list before trying again.');
        return data;
      } catch (error) {
        if (isAxiosError<{ code?: unknown; referral_id?: unknown }>(error)) {
          const response = error.response;
          if (response?.status === 400 && response.data?.code === 'referral_already_exists') {
            const id = response.data.referral_id;
            throw new DuplicateReferralError(
              getErrorMessage(error, 'This mobile number already has a referral.'),
              typeof id === 'string' ? id : undefined,
            );
          }
        }
        throw error;
      }
    },
    onSettled: (referral, error) => {
      if (!referral && !(error instanceof DuplicateReferralError && error.referralId)) return;
      void queryClient.invalidateQueries({ queryKey: referralKeys.list });
      void queryClient.invalidateQueries({ queryKey: referralKeys.code });
      void queryClient.invalidateQueries({ queryKey: ['agent-rewards'] });
    },
  });
}
