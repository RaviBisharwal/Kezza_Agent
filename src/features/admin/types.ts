import type { PointCycle } from '@/features/wallet/types';

export type PendingCommission = {
  commission_id: string;
  agent_name: string;
  agent_phone_e164: string;
  agent_code: string;
  patient_name: string;
  patient_phone_e164: string;
  treatment_name: string;
  treatment_amount_minor_units?: number | null;
  branch_name?: string | null;
  collected_at?: string | null;
  amount_minor_units: number;
  currency: string;
  tier_name: string;
  tier_percent: number;
  created_at: string;
};

export type ApprovalResponse = {
  commission_id: string;
  status: string;
  approved_at: string;
  approved_by_user_id: string;
};

export type BatchApprovalResponse = {
  approved_count: number;
  failed_count: number;
  approved_commission_ids: string[];
  failed_commission_ids: string[];
  approved_by_user_id: string;
};

export type AdminOverview = {
  patients: number;
  active_patients: number;
  active_agents: number;
  total_agents: number;
  inactive_agents: number;
  total_referrals: number;
  successful_conversions: number;
  pending_commissions: number;
  pending_commission_minor_units: number;
  active_branches: number;
  open_referrals: number;
  loyalty_points_issued: number;
  loyalty_points_redeemed: number;
  loyalty_points_available: number;
  approved_commissions_minor_units: number;
  paid_commissions_minor_units: number;
  verified_payments_minor_units: number;
  currency: string;
};

export type AdminReferral = {
  referral_id: string; patient_name: string; patient_phone_e164: string; status: string;
  service_interest: string | null; agent_code: string; agent_name: string;
  branch_id?: string | null; branch_name: string | null;
  referral_date?: string | null; visit_date?: string | null; created_at: string;
  treatment?: ReferralTreatmentReceipt | null;
  /** The partner referred their own number: the treatment goes to their patient wallet, with no commission. */
  self_referral?: boolean;
  /** The number also belongs to a referral partner. */
  patient_is_partner?: boolean;
};

export type ReferralTreatmentReceipt = {
  payment_id: string;
  amount_minor_units: number;
  patient_coins: number;
  credit_status: 'credited' | 'pending_signup' | 'none' | 'refunded';
  new_points_balance: number | null;
  status: 'verified' | 'refunded';
  can_edit?: boolean;
  commission_amount_minor_units?: number | null;
  commission_rate_percent?: number | null;
  commission_status?: 'pending' | 'approved' | 'paid' | 'reversed' | null;
};

export type ReferralRecordChanges = {
  patient_name: string;
  service_interest: string | null;
  visit_date: string | null;
  branch_id: string | null;
};

export type AdminAgent = { agent_id: string; agent_code: string; status: string; full_name: string };

export type AgentPointCycleRow = AdminAgent & { point_cycle: PointCycle };

export type PointResetRecord = {
  id: string;
  kind: 'admin' | 'automatic';
  before_hundredths: number;
  after_hundredths: number;
  completed_cycles: number;
  reason: string | null;
  actor_name: string | null;
  created_at: string;
};

export type AgentPointCycleDetail = PointCycle & { history: PointResetRecord[] };

export type PointResetRequest = {
  request_id: string;
  reason: string;
  expected_current_hundredths: number;
  expected_version: number;
};

export type AgentPointGrantRequest = {
  request_id: string;
  points: number;
  reason: string;
};

export type BranchFinancial = {
  branch_id: string; code: string; name: string; city: string; is_active: boolean;
  verified_payments: number; verified_revenue_minor_units: number; currency: string;
  registered_patients: number; referrals_received: number; successful_conversions: number;
  conversion_percent: number; commission_generated_minor_units: number;
  commission_paid_minor_units: number; pending_approvals: number;
  pending_commission_minor_units: number; patient_loyalty_points_issued: number;
};

export type AdminPatient = {
  patient_id: string | null;
  referral_id: string | null;
  full_name: string;
  phone_e164: string;
  total_points: number;
  credit_minor_units: number;
  treatment_paid_minor_units: number;
  pending_treatment_coins: number;
  treatment_count: number;
  wallet_status: 'active' | 'pending_signup';
  latest_treatment_at: string | null;
  /** Set when the wallet belongs to a referral partner's own account. */
  agent_code?: string | null;
};

export type PatientTreatment = Pick<ReferralTreatmentReceipt,
  'payment_id' | 'amount_minor_units' | 'patient_coins' | 'status' | 'credit_status'> & {
    treatment_name: string;
    currency: string;
    recorded_at: string;
  };

/** The limits a clinic bill redemption is checked against; the API is the source of truth. */
export type RedemptionRules = {
  min_points: number;
  point_step: number;
  max_bill_percent: number;
  points_per_rupee: number;
};

/** Kezza Coins a patient used on one clinic bill, recorded by an admin at billing. */
export type PatientRedemption = {
  redemption_id: string;
  patient_id: string;
  points: number;
  credit_minor_units: number;
  bill_minor_units: number;
  payable_minor_units: number;
  bill_reference: string | null;
  status: 'redeemed' | 'reversed';
  recorded_by: string;
  created_at: string;
  reversed_by: string | null;
  reversal_reason: string | null;
  reversed_at: string | null;
};

export type PatientRedemptionReceipt = PatientRedemption & { total_points: number };

export type PatientRedemptions = {
  patient_id: string;
  total_points: number;
  redeemable_points: number;
  rules: RedemptionRules;
  redemptions: PatientRedemption[];
};
