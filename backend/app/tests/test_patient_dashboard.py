from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import select

from app.config import DEV_OTP_CODE
from app.models.agent import Agent
from app.models.branch import Branch
from app.models.patient import Patient
from app.models.points import PointsLedger
from app.models.user import User
from app.services.session_service import issue_access_token

PATH = "/api/v1/patients/me/dashboard"
INVITATION = "/api/v1/patients/me/invitation"


def session_headers(user, db):
    token = issue_access_token(user, db)
    return {"Authorization": f"Bearer {token}"}


def test_patient_dashboard_uses_own_current_policy_ledger_only(client, db_session):
    first = User(full_name="First patient", phone_e164="+919812555001", role="patient")
    second = User(full_name="Second patient", phone_e164="+919812555002", role="patient")
    agent = User(full_name="Referral partner", phone_e164="+919812555003", role="agent")
    branch = Branch(code="JAIPUR-PATIENT-TEST", name="Jaipur Clinic", city="Jaipur")
    db_session.add_all([first, second, agent, branch])
    db_session.flush()
    patient = Patient(user_id=first.id, preferred_branch_id=branch.id)
    unrelated_patient = Patient(user_id=second.id)
    db_session.add_all([patient, unrelated_patient])
    db_session.flush()
    now = datetime.now(timezone.utc)
    db_session.add_all([
        PointsLedger(patient_id=patient.id, event_type="manual_adjustment", points=250, balance_after=250,
                     description="Internal wallet adjustment reference", created_at=now - timedelta(days=2)),
        PointsLedger(patient_id=patient.id, event_type="redemption", points=-25, balance_after=225,
                     description="Treatment redemption", created_at=now - timedelta(days=1)),
        PointsLedger(patient_id=patient.id, event_type="refund_reversal", points=-50, balance_after=175,
                     description="Original treatment note", created_at=now),
        PointsLedger(patient_id=patient.id, event_type="manual_adjustment", points=700, balance_after=700,
                     description="Historical credit", policy_version="legacy_zar_v1"),
        PointsLedger(patient_id=unrelated_patient.id, event_type="manual_adjustment", points=400, balance_after=400,
                     description="Different patient credit"),
    ])
    patient_headers = session_headers(first, db_session)
    other_headers = session_headers(second, db_session)
    agent_headers = session_headers(agent, db_session)
    db_session.commit()

    assert client.get(PATH).status_code == 401
    assert client.get(PATH, headers=agent_headers).status_code == 403
    response = client.get(PATH, headers=patient_headers)
    assert response.status_code == 200, response.text
    dashboard = response.json()
    assert dashboard["total_points"] == 175
    assert dashboard["earned_points"] == 250
    assert dashboard["redeemed_points"] == 25
    assert dashboard["reversed_points"] == 50
    assert dashboard["credit_minor_units"] == 700
    assert dashboard["points_per_rupee"] == 25
    assert dashboard["currency"] == "INR"
    assert dashboard["preferred_branch"] == "Jaipur Clinic"
    assert [entry["points"] for entry in dashboard["recent_activity"]] == [-50, -25, 250]
    assert all("description" not in entry for entry in dashboard["recent_activity"])
    assert client.get(PATH, headers=other_headers).json()["total_points"] == 400


def test_invitation_links_only_otp_verified_new_patients_and_preserves_partner_attribution(client, db_session):
    inviter = User(full_name="Inviting patient", phone_e164="+919812555010", role="patient")
    partner = User(full_name="Referral partner", phone_e164="+919812555011", role="agent")
    db_session.add_all([inviter, partner])
    db_session.flush()
    db_session.add_all([Patient(user_id=inviter.id), Agent(user_id=partner.id, agent_code="AGT-PATIENT-INVITE", status="active")])
    inviter_headers = session_headers(inviter, db_session)
    partner_headers = session_headers(partner, db_session)
    db_session.commit()

    assert client.post(INVITATION).status_code == 401
    assert client.post(INVITATION, headers=partner_headers).status_code == 403
    assert client.get(INVITATION, headers=inviter_headers).json() == {"code": None, "link": None, "successful_signups": 0}
    issued = client.post(INVITATION, headers=inviter_headers)
    assert issued.status_code == 200
    assert issued.json() == client.post(INVITATION, headers=inviter_headers).json()
    code = issued.json()["code"]
    link = issued.json()["link"]
    assert link.endswith(f"patient-invite?code={code}")

    phone = "+919812555012"
    payload = {"phone_e164": phone, "full_name": "Invited patient", "role": "patient", "patient_invitation_code": code}
    path = "/api/v1/auth/register"
    assert client.post(path, json={**payload, "registration_token": "unverified"}).status_code == 401
    assert client.post("/api/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 200
    verified = client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": DEV_OTP_CODE})
    payload["registration_token"] = verified.json()["registration_token"]
    invalid = client.post(path, json={**payload, "patient_invitation_code": str(uuid4())})
    assert invalid.status_code == 400
    assert db_session.scalar(select(User.id).where(User.phone_e164 == phone)) is None

    lead = client.post("/api/v1/referrals/lead", headers=partner_headers, json={
        "patient_name": "Invited patient", "patient_phone_e164": phone, "service_interest": "Consultation",
        "follow_up_consent": True,
    })
    assert lead.status_code == 200, lead.text
    registered = client.post(path, json=payload)
    assert registered.status_code == 200, registered.text
    patient_headers = {"Authorization": f"Bearer {registered.json()['access_token']}"}
    assert client.post(path, json=payload).status_code == 409
    assert client.get(INVITATION, headers=inviter_headers).json() == {"code": code, "link": link, "successful_signups": 1}
    assert client.get(INVITATION, headers=patient_headers).json() == {"code": None, "link": None, "successful_signups": 0}
    attribution = client.get("/api/v1/referrals/patient-attribution", headers=patient_headers).json()
    assert attribution["referring_agent_code"] == "AGT-PATIENT-INVITE"
    assert client.get(PATH, headers=patient_headers).json()["total_points"] == 0
