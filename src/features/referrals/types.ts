export type ReferralStatus = 'registered' | 'contacted' | 'consultation_booked' | 'converted' | 'not_converted' | 'rejected';

export type Referral = {
  id: string;
  patient_name: string;
  patient_phone_e164: string;
  referring_agent_id: string;
  status: ReferralStatus;
  service_interest: string | null;
  referral_date?: string | null;
  visit_date?: string | null;
  referral_points_awarded?: number;
  sheet_export_state?: 'not_requested' | 'queued' | 'awaiting_configuration';
  created_at: string;
  converted_at: string | null;
};

export type ReferralCodeInfo = {
  agent_code: string;
  referral_link: string;
  total_referrals: number;
  converted_count: number;
  /** The code this partner signed up with: null when they joined without one, missing from an older API. */
  sponsor_code?: string | null;
};

export type CreateLeadPayload = {
  patient_name: string;
  patient_phone_e164: string;
  service_interest: string;
  visit_date: string;
  preferred_branch_id?: string;
  follow_up_consent: true;
  sheet_export_consent: boolean;
};

export type ReferralBranch = { branch_id: string; name: string; code: string; city: string };

/** A partner who signed up with this partner's code. The API never includes their contact details. */
export type PartnerNetworkMember = {
  agent_code: string;
  full_name: string;
  status: string;
  joined_at: string;
  total_referrals: number;
  converted_count: number;
};
