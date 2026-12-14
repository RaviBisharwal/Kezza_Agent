import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { api } from '@/lib/api';
import { parseReferralDate } from '@/features/referrals/dates';
import { isReferralBranch, referralKeys } from '@/features/referrals/hooks';
import type { ReferralBranch } from '@/features/referrals/types';
import { isPointCycle } from '@/features/wallet/hooks';
import type { AdminAgent, AdminOverview, AdminPatient, AdminReferral, AgentPointCycleDetail, AgentPointCycleRow, AgentPointGrantRequest, ApprovalResponse, BatchApprovalResponse, BranchFinancial, PatientRedemption, PatientRedemptionReceipt, PatientRedemptions, PatientTreatment, PendingCommission, PointResetRecord, PointResetRequest, RedemptionRules, ReferralRecordChanges, ReferralTreatmentReceipt } from './types';

export type AdminReportFilters = { startDate?: string; endDate?: string; agentId?: string; treatment?: string; ready?: boolean; live?: boolean };
export const ADMIN_LIVE_REFRESH_MS = 5_000;

export class AdminReportContractError extends Error {
  constructor() {
    super('The API response does not match the admin report contract.');
    this.name = 'AdminReportContractError';
  }
}

type Fields<T> = { [Key in keyof T]: 'string' | 'nullableString' | 'number' | 'boolean' | 'optionalBoolean' | 'optionalDate' | 'optionalNumber' | 'optionalString' | 'optionalTreatment' };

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
  referral_date: 'optionalDate', visit_date: 'optionalDate', branch_id: 'optionalString', treatment: 'optionalTreatment',
  self_referral: 'optionalBoolean', patient_is_partner: 'optionalBoolean',
};
type ReferralEditReceipt = ReferralRecordChanges & Pick<AdminReferral, 'referral_id' | 'branch_name'>;
const referralEditFields: Fields<ReferralEditReceipt> = {
  referral_id: 'string', patient_name: 'string', service_interest: 'nullableString',
  visit_date: 'optionalDate', branch_id: 'nullableString', branch_name: 'nullableString',
};
const agentFields: Fields<AdminAgent> = { agent_id: 'string', agent_code: 'string', status: 'string', full_name: 'string' };
const patientFields: Fields<AdminPatient> = {
  patient_id: 'nullableString', referral_id: 'nullableString', full_name: 'string', phone_e164: 'string',
  total_points: 'number', credit_minor_units: 'number', treatment_paid_minor_units: 'number',
  pending_treatment_coins: 'number', treatment_count: 'number', wallet_status: 'string', latest_treatment_at: 'nullableString',
  agent_code: 'optionalString',
};
const patientTreatmentFields: Fields<PatientTreatment> = {
  payment_id: 'string', treatment_name: 'string', amount_minor_units: 'number', currency: 'string',
  status: 'string', credit_status: 'string', patient_coins: 'number', recorded_at: 'string',
};
const redemptionFields: Fields<PatientRedemption> = {
  redemption_id: 'string', patient_id: 'string', points: 'number', credit_minor_units: 'number',
  bill_minor_units: 'number', payable_minor_units: 'number', bill_reference: 'nullableString', status: 'string',
  recorded_by: 'string', created_at: 'string', reversed_by: 'nullableString', reversal_reason: 'nullableString',
  reversed_at: 'nullableString',
};
const redemptionRuleFields: Fields<RedemptionRules> = {
  min_points: 'number', point_step: 'number', max_bill_percent: 'number', points_per_rupee: 'number',
};
const commissionFields: Fields<PendingCommission> = {
  commission_id: 'string', agent_name: 'string', agent_phone_e164: 'string', agent_code: 'string', patient_name: 'string',
  patient_phone_e164: 'string', treatment_name: 'string', amount_minor_units: 'number', currency: 'string',
  treatment_amount_minor_units: 'optionalNumber', branch_name: 'optionalString', collected_at: 'optionalString',
  tier_name: 'string', tier_percent: 'number', created_at: 'string',
};

function matchesFields<T extends object>(value: unknown, fields: Fields<T>): value is T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.entries(fields).every(([key, type]) => {
    const field = record[key];
    if (type === 'number') return typeof field === 'number' && Number.isFinite(field);
    if (type === 'optionalNumber') return field == null || (typeof field === 'number' && Number.isSafeInteger(field));
    if (type === 'nullableString') return field === null || typeof field === 'string';
    if (type === 'optionalString') return field == null || typeof field === 'string';
    if (type === 'optionalBoolean') return field == null || typeof field === 'boolean';
    if (type === 'optionalDate') return field == null || (typeof field === 'string' && parseReferralDate(field) !== null);
    if (type === 'optionalTreatment') return field == null || isTreatmentReceipt(field);
    return typeof field === type;
  });
}

