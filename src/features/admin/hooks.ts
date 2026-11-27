import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { parseReferralDate } from '@/features/referrals/dates';
import type { AdminAgent, AdminOverview, AdminPatient, AdminReferral, ApprovalResponse, BatchApprovalResponse, BranchFinancial, PendingCommission } from './types';

export type AdminReportFilters = { startDate?: string; endDate?: string; agentId?: string; treatment?: string; ready?: boolean };

export class AdminReportContractError extends Error {
  constructor() {
    super('The API response does not match the admin report contract.');
    this.name = 'AdminReportContractError';
  }
}

type Fields<T> = { [Key in keyof T]: 'string' | 'nullableString' | 'number' | 'boolean' | 'optionalDate' };

const overviewFields: Fields<AdminOverview> = {
  patients: 'number', active_patients: 'number', active_agents: 'number', total_agents: 'number',
  inactive_agents: 'number', total_referrals: 'number', successful_conversions: 'number',
  pending_commissions: 'number', pending_commission_minor_units: 'number', active_branches: 'number',
  open_referrals: 'number', loyalty_points_issued: 'number', loyalty_points_redeemed: 'number',
  loyalty_points_available: 'number', approved_commissions_minor_units: 'number', paid_commissions_minor_units: 'number',
  verified_payments_minor_units: 'number', currency: 'string',
};

const branchFields: Fields<BranchFinancial> = {
  branch_id: 'string', code: 'string', name: 'string', city: 'string', is_active: 'boolean',
  verified_payments: 'number', verified_revenue_minor_units: 'number', currency: 'string', registered_patients: 'number',
  referrals_received: 'number', successful_conversions: 'number', conversion_percent: 'number',
  commission_generated_minor_units: 'number', commission_paid_minor_units: 'number', pending_approvals: 'number',
  pending_commission_minor_units: 'number', patient_loyalty_points_issued: 'number',
};

const referralFields: Fields<AdminReferral> = {
  referral_id: 'string', patient_name: 'string', patient_phone_e164: 'string', status: 'string',
  service_interest: 'nullableString', agent_code: 'string', agent_name: 'string', branch_name: 'nullableString', created_at: 'string',
  referral_date: 'optionalDate',
};
const agentFields: Fields<AdminAgent> = { agent_id: 'string', agent_code: 'string', status: 'string', full_name: 'string' };
const patientFields: Fields<AdminPatient> = {
  patient_id: 'string', full_name: 'string', phone_e164: 'string', total_points: 'number', credit_minor_units: 'number',
};
const commissionFields: Fields<PendingCommission> = {
  commission_id: 'string', agent_name: 'string', agent_phone_e164: 'string', agent_code: 'string', patient_name: 'string',
  patient_phone_e164: 'string', treatment_name: 'string', amount_minor_units: 'number', currency: 'string',
  tier_name: 'string', tier_percent: 'number', created_at: 'string',
};

function matchesFields<T extends object>(value: unknown, fields: Fields<T>): value is T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.entries(fields).every(([key, type]) => {
    const field = record[key];
    if (type === 'number') return typeof field === 'number' && Number.isFinite(field);
    if (type === 'nullableString') return field === null || typeof field === 'string';
    if (type === 'optionalDate') return field == null || (typeof field === 'string' && parseReferralDate(field) !== null);
    return typeof field === type;
  });
}

function readRows<T extends object>(data: unknown, fields: Fields<T>): T[] {
  if (!Array.isArray(data) || !data.every((row): row is T => matchesFields<T>(row, fields))) {
    throw new AdminReportContractError();
  }
  return data;
}

export function useAdminOverview(filters: AdminReportFilters = {}) {
  return useQuery<AdminOverview>({
    queryKey: ['admin', 'overview', filters.startDate, filters.endDate, filters.ready],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/admin/overview', { signal, params: { start_date: filters.startDate, end_date: filters.endDate } });
      if (!matchesFields<AdminOverview>(data, overviewFields)) throw new AdminReportContractError();
      return data;
    },
    enabled: filters.ready !== false,
    refetchInterval: 60_000,
  });
}

export function usePendingCommissions() {
  return useQuery<PendingCommission[]>({
    queryKey: ['admin', 'commissions', 'pending'],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/admin/commissions/pending', { signal });
      return readRows<PendingCommission>(data, commissionFields);
    },
  });
}

export function useAdminReferrals() {
  return useQuery<AdminReferral[]>({
    queryKey: ['admin', 'referrals'],
    queryFn: async ({ signal }) => readRows<AdminReferral>((await api.get<unknown>('/admin/referrals', { signal })).data, referralFields),
  });
}

export function useAdminAgents(enabled = true) {
  return useQuery<AdminAgent[]>({
    queryKey: ['admin', 'agents'], enabled,
    queryFn: async ({ signal }) => readRows<AdminAgent>((await api.get<unknown>('/admin/agents', { signal })).data, agentFields),
  });
}

export function useBranchFinancials(filters: AdminReportFilters = {}) {
  return useQuery<BranchFinancial[]>({
    queryKey: ['admin', 'branches', filters],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/admin/reports/branches', { signal, params: {
        start_date: filters.startDate, end_date: filters.endDate,
        agent_id: filters.agentId, treatment: filters.treatment,
      } });
      return readRows<BranchFinancial>(data, branchFields);
    },
    enabled: filters.ready !== false,
    refetchInterval: 60_000,
  });
}

export function useAdminPatientSearch(query: string) {
  return useQuery<AdminPatient[]>({
    queryKey: ['admin', 'patients', query], enabled: query.trim().length >= 2,
    queryFn: async ({ signal }) => readRows<AdminPatient>((await api.get<unknown>('/admin/patients/search', { signal, params: { query: query.trim() } })).data, patientFields),
  });
}

export function useGrantPatientPoints() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { patientId: string; points: number; reason: string }) =>
      (await api.post(`/admin/patients/${payload.patientId}/points`, { points: payload.points, reason: payload.reason })).data,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'patients'] }); void qc.invalidateQueries({ queryKey: ['admin', 'overview'] }); },
  });
}

export function useApproveCommission() {
  const qc = useQueryClient();
  return useMutation<ApprovalResponse, Error, string>({
    mutationFn: async (commissionId: string) => {
      const { data } = await api.post(`/admin/commissions/${commissionId}/approve`);
      return data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'commissions'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'branches'] });
    },
  });
}

export function useApproveAllCommissions() {
  const qc = useQueryClient();
  return useMutation<BatchApprovalResponse, Error, void>({
    mutationFn: async () => {
      const { data } = await api.post('/admin/commissions/approve-all');
      return data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'commissions'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'branches'] });
    },
  });
}
