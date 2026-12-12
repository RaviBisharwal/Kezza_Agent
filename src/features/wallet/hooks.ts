import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api } from '@/lib/api';
import { AppError } from '@/lib/errors';
import { useAuthStore } from '@/store/auth-store';
import type { AgentEarnings, AgentRewards, CommissionEntry, CurrencyTotals, PointCycle, RewardClaim } from './types';

const EARNINGS_REFRESH_INTERVAL_MS = 5_000;

function subscribeToAppState(onChange: () => void) {
  const subscription = AppState.addEventListener('change', onChange);
  return () => subscription.remove();
}

function isAppActive() {
  return AppState.currentState === 'active' || AppState.currentState == null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCurrencyTotals(value: unknown): value is CurrencyTotals {
  return isRecord(value)
    && Number.isFinite(value.pending_minor_units)
    && Number.isFinite(value.approved_minor_units)
    && Number.isFinite(value.paid_minor_units)
    && Number.isFinite(value.total_earned_minor_units);
}

function isCommissionEntry(value: unknown): value is CommissionEntry {
  return isRecord(value)
    && typeof value.id === 'string'
    && (value.tier_name == null || typeof value.tier_name === 'string')
    && (value.treatment_name == null || typeof value.treatment_name === 'string')
    && (value.treatment_amount_minor_units == null || Number.isSafeInteger(value.treatment_amount_minor_units))
    && (value.treatment_points == null || (typeof value.treatment_points === 'number' && Number.isFinite(value.treatment_points) && value.treatment_points >= 0))
    && Number.isFinite(value.tier_percent)
    && Number.isFinite(value.amount_minor_units)
    && typeof value.currency === 'string'
    && typeof value.status === 'string'
    && typeof value.created_at === 'string'
    && (value.approved_at == null || typeof value.approved_at === 'string')
    && (value.reversal_of_id == null || typeof value.reversal_of_id === 'string');
}

function isAgentEarnings(value: unknown): value is AgentEarnings {
  if (!isCurrencyTotals(value)) return false;
  const earnings = value as Partial<AgentEarnings>;
  return typeof earnings.agent_code === 'string'
    && typeof earnings.commission_tier === 'string'
    && Number.isFinite(earnings.tier_percent)
    && Number.isFinite(earnings.eligible_direct_agents)
    && isRecord(earnings.earnings_by_currency)
    && Object.values(earnings.earnings_by_currency).every(isCurrencyTotals)
    && Array.isArray(earnings.ledger)
    && earnings.ledger.every(isCommissionEntry);
}

export function useAgentEarnings() {
  const agentId = useAuthStore((state) => state.user?.agentId);
  const focused = useIsFocused();
  const active = useSyncExternalStore(subscribeToAppState, isAppActive, () => true);
  const shouldRefresh = Boolean(agentId) && focused && active;
  const earnings = useQuery({
    queryKey: ['agent-earnings', agentId],
    enabled: shouldRefresh,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/wallet/agent', { signal });
      if (!isAgentEarnings(data)) throw new AppError('The API returned an invalid earnings report.');
      return data;
    },
    refetchInterval: shouldRefresh ? EARNINGS_REFRESH_INTERVAL_MS : false,
  });
  const { refetch } = earnings;
  useEffect(() => {
    if (shouldRefresh) void refetch({ cancelRefetch: false });
  }, [shouldRefresh, refetch]);

  return earnings;
}

function hasAmounts(value: Record<string, unknown>, names: readonly string[]) {
  return names.every((name) => Number.isSafeInteger(value[name]));
}

/** A 1,00,000-point cycle as the API reports it, in hundredths of a point. */
export function isPointCycle(value: unknown): value is PointCycle {
  return isRecord(value)
    && hasAmounts(value, ['current_hundredths', 'threshold_hundredths', 'lifetime_hundredths', 'completed_cycles', 'version'])
    && (value.remaining_hundredths === undefined || Number.isSafeInteger(value.remaining_hundredths))
    && Number(value.threshold_hundredths) > 0
    && Number(value.current_hundredths) >= 0
    && Number(value.current_hundredths) < Number(value.threshold_hundredths);
}

function isClaim(value: unknown): value is RewardClaim {
  return isRecord(value) && typeof value.id === 'string' && typeof value.status === 'string'
    && typeof value.created_at === 'string'
    && hasAmounts(value, ['cash_minor_units', 'treatment_credit_minor_units', 'consumed_coin_hundredths',
      'cash_paid_minor_units', 'treatment_credit_used_minor_units', 'available_cash_minor_units', 'available_treatment_credit_minor_units']);
}

function isAgentRewards(value: unknown): value is AgentRewards {
  return isRecord(value) && hasAmounts(value, [
    'approved_treatment_minor_units', 'referral_points', 'manual_points', 'bonus_points', 'claimable_blocks', 'treatment_coin_hundredths',
    'threshold_coin_hundredths', 'cash_payable_minor_units', 'treatment_credit_minor_units',
  ]) && Number(value.threshold_coin_hundredths) > 0
    && (value.point_cycle === undefined || isPointCycle(value.point_cycle))
    && ['total_earned_points', 'treatment_points', 'pending_treatment_points'].every((field) => {
      const amount = value[field];
      return amount === undefined || (typeof amount === 'number' && Number.isFinite(amount) && amount >= 0);
    })
    && (value.next_expiry_at === null || typeof value.next_expiry_at === 'string')
    && Array.isArray(value.claims) && value.claims.every(isClaim)
    && Array.isArray(value.credits) && value.credits.every((row: unknown) => isRecord(row)
      && typeof row.id === 'string' && ['referral', 'manual', 'treatment'].includes(String(row.kind))
      && typeof row.created_at === 'string' && typeof row.expires_at === 'string' && typeof row.status === 'string'
      && (row.patient_name == null || typeof row.patient_name === 'string')
      && hasAmounts(row, ['amount_hundredths', 'remaining_hundredths']))
    && Array.isArray(value.treatments) && value.treatments.every((row: unknown) => isRecord(row)
      && typeof row.id === 'string' && typeof row.patient_name === 'string' && typeof row.treatment_name === 'string'
      && typeof row.created_at === 'string' && typeof row.status === 'string' && Number.isSafeInteger(row.collected_minor_units)
      && (row.approved_amount_minor_units === null || Number.isSafeInteger(row.approved_amount_minor_units)));
}

export function useAgentRewards() {
  const agentId = useAuthStore((state) => state.user?.agentId);
  const focused = useIsFocused();
  const active = useSyncExternalStore(subscribeToAppState, isAppActive, () => true);
  return useQuery({
    queryKey: ['agent-rewards', agentId],
    enabled: Boolean(agentId) && focused && active,
    staleTime: 0,
    refetchInterval: EARNINGS_REFRESH_INTERVAL_MS,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/wallet/agent/rewards', { signal });
      if (!isAgentRewards(data)) throw new AppError('Could not read the reward wallet. Refresh and try again.');
      return data;
    },
  });
}

export function useClaimRewards() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (requestId: string) => {
      const { data } = await api.post<unknown>('/wallet/agent/rewards/claims', { request_id: requestId });
      if (!isClaim(data)) throw new AppError('Could not read the claim receipt. Check your claim history.');
      return data;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['agent-rewards'] }),
  });
}