function isTreatmentReceipt(value: unknown): value is ReferralTreatmentReceipt {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as Partial<ReferralTreatmentReceipt>;
  return typeof receipt.payment_id === 'string'
    && Number.isSafeInteger(receipt.amount_minor_units)
    && Number.isSafeInteger(receipt.patient_coins)
    && (receipt.can_edit == null || typeof receipt.can_edit === 'boolean')
    && (receipt.commission_amount_minor_units == null || Number.isSafeInteger(receipt.commission_amount_minor_units))
    && (receipt.commission_rate_percent == null || Number.isFinite(receipt.commission_rate_percent))
    && (receipt.commission_status == null || ['pending', 'approved', 'paid', 'reversed'].includes(receipt.commission_status))
    && (receipt.new_points_balance === null || Number.isSafeInteger(receipt.new_points_balance))
    && (receipt.status === 'verified' || receipt.status === 'refunded')
    && ['credited', 'pending_signup', 'none', 'refunded'].some((status) => status === receipt.credit_status);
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
    staleTime: ADMIN_LIVE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchInterval: filters.live === false ? false : ADMIN_LIVE_REFRESH_MS,
  });
}

export function usePendingCommissions(active: boolean) {
  return useQuery<PendingCommission[]>({
    queryKey: ['admin', 'commissions', 'pending'],
    enabled: active,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: active ? ADMIN_LIVE_REFRESH_MS : false,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/admin/commissions/pending', { signal });
      return readRows<PendingCommission>(data, commissionFields);
    },
  });
}

export function useAdminReferrals(active: boolean) {
  return useQuery<AdminReferral[]>({
    queryKey: ['admin', 'referrals'],
    enabled: active,
    staleTime: ADMIN_LIVE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchInterval: active ? ADMIN_LIVE_REFRESH_MS : false,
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
    queryKey: ['admin', 'branches', filters.startDate, filters.endDate, filters.agentId, filters.treatment],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/admin/reports/branches', { signal, params: {
        start_date: filters.startDate, end_date: filters.endDate,
        agent_id: filters.agentId, treatment: filters.treatment,
      } });
      return readRows<BranchFinancial>(data, branchFields);
    },
    enabled: filters.ready !== false,
    staleTime: ADMIN_LIVE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchInterval: filters.live === false ? false : ADMIN_LIVE_REFRESH_MS,
  });
}

export function useCreateAdminBranch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Omit<ReferralBranch, 'branch_id'>) => {
      const { data } = await api.post<unknown>('/admin/branches', payload);
      if (!isReferralBranch(data)) throw new AdminReportContractError();
      return data;
    },
    onSuccess: async (branch) => {
      await qc.cancelQueries({ queryKey: referralKeys.branches });
      qc.setQueryData<ReferralBranch[]>(referralKeys.branches, (branches = []) =>
        [...branches.filter((item) => item.branch_id !== branch.branch_id), branch]
          .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code)));
      void qc.invalidateQueries({ queryKey: referralKeys.branches });
      void qc.invalidateQueries({ queryKey: ['admin', 'branches'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
    },
  });
}

export function useAssignReferralBranch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ referralId, branchId }: { referralId: string; branchId: string | null }) => {
      type Assignment = { referral_id: string; branch_id: string | null; branch_name: string | null };
      const { data } = await api.patch<Assignment>(`/admin/referrals/${referralId}/branch`, { branch_id: branchId });
      return data;
    },
    onSuccess: async ({ referral_id, branch_id, branch_name }) => {
      await qc.cancelQueries({ queryKey: ['admin', 'referrals'] });
      qc.setQueryData<AdminReferral[]>(['admin', 'referrals'], (referrals) => referrals?.map((referral) =>
        referral.referral_id === referral_id ? { ...referral, branch_id, branch_name } : referral));
      void qc.invalidateQueries({ queryKey: ['admin', 'referrals'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'branches'] });
    },
  });
}

export function useEditReferralRecord() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ referralId, changes }: { referralId: string; changes: ReferralRecordChanges }) => {
      const { data } = await api.patch<unknown>(`/admin/referrals/${referralId}`, changes);
      if (!matchesFields(data, referralEditFields) || data.referral_id !== referralId) throw new AdminReportContractError();
      return data;
    },
    onSuccess: async (changes) => {
      await qc.cancelQueries({ queryKey: ['admin', 'referrals'] });
      qc.setQueryData<AdminReferral[]>(['admin', 'referrals'], (referrals) => referrals?.map((referral) =>
        referral.referral_id === changes.referral_id ? { ...referral, ...changes } : referral));
      for (const key of ['referrals', 'branches', 'patients', 'commissions']) {
        void qc.invalidateQueries({ queryKey: ['admin', key] });
      }
      void qc.invalidateQueries({ queryKey: referralKeys.list });
    },
  });
}

