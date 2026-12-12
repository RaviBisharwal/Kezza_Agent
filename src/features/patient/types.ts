import type { ReferralStatus } from '@/features/referrals/types';

export type PatientActivity = {
  id: string;
  points: number;
  event_type: string;
  created_at: string | null;
};

export type PatientDashboard = {
  total_points: number;
  earned_points: number;
  redeemed_points: number;
  reversed_points: number;
  credit_minor_units: number;
  currency: string;
  points_per_rupee: number;
  preferred_branch: string | null;
  recent_activity: PatientActivity[];
};

export type PatientWallet = {
  total_points: number;
  credit_minor_units: number;
  currency: string;
  legacy_zar_points: number;
  legacy_zar_credit_minor_units: number;
  points_rate_description: string;
  ledger: (PatientActivity & { policy_version: string })[];
};

export type PatientPayment = {
  id: string;
  treatment_name: string;
  amount_minor_units: number;
  currency: string;
  status: string;
  created_at: string;
};

export type Attribution = {
  has_referral: boolean;
  referring_agent_code?: string;
  status?: ReferralStatus;
  converted_at?: string | null;
};

export type PatientInvitation = { code: string | null; successful_signups: number };

export type Doctor = {
  id: string;
  name: string;
  specialization: string;
  branch_id: string;
  branch_name: string;
};

export type Slot = {
  id: string;
  starts_at: string;
  ends_at: string;
};

export type Appointment = {
  id: string;
  doctor_id: string;
  doctor_name: string;
  specialization: string;
  branch_id: string;
  branch_name: string;
  slot_id: string;
  starts_at: string;
  ends_at: string;
  status: 'requested' | 'confirmed' | 'rescheduled' | 'completed' | 'cancelled';
  created_at: string;
};
