export type CommissionEntry = {
  id: string;
  tier_name: string | null;
  tier_percent: number;
  amount_minor_units: number;
  currency: string;
  status: string;
  created_at: string;
  approved_at?: string | null;
  reversal_of_id?: string | null;
  treatment_name: string | null;
  treatment_amount_minor_units?: number | null;
  treatment_points?: number | null;
};

export type CurrencyTotals = {
  pending_minor_units: number;
  approved_minor_units: number;
  paid_minor_units: number;
  total_earned_minor_units: number;
};

export type AgentEarnings = {
  agent_code: string;
  commission_tier: string;
  tier_percent: number;
  eligible_direct_agents: number;
  pending_minor_units: number;
  approved_minor_units: number;
  paid_minor_units: number;
  total_earned_minor_units: number;
  earnings_by_currency: Record<string, CurrencyTotals>;
  ledger: CommissionEntry[];
};

export type RewardCredit = {
  id: string;
  kind: 'referral' | 'manual' | 'treatment';
  patient_name: string | null;
  amount_hundredths: number;
  remaining_hundredths: number;
  created_at: string;
  expires_at: string;
  status: string;
  reason: string | null;
  referral_id: string | null;
};

export type RewardClaim = {
  id: string;
  cash_minor_units: number;
  treatment_credit_minor_units: number;
  cash_paid_minor_units: number;
  treatment_credit_used_minor_units: number;
  available_cash_minor_units: number;
  available_treatment_credit_minor_units: number;
  consumed_coin_hundredths: number;
  created_at: string;
  status: string;
};

export type ReviewedTreatment = {
  id: string;
  referral_id: string;
  patient_name: string;
  treatment_name: string;
  collected_minor_units: number;
  approved_amount_minor_units: number | null;
  status: string;
  created_at: string;
  reviewed_at: string | null;
  reason: string | null;
};

export type PointCycle = {
  current_hundredths: number;
  threshold_hundredths: number;
  remaining_hundredths?: number;
  lifetime_hundredths: number;
  completed_cycles: number;
  version: number;
};

export type AgentRewards = {
  point_cycle?: PointCycle;
  total_earned_points?: number;
  treatment_points?: number;
  pending_treatment_points?: number;
  approved_treatment_minor_units: number;
  referral_points: number;
  manual_points: number;
  bonus_points: number;
  treatment_coin_hundredths: number;
  threshold_coin_hundredths: number;
  claimable_blocks: number;
  next_expiry_at: string | null;
  cash_payable_minor_units: number;
  treatment_credit_minor_units: number;
  credits: RewardCredit[];
  claims: RewardClaim[];
  treatments: ReviewedTreatment[];
};
