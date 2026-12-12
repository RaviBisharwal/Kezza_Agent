export type AgentProfileResponse = {
  id: string;
  phone_e164: string;
  full_name: string;
  email?: string | null;
  role: 'agent' | 'patient' | 'admin';
  agent_id: string | null;
  agent_code: string | null;
  patient_id: string | null;
};

export type RegistrationRole = 'agent' | 'patient';

export type OtpRequestResponse = { status: string; message: string; dev_code?: string; resend_after_seconds?: number };
export type OtpVerifyResponse = {
  status: 'success' | 'needs_registration';
  access_token?: string | null;
  phone_e164?: string;
  registration_token?: string;
  allowed_registration_roles?: RegistrationRole[];
  user?: AgentProfileResponse;
  message?: string;
};
export type AgentAuthResponse = { access_token: string | null; user: AgentProfileResponse };
