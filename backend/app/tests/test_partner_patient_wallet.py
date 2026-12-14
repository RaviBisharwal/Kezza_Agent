"""A referral partner can also be a patient on the same mobile number, without earning commission on themselves."""

from uuid import uuid4

from sqlalchemy import func, select

from app.models.commission import CommissionLedger
from app.models.domain_audit_event import DomainAuditEvent
from app.models.patient import Patient
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.referral import Referral
from app.models.user import User
from app.tests.test_lead_date import access_headers
from app.tests.test_partner_network import partner

WALLET = "/api/v1/patients/me/wallet"
DASHBOARD = "/api/v1/patients/me/dashboard"
REWARDS = "/api/v1/wallet/agent/rewards"
SEARCH = "/api/v1/admin/patients/search"


def admin(db, *, super_admin=False):
    user = User(full_name="Clinic Admin", phone_e164="+919845600009", role="admin", is_super_admin=super_admin)
    db.add(user)
    db.flush()
    return user


def self_referral(db, *, linked=True):
    """A partner who added their own number as a lead, as older app versions allowed."""
    user, agent = partner(db, "+919845600001", "AGT-SELFREF", name="Ravi Partner")
    referral = Referral(patient_name="Ravi Partner", patient_phone_e164=user.phone_e164, referring_agent_id=agent.id,
                        status="registered", patient_user_id=user.id if linked else None)
    db.add(referral)
    db.flush()
    return user, referral


def record_treatment(client, headers, referral_id, amount="20000.00"):
    return client.post(f"/api/v1/admin/referrals/{referral_id}/treatment", headers=headers,
                       json={"amount_rupees": amount, "request_id": str(referral_id)})


def admin_referral(client, headers, referral_id):
    return next(item for item in client.get("/api/v1/admin/referrals", headers=headers).json()
                if item["referral_id"] == str(referral_id))


def test_admin_records_a_partners_own_treatment_in_a_new_wallet_without_commission(client, db_session):
    user, referral = self_referral(db_session)
    admin_headers = access_headers(admin(db_session), db_session)
    partner_headers = access_headers(user, db_session)
    db_session.commit()
    flags = admin_referral(client, admin_headers, referral.id)
    assert flags["self_referral"] is True and flags["patient_is_partner"] is True
    before = client.get(REWARDS, headers=partner_headers).json()

    recorded = record_treatment(client, admin_headers, referral.id)

    assert recorded.status_code == 200, recorded.text
    db_session.expire_all()
    wallet = db_session.scalar(select(Patient).where(Patient.user_id == user.id))
    payment = db_session.scalar(select(Payment).where(Payment.referral_id == referral.id))
    assert wallet is not None and payment.patient_id == wallet.id and payment.status == "verified"
    assert (referral.status, referral.patient_user_id) == ("converted", user.id)
    assert db_session.scalar(select(func.count(CommissionLedger.id))) == 0
    after = client.get(REWARDS, headers=partner_headers).json()
    assert (after["treatment_points"], after["pending_treatment_points"]) == (before["treatment_points"], before["pending_treatment_points"])
    assert "patient_wallet.opened" in db_session.scalars(select(DomainAuditEvent.action)).all()
    # The same sign-in now opens the patient app too.
    me = client.get("/api/v1/auth/me", headers=partner_headers).json()
    assert (me["role"], me["patient_id"]) == ("agent", str(wallet.id)) and me["agent_id"]
    assert client.get(DASHBOARD, headers=partner_headers).status_code == 200


def test_a_partner_referred_by_another_partner_still_earns_that_partner_commission(client, db_session):
    _, referrer = partner(db_session, "+919845600002", "AGT-REFERRER")
    patient_user, _ = partner(db_session, "+919845600003", "AGT-ALSOPATIENT")
    referral = Referral(patient_name="Also Patient", patient_phone_e164=patient_user.phone_e164,
                        referring_agent_id=referrer.id, status="registered")
    db_session.add(referral)
    admin_headers = access_headers(admin(db_session), db_session)
    db_session.commit()
    flags = admin_referral(client, admin_headers, referral.id)
    assert flags["self_referral"] is False and flags["patient_is_partner"] is True

    assert record_treatment(client, admin_headers, referral.id).status_code == 200

    db_session.expire_all()
    commission = db_session.scalar(select(CommissionLedger))
    assert commission is not None and commission.agent_id == referrer.id and commission.amount_minor_units == 200_000
    assert db_session.scalar(select(Patient).where(Patient.user_id == patient_user.id)) is not None