export function useCorrectReferralPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ referralId, paymentId, amountRupees, expectedAmountMinorUnits, reason }: {
      referralId: string;
      paymentId: string;
      amountRupees: string;
      expectedAmountMinorUnits: number;
      reason: string;
    }) => {
      const { data } = await api.patch<unknown>(`/admin/referrals/${referralId}/treatment/${paymentId}`, {
        amount_rupees: amountRupees, expected_amount_minor_units: expectedAmountMinorUnits, reason,
      });
      if (!isTreatmentReceipt(data) || data.payment_id !== paymentId) throw new AdminReportContractError();
      return data;
    },
    onSuccess: async (receipt, { referralId }) => {
      await qc.cancelQueries({ queryKey: ['admin', 'referrals'] });
      qc.setQueryData<AdminReferral[]>(['admin', 'referrals'], (referrals) => referrals?.map((referral) =>
        referral.referral_id === referralId ? { ...referral, treatment: receipt } : referral));
      for (const key of ['referrals', 'branches', 'overview', 'patients', 'commissions', 'agent-point-cycles', 'agent-point-cycle']) {
        void qc.invalidateQueries({ queryKey: ['admin', key] });
      }
      void qc.invalidateQueries({ queryKey: ['agent-rewards'] });
      void qc.invalidateQueries({ queryKey: ['agent-earnings'] });
    },
    onError: () => { void qc.invalidateQueries({ queryKey: ['admin', 'referrals'] }); },
  });
}

export function useRecordReferralTreatment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ referralId, amountRupees }: { referralId: string; amountRupees: string }) => {
      // This workflow records one initial treatment per referral, including after a reload or a lost response.
      const { data } = await api.post<unknown>(`/admin/referrals/${referralId}/treatment`, {
        amount_rupees: amountRupees, patient_coins: 0, request_id: referralId,
      });
      if (!isTreatmentReceipt(data)) throw new AdminReportContractError();
      return data;
    },
    onSuccess: async (receipt, { referralId }) => {
      await qc.cancelQueries({ queryKey: ['admin', 'referrals'] });
      qc.setQueryData<AdminReferral[]>(['admin', 'referrals'], (referrals) => referrals?.map((referral) => (
        referral.referral_id === referralId
          ? { ...referral, treatment: receipt, status: receipt.status === 'verified' ? 'converted' : referral.status }
          : referral
      )));
      for (const key of ['referrals', 'branches', 'overview', 'patients', 'commissions', 'agent-point-cycles', 'agent-point-cycle']) {
        void qc.invalidateQueries({ queryKey: ['admin', key] });
      }
      void qc.invalidateQueries({ queryKey: ['agent-rewards'] });
      void qc.invalidateQueries({ queryKey: ['agent-earnings'] });
    },
  });
}

export function useAdminPatientSearch(query: string, active: boolean) {
  const search = query.trim();
  return useQuery<AdminPatient[]>({
    queryKey: ['admin', 'patients', 'search', search],
    enabled: active && (search.length === 0 || search.length >= 2),
    staleTime: ADMIN_LIVE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchInterval: active ? ADMIN_LIVE_REFRESH_MS : false,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/admin/patients/search', { signal, params: { query: search || undefined } });
      const rows = readRows<AdminPatient>(data, patientFields);
      if (!rows.every((row) => row.wallet_status === 'active' ? !!row.patient_id : (
        row.wallet_status === 'pending_signup' && !row.patient_id && !!row.referral_id
      ))) throw new AdminReportContractError();
      return rows;
    },
  });
}

export function useAdminPatientTreatments(patient: AdminPatient | undefined, active: boolean) {
  const patientId = patient?.patient_id;
  const referralId = patientId ? undefined : patient?.referral_id;
  return useQuery<PatientTreatment[]>({
    queryKey: ['admin', 'patients', 'treatments', patientId, referralId],
    enabled: active && Boolean(patientId || referralId),
    staleTime: ADMIN_LIVE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchInterval: active ? ADMIN_LIVE_REFRESH_MS : false,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/admin/patients/treatments', {
        signal, params: { patient_id: patientId, referral_id: referralId },
      });
      const rows = readRows<PatientTreatment>(data, patientTreatmentFields);
      if (!rows.every((row) => (row.status === 'verified' || row.status === 'refunded')
        && ['credited', 'pending_signup', 'none', 'refunded'].some((status) => status === row.credit_status))) {
        throw new AdminReportContractError();
      }
      return rows;
    },
  });
}

