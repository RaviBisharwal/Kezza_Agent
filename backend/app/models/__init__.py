# Import all models here so Alembic autogenerate can discover them.
from app.models.user import User
from app.models.access_session import AccessSession
from app.models.branch import Branch
from app.models.patient import Patient
from app.models.patient_invitation import PatientInvitation, PatientInvitationSignup
from app.models.agent import Agent
from app.models.agent_point_reset import AgentPointReset
from app.models.agent_reward import AgentRewardAllocation, AgentRewardClaim, AgentRewardCredit, AgentRewardSettlement, AgentTreatmentReview
from app.models.referral import Referral
from app.models.referral_sheet_export import ReferralSheetExport
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.patient_redemption import PatientRedemption
from app.models.commission import CommissionTier, CommissionLedger, LegacyCommissionTier
from app.models.otp import OtpRequest
from app.models.treatment_payment_correction import TreatmentPaymentCorrection
from app.models.domain_audit_event import DomainAuditEvent
from app.models.appointment import Appointment, ClinicStaff, ConsultationSlot, Doctor
from app.models.invoice import Invoice, InvoiceCollection

__all__ = [
    "User",
    "AccessSession",
    "Branch",
    "Patient",
    "PatientInvitation",
    "PatientInvitationSignup",
    "Agent",
    "AgentPointReset",
    "AgentRewardAllocation",
    "AgentRewardClaim",
    "AgentRewardCredit",
    "AgentRewardSettlement",
    "AgentTreatmentReview",
    "Referral",
    "ReferralSheetExport",
    "Payment",
    "PointsLedger",
    "PatientRedemption",
    "CommissionTier",
    "CommissionLedger",
    "LegacyCommissionTier",
    "OtpRequest",
    "TreatmentPaymentCorrection",
    "DomainAuditEvent",
    "Doctor",
    "ConsultationSlot",
    "Appointment",
    "ClinicStaff",
    "Invoice",
    "InvoiceCollection",
]