def test_a_staff_number_still_cannot_hold_a_patient_wallet(client, db_session):
    staff = admin(db_session)
    _, agent = partner(db_session, "+919845600006", "AGT-STAFFLEAD")
    referral = Referral(patient_name="Staff Member", patient_phone_e164=staff.phone_e164,
                        referring_agent_id=agent.id, status="registered")
    db_session.add(referral)
    admin_headers = access_headers(staff, db_session)
    db_session.commit()

    refused = record_treatment(client, admin_headers, referral.id)

    assert refused.status_code == 422
    assert "staff account" in str(refused.json()["detail"])
    assert db_session.scalar(select(func.count(Payment.id))) == 0


def test_partner_opens_their_patient_wallet_once_and_it_links_their_own_lead(client, db_session):
    user, referral = self_referral(db_session, linked=False)
    headers = access_headers(user, db_session)
    db_session.commit()
    assert client.get(DASHBOARD, headers=headers).status_code == 403
    assert client.get("/api/v1/doctors", headers=headers).status_code == 403

    first = client.post(WALLET, headers=headers)
    second = client.post(WALLET, headers=headers)

    assert first.status_code == second.status_code == 200
    assert first.json()["patient_id"] and first.json() == second.json()
    assert first.json()["role"] == "agent" and first.json()["agent_id"]
    db_session.expire_all()
    assert db_session.scalar(select(func.count(Patient.id)).where(Patient.user_id == user.id)) == 1
    assert referral.patient_user_id == user.id
    assert client.get(DASHBOARD, headers=headers).status_code == 200
    # With a wallet the partner can browse doctors to book an appointment, like any patient.
    assert client.get("/api/v1/doctors", headers=headers).status_code == 200
    # Partners refer people with their partner link, not with patient invitations.
    assert client.post("/api/v1/patients/me/invitation", headers=headers).status_code == 403


def test_only_partners_can_open_a_patient_wallet_this_way(client, db_session):
    staff = admin(db_session)
    patient_user = User(full_name="Plain Patient", phone_e164="+919845600004", role="patient")
    db_session.add(patient_user)
    db_session.flush()
    db_session.add(Patient(user_id=patient_user.id))
    patient_headers, admin_headers = access_headers(patient_user, db_session), access_headers(staff, db_session)
    db_session.commit()

    assert client.post(WALLET, headers=patient_headers).status_code == 403
    assert client.post(WALLET, headers=admin_headers).status_code == 403
    assert client.get(DASHBOARD, headers=admin_headers).status_code == 403
    assert client.post(WALLET).status_code == 401
    assert db_session.scalar(select(func.count(Patient.id))) == 1


def test_admin_patient_list_shows_every_wallet_and_grants_coins_to_a_partner_wallet(client, db_session):
    user, _ = self_referral(db_session)
    signup = User(full_name="New Signup", phone_e164="+919845600005", role="patient")
    db_session.add(signup)
    db_session.flush()
    db_session.add(Patient(user_id=signup.id))
    admin_headers, partner_headers = access_headers(admin(db_session, super_admin=True), db_session), access_headers(user, db_session)
    db_session.commit()
    assert client.post(WALLET, headers=partner_headers).status_code == 200

    listed = {item["phone_e164"]: item for item in client.get(SEARCH, headers=admin_headers).json()}

    # Patients appear before any treatment is recorded.
    assert (listed[signup.phone_e164]["wallet_status"], listed[signup.phone_e164]["agent_code"]) == ("active", None)
    partner_wallet = listed[user.phone_e164]
    assert (partner_wallet["wallet_status"], partner_wallet["agent_code"]) == ("active", "AGT-SELFREF")
    grant = client.post(f"/api/v1/admin/patients/{partner_wallet['patient_id']}/points", headers=admin_headers,
                        json={"points": 250, "reason": "Clinic goodwill", "request_id": str(uuid4())})
    assert grant.status_code == 200, grant.text
    assert client.get(DASHBOARD, headers=partner_headers).json()["total_points"] == 250
    assert db_session.scalar(select(func.sum(PointsLedger.points))) == 250