export function useGrantPatientPoints() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { patientId: string; points: number; reason: string; requestId: string }) =>
      (await api.post(`/admin/patients/${payload.patientId}/points`, {
        points: payload.points, reason: payload.reason, request_id: payload.requestId,
      })).data,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'patients'] }); void qc.invalidateQueries({ queryKey: ['admin', 'overview'] }); },
  });
}

function isRedemption(value: unknown): value is PatientRedemption {
  return matchesFields<PatientRedemption>(value, redemptionFields)
    && (value.status === 'redeemed' || value.status === 'reversed');
}

function isRedemptionReceipt(value: unknown): value is PatientRedemptionReceipt {
  return isRedemption(value) && Number.isSafeInteger((value as { total_points?: unknown }).total_points);
}

/** A wallet's clinic bill redemptions, with its balance and the rules to check a new one against. */
export function usePatientRedemptions(patientId: string, active: boolean) {
  return useQuery<PatientRedemptions>({
    queryKey: ['admin', 'patients', 'redemptions', patientId],
    enabled: active,
    staleTime: ADMIN_LIVE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchInterval: active ? ADMIN_LIVE_REFRESH_MS : false,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>(`/admin/patients/${patientId}/redemptions`, { signal });
      const view = data as Partial<PatientRedemptions> | null;
      if (!view || view.patient_id !== patientId || !Number.isSafeInteger(view.total_points)
        || !Number.isSafeInteger(view.redeemable_points) || !matchesFields<RedemptionRules>(view.rules, redemptionRuleFields)
        || !Array.isArray(view.redemptions) || !view.redemptions.every(isRedemption)) {
        throw new AdminReportContractError();
      }
      return view as PatientRedemptions;
    },
  });
}

function useRefreshPatientWallet() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['admin', 'patients'] });
    void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
  };
}

// The request id makes a retried confirmation return the first receipt instead of spending twice.
export function useRedeemPatientPoints(patientId: string) {
  const refresh = useRefreshPatientWallet();
  return useMutation<PatientRedemptionReceipt, Error, { points: number; billAmountRupees: string; billReference: string; requestId: string }>({
    mutationFn: async ({ points, billAmountRupees, billReference, requestId }) => {
      const { data } = await api.post<unknown>(`/admin/patients/${patientId}/redemptions`, {
        points, bill_amount_rupees: billAmountRupees, bill_reference: billReference || null, request_id: requestId,
      });
      if (!isRedemptionReceipt(data) || data.patient_id !== patientId) throw new AdminReportContractError();
      return data;
    },
    onSuccess: refresh,
    // A refusal means the wallet changed since the review: show the admin the current balance.
    onError: (error) => { if (isAxiosError(error) && error.response?.status === 409) refresh(); },
  });
}

export function useReverseRedemption(patientId: string) {
  const refresh = useRefreshPatientWallet();
  return useMutation<PatientRedemptionReceipt, Error, { redemptionId: string; reason: string }>({
    mutationFn: async ({ redemptionId, reason }) => {
      const { data } = await api.post<unknown>(`/admin/patients/${patientId}/redemptions/${redemptionId}/reverse`, { reason });
      if (!isRedemptionReceipt(data) || data.redemption_id !== redemptionId) throw new AdminReportContractError();
      return data;
    },
    onSuccess: refresh,
    onError: (error) => { if (isAxiosError(error) && error.response?.status === 409) refresh(); },
  });
}

export function useApproveCommission() {
  const qc = useQueryClient();
  return useMutation<ApprovalResponse, Error, { commissionId: string; expectedAmountMinorUnits: number }>({
    mutationFn: async ({ commissionId, expectedAmountMinorUnits }) => {
      const { data } = await api.post(`/admin/commissions/${commissionId}/approve`, {
        expected_amount_minor_units: expectedAmountMinorUnits,
      });
      return data;
    },
    onSuccess: async (_receipt, { commissionId }) => {
      const pending = ['admin', 'commissions', 'pending'];
      await qc.cancelQueries({ queryKey: pending });
      qc.setQueryData<PendingCommission[]>(pending, (items) => items?.filter((item) => item.commission_id !== commissionId));
      void qc.invalidateQueries({ queryKey: ['admin', 'commissions'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'branches'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'agent-point-cycles'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'agent-point-cycle'] });
      void qc.invalidateQueries({ queryKey: ['agent-earnings'] });
      void qc.invalidateQueries({ queryKey: ['agent-rewards'] });
    },
  });
}

