"""People delete their own account: their details go, and the clinic's financial records stay."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.config import DEV_OTP_CODE, WEB_ALLOWED_ORIGINS, WEB_SESSION_COOKIE, WEB_SESSION_HEADER
from app.models.access_session import AccessSession
from app.models.agent import Agent
from app.models.appointment import Appointment, ClinicStaff, ConsultationSlot, Doctor
from app.models.branch import Branch
from app.models.commission import CommissionLedger
from app.models.domain_audit_event import DomainAuditEvent
from app.models.patient import Patient
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.referral import Referral
from app.models.user import User
from app.services.sheets_export import export_next
from app.tests.test_lead_date import access_headers
from app.tests.test_partner_network import partner

ME = "/api/v1/auth/me"
PHONE = "+919845700001"


def sign_up(client, phone, role="patient", **fields):
    assert client.post("/api/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 200
    verified = client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": DEV_OTP_CODE}).json()
    assert verified["status"] == "needs_registration", verified
    return client.post("/api/v1/auth/register", json={
        "phone_e164": phone, "full_name": "New Person", "role": role,
        "registration_token": verified["registration_token"], **fields,
    })


def referred_patient(db):
    partner_user, agent = partner(db, "+919845700002", "AGT-REFER", name="Partner Name")
    user = User(full_name="Asha Patient", phone_e164=PHONE, email="asha@example.com", role="patient")
    db.add(user)
    db.flush()
    patient = Patient(user_id=user.id)
    referral = Referral(patient_name="Asha Patient", patient_phone_e164=PHONE, patient_user_id=user.id,
                        referring_agent_id=agent.id, status="converted")
    db.add_all([patient, referral])
    db.flush()
    return user, patient, referral, partner_user, agent


def test_a_patient_is_removed_but_the_payment_and_coin_history_stays(client, db_session):
    user, patient, referral, partner_user, agent = referred_patient(db_session)
    payment = Payment(patient_id=patient.id, referral_id=referral.id, treatment_name="Laser", amount_minor_units=50_000,
                      payment_reference="kept-payment")
    db_session.add(payment)
    db_session.flush()
    db_session.add_all([
        PointsLedger(patient_id=patient.id, payment_id=payment.id, points=500, balance_after=500,
                     event_type="treatment_reward", description="Treatment"),
        CommissionLedger(agent_id=agent.id, referral_id=referral.id, payment_id=payment.id, tier_percent=10,
                         amount_minor_units=5_000, status="pending"),
    ])
    phone_session, other_session = access_headers(user, db_session), access_headers(user, db_session)
    partner_session = access_headers(partner_user, db_session)
    db_session.commit()

    assert client.delete(ME, headers=phone_session).status_code == 204

    db_session.expire_all()
    assert (user.full_name, user.email, user.is_active) == ("Deleted account", None, False)
    assert user.phone_e164.startswith("Deleted ") and len(user.phone_e164) == 20
    assert (referral.patient_name, referral.patient_phone_e164) == ("Deleted account", user.phone_e164)
    # Signed out on every device.
    assert client.get(ME, headers=phone_session).status_code == 401
    assert client.get(ME, headers=other_session).status_code == 401
    assert db_session.scalar(select(AccessSession).where(AccessSession.user_id == user.id)) is None
    assert payment.status == "verified" and payment.patient_id == patient.id
    assert db_session.scalar(select(PointsLedger.points).where(PointsLedger.patient_id == patient.id)) == 500
    assert db_session.scalar(select(CommissionLedger.status).where(CommissionLedger.payment_id == payment.id)) == "pending"
    event = db_session.scalar(select(DomainAuditEvent).where(DomainAuditEvent.action == "account.deleted"))
    assert (event.actor_kind, event.actor_user_id, event.entity_id) == ("patient", user.id, user.id)
    # The partner keeps the entry and its earnings, without the person's details.
    [row] = client.get("/api/v1/referrals", headers=partner_session).json()
    assert row["patient_name"] == "Deleted account" and PHONE not in str(row)


def test_the_same_number_can_sign_up_again_with_an_empty_account(client, db_session):
    user, _, _, _, _ = referred_patient(db_session)
    headers = access_headers(user, db_session)
    db_session.commit()
    assert client.delete(ME, headers=headers).status_code == 204

    created = sign_up(client, PHONE)

    assert created.status_code == 200, created.text
    assert created.json()["user"]["id"] != str(user.id)
    fresh = {"Authorization": f"Bearer {created.json()['access_token']}"}
    assert client.get("/api/v1/patients/me/dashboard", headers=fresh).json()["total_points"] == 0
    assert client.get("/api/v1/referrals/patient-attribution", headers=fresh).json()["has_referral"] is False


def test_only_upcoming_appointments_are_cancelled_and_clinic_access_ends(client, db_session):
    user, patient, _, _, _ = referred_patient(db_session)
    branch = Branch(code="DEL", name="Branch", city="Jaipur")
    db_session.add(branch)
    db_session.flush()
    doctor = Doctor(branch_id=branch.id, name="Doctor", specialization="Skin")
    db_session.add(doctor)
    db_session.flush()
    now = datetime.now(timezone.utc)
    appointments = {}
    for label, offset, status in (("past", -2, "confirmed"), ("done", -3, "completed"), ("next", 2, "confirmed"), ("asked", 3, "requested")):
        slot = ConsultationSlot(doctor_id=doctor.id, starts_at=now + timedelta(days=offset),
                                ends_at=now + timedelta(days=offset, minutes=30))
        db_session.add(slot)
        db_session.flush()
        appointments[label] = Appointment(patient_id=patient.id, slot_id=slot.id, status=status)
    db_session.add_all([*appointments.values(), ClinicStaff(user_id=user.id, branch_id=branch.id, role="receptionist")])
    headers = access_headers(user, db_session)
    db_session.commit()

    assert client.delete(ME, headers=headers).status_code == 204

    db_session.expire_all()
    assert {label: item.status for label, item in appointments.items()} == {
        "past": "confirmed", "done": "completed", "next": "cancelled", "asked": "cancelled",
    }
    assert db_session.scalar(select(ClinicStaff).where(ClinicStaff.user_id == user.id)) is None


def test_a_deleted_partner_keeps_the_leads_for_the_clinic_but_their_code_stops_working(client, db_session):
    user, agent = partner(db_session, "+919845700003", "AGT-LEAVES", name="Leaving Partner")
    sponsor_user, sponsor = partner(db_session, "+919845700004", "AGT-SPONSOR")
    agent.sponsor_agent_id = sponsor.id
    lead = Referral(patient_name="Their Patient", patient_phone_e164="+919845700005", referring_agent_id=agent.id)
    admin = User(full_name="Admin", phone_e164="+919845700006", role="admin")
    db_session.add_all([lead, admin])
    db_session.flush()
    headers, admin_headers = access_headers(user, db_session), access_headers(admin, db_session)
    sponsor_headers = access_headers(sponsor_user, db_session)
    db_session.commit()

    assert client.delete(ME, headers=headers).status_code == 204

    db_session.expire_all()
    assert agent.status == "inactive"
    assert (lead.patient_name, lead.patient_phone_e164) == ("Their Patient", "+919845700005")
    [row] = client.get("/api/v1/admin/referrals", headers=admin_headers).json()
    assert (row["patient_name"], row["agent_name"], row["agent_code"]) == ("Their Patient", "Deleted account", "AGT-LEAVES")
    [member] = client.get("/api/v1/referrals/network", headers=sponsor_headers).json()
    assert (member["full_name"], member["status"]) == ("Deleted account", "inactive")
    refused = sign_up(client, "+919845700007", referral_code="agt-leaves")
    assert (refused.status_code, refused.json()["detail"]) == (400, "Referral code is invalid")


def test_a_partners_own_lead_still_counts_as_their_own_after_deletion(client, db_session):
    user, agent = partner(db_session, "+919845700008", "AGT-SELF")
    admin = User(full_name="Admin", phone_e164="+919845700009", role="admin")
    lead = Referral(patient_name="Partner", patient_phone_e164=user.phone_e164, patient_user_id=user.id, referring_agent_id=agent.id)
    db_session.add_all([admin, lead, Patient(user_id=user.id)])
    db_session.flush()
    headers, admin_headers = access_headers(user, db_session), access_headers(admin, db_session)
    db_session.commit()

    assert client.delete(ME, headers=headers).status_code == 204

    [row] = client.get("/api/v1/admin/referrals", headers=admin_headers).json()
    assert row["self_referral"] is True
    # A treatment can no longer be added to it, so no commission starts after the account is gone.
    added = client.post(f"/api/v1/admin/referrals/{lead.id}/treatment", headers=admin_headers,
                        json={"amount_rupees": "1000.00", "request_id": str(lead.id)})
    assert (added.status_code, added.json()["detail"]) == (422, "This mobile number belongs to a deactivated account")


def test_an_administrator_cannot_delete_their_account_here(client, db_session):
    admin = User(full_name="Admin", phone_e164="+919845700010", email="admin@example.com", role="admin")
    db_session.add(admin)
    db_session.flush()
    headers = access_headers(admin, db_session)
    db_session.commit()

    refused = client.delete(ME, headers=headers)

    assert (refused.status_code, refused.json()["detail"]) == (403, "Administrator accounts cannot be deleted in the app")
    me = client.get(ME, headers=headers).json()
    assert (me["full_name"], me["phone_e164"], me["email"], me["is_active"]) == ("Admin", "+919845700010", "admin@example.com", True)


class RecordingWriter:
    def __init__(self):
        self.names = []

    def append_lead(self, _referral_id, _agent, patient_name, *_rest):
        self.names.append(patient_name)


def test_a_deleted_patient_is_not_sent_to_the_google_sheet(client, db_session):
    user, _, _, _, agent = referred_patient(db_session)
    db_session.add(Referral(patient_name="Other Lead", patient_phone_e164="+919845700014", referring_agent_id=agent.id))
    headers = access_headers(user, db_session)
    db_session.commit()
    assert client.delete(ME, headers=headers).status_code == 204

    writer = RecordingWriter()
    while export_next(db_session, writer):
        pass
    assert writer.names == ["Other Lead"]


def test_a_browser_is_signed_out_and_a_sign_in_is_required(client, db_session):
    assert client.delete(ME).status_code == 401
    web = {"Origin": WEB_ALLOWED_ORIGINS[0], WEB_SESSION_HEADER: "1"}
    client.headers.update(web)
    created = sign_up(client, "+919845700015", role="agent")
    assert created.status_code == 200, created.text
    assert client.cookies.get(WEB_SESSION_COOKIE)
    # Another site cannot use the browser's cookie to delete the account.
    assert client.delete(ME, headers={"Origin": "https://elsewhere.example"}).status_code in (401, 403)
    assert db_session.scalar(select(Agent.status)) == "active"
    assert client.delete(ME).status_code == 204
    assert not client.cookies.get(WEB_SESSION_COOKIE)
    assert db_session.scalar(select(Agent.status)) == "inactive"