// Approves exactly the commissions the admin reviewed, each at the amount they saw.
export function useApproveCommissionBatch() {
  const qc = useQueryClient();
  return useMutation<BatchApprovalResponse, Error, PendingCommission[]>({
    mutationFn: async (reviewed) => {
      const { data } = await api.post('/admin/commissions/approve-batch', {
        commissions: reviewed.map((item) => ({
          commission_id: item.commission_id, expected_amount_minor_units: item.amount_minor_units,
        })),
      });
      return data;
    },
    onSuccess: async (receipt) => {
      const pending = ['admin', 'commissions', 'pending'];
      await qc.cancelQueries({ queryKey: pending });
      const approvedIds = new Set(receipt.approved_commission_ids);
      qc.setQueryData<PendingCommission[]>(pending, (items) => items?.filter((item) => !approvedIds.has(item.commission_id)));
      void qc.invalidateQueries({ queryKey: ['admin', 'commissions'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'branches'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'agent-point-cycles'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'agent-point-cycle'] });
      void qc.invalidateQueries({ queryKey: ['agent-earnings'] });
      void qc.invalidateQueries({ queryKey: ['agent-rewards'] });
    },
  });
}

function isPointResetRecord(value: unknown): value is PointResetRecord {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === 'string' && (row.kind === 'admin' || row.kind === 'automatic')
    && ['before_hundredths', 'after_hundredths', 'completed_cycles'].every((name) => Number.isSafeInteger(row[name]))
    && (row.reason === null || typeof row.reason === 'string')
    && (row.actor_name == null || typeof row.actor_name === 'string')
    && typeof row.created_at === 'string';
}

/** One page of referral agents with their current 1,00,000-point cycle; one extra row signals a next page. */
export function useAgentPointCycles(query: string, page: number, pageSize: number) {
  return useQuery<AgentPointCycleRow[]>({
    queryKey: ['admin', 'agent-point-cycles', query, page],
    placeholderData: keepPreviousData,
    staleTime: ADMIN_LIVE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchInterval: ADMIN_LIVE_REFRESH_MS,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>('/admin/rewards/agents/point-cycles', {
        signal, params: { query: query || undefined, limit: pageSize + 1, offset: page * pageSize },
      });
      const rows = readRows<AdminAgent>(data, agentFields);
      if (!rows.every((row) => isPointCycle((row as { point_cycle?: unknown }).point_cycle))) throw new AdminReportContractError();
      return rows as AgentPointCycleRow[];
    },
  });
}

export function useAgentPointCycle(agentId: string) {
  return useQuery<AgentPointCycleDetail>({
    queryKey: ['admin', 'agent-point-cycle', agentId],
    staleTime: ADMIN_LIVE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchInterval: ADMIN_LIVE_REFRESH_MS,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<unknown>(`/admin/rewards/agents/${agentId}/point-cycle`, { signal });
      const history = (data as { history?: unknown } | null)?.history;
      if (!isPointCycle(data) || !Array.isArray(history) || !history.every(isPointResetRecord)) throw new AdminReportContractError();
      return data as AgentPointCycleDetail;
    },
  });
}

// The request id makes a retried confirmation return the first receipt instead of resetting twice.
export function useResetPointCycle(agentId: string) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin', 'agent-point-cycle', agentId] });
    void qc.invalidateQueries({ queryKey: ['admin', 'agent-point-cycles'] });
    void qc.invalidateQueries({ queryKey: ['agent-rewards'] });
  };
  return useMutation<unknown, Error, PointResetRequest>({
    mutationFn: async (request) => (await api.post<unknown>(`/admin/rewards/agents/${agentId}/point-cycle/reset`, request)).data,
    onSuccess: refresh,
    // A refusal means the balance moved since the review: show the admin the current figures.
    onError: (error) => { if (isAxiosError(error) && error.response?.status === 409) refresh(); },
  });
}

// The request id makes a retried confirmation return the first receipt instead of crediting twice.
export function useGrantAgentPoints(agentId: string) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin', 'agent-point-cycle', agentId] });
    void qc.invalidateQueries({ queryKey: ['admin', 'agent-point-cycles'] });
    void qc.invalidateQueries({ queryKey: ['agent-rewards'] });
  };
  return useMutation<unknown, Error, AgentPointGrantRequest>({
    mutationFn: async (request) => (await api.post<unknown>(`/admin/rewards/agents/${agentId}/points`, request)).data,
    onSuccess: refresh,
    onError: (error) => { if (isAxiosError(error) && error.response?.status === 409) refresh(); },
  });
}
